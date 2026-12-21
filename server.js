require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const app = express();
const PORT = Number(process.env.PORT || 10000);
const isProduction = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || (isProduction ? '' : 'local-development-secret-change-before-deploy');
if (!JWT_SECRET) throw new Error('JWT_SECRET is required in production.');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('render.com')
    ? { rejectUnauthorized: false }
    : undefined,
  max: 8,
  idleTimeoutMillis: 30000
});

app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https://image.tmdb.org'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in a few minutes.' }
});

const cookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax',
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000
};

function signToken(user) {
  return jwt.sign({ sub: String(user.id), email: user.email }, JWT_SECRET, { expiresIn: '7d' });
}

function authRequired(req, res, next) {
  const cookie = req.headers.cookie
    ? req.headers.cookie.split(';').map(v => v.trim()).find(v => v.startsWith('movies143_session='))
    : null;
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const token = bearer || (cookie ? decodeURIComponent(cookie.split('=').slice(1).join('=')) : '');
  if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = Number(payload.sub);
    req.userEmail = payload.email;
    return next();
  } catch (_) {
    return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
  }
}

function cleanText(value, maxLength) {
  return String(value == null ? '' : value).trim().slice(0, maxLength);
}

function tmdbConfigured() {
  return Boolean(process.env.TMDB_API_KEY);
}

async function tmdb(pathname, params) {
  if (!tmdbConfigured()) {
    const error = new Error('Movie search is not configured yet. Add TMDB_API_KEY in the environment settings.');
    error.status = 503;
    throw error;
  }

  const url = new URL('https://api.themoviedb.org/3' + pathname);
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  });

  const key = process.env.TMDB_API_KEY;
  const headers = { accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  else url.searchParams.set('api_key', key);

  const response = await fetch(url, { headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.status_message || 'The movie service could not complete this request.');
    error.status = response.status === 401 ? 503 : response.status;
    throw error;
  }
  return data;
}

async function initDatabase() {
  const schema = [
    'CREATE TABLE IF NOT EXISTS users (id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())',
    "CREATE TABLE IF NOT EXISTS watchlist (id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, tmdb_id INTEGER NOT NULL, title TEXT NOT NULL, original_title TEXT, poster_path TEXT, backdrop_path TEXT, release_date TEXT, overview TEXT, status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'watching', 'watched')), notes TEXT NOT NULL DEFAULT '', last_provider_names JSONB, last_theatre_state TEXT, checked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (user_id, tmdb_id))",
    "CREATE TABLE IF NOT EXISTS notifications (id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, watchlist_id BIGINT REFERENCES watchlist(id) ON DELETE CASCADE, fingerprint TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('theatre', 'ott')), title TEXT NOT NULL, message TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ, UNIQUE (user_id, fingerprint))",
    'CREATE INDEX IF NOT EXISTS watchlist_user_updated_idx ON watchlist(user_id, updated_at DESC)',
    'CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications(user_id, created_at DESC)'
  ].join(';');
  await pool.query(schema);
}

async function sendNotificationEmail(userId, notification) {
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) return;
  const result = await pool.query('SELECT email, name FROM users WHERE id = $1', [userId]);
  if (!result.rows[0]) return;
  const user = result.rows[0];
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL,
      to: [user.email],
      subject: 'Movies143: ' + notification.title,
      text: 'Hi ' + user.name + ',\n\n' + notification.message + '\n\nOpen Movies143 to view your watchlist.\n'
    })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('Email delivery failed:', response.status, detail.slice(0, 300));
  }
}

async function createNotification(userId, watchlistId, fingerprint, kind, title, message) {
  const inserted = await pool.query(
    'INSERT INTO notifications (user_id, watchlist_id, fingerprint, kind, title, message) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_id, fingerprint) DO NOTHING RETURNING id',
    [userId, watchlistId, fingerprint, kind, title, message]
  );
  if (inserted.rowCount) {
    sendNotificationEmail(userId, { title, message }).catch(err => console.error('Notification email error:', err.message));
  }
}

async function refreshOneWatchlistItem(item) {
  const pair = await Promise.all([
    tmdb('/movie/' + item.tmdb_id + '/watch/providers', {}),
    tmdb('/movie/' + item.tmdb_id + '/release_dates', {})
  ]);
  const providerData = pair[0];
  const releaseData = pair[1];
  const india = providerData.results && providerData.results.IN ? providerData.results.IN : {};
  const providerRows = [].concat(india.flatrate || []).concat(india.rent || []).concat(india.buy || []);
  const providerNames = Array.from(new Set(providerRows.map(p => p.provider_name).filter(Boolean))).sort();

  const releaseCountry = (releaseData.results || []).find(row => row.iso_3166_1 === 'IN');
  const theatricalRelease = releaseCountry && (releaseCountry.release_dates || [])
    .filter(row => [2, 3].includes(row.type) && row.release_date)
    .sort((a, b) => new Date(a.release_date) - new Date(b.release_date))[0];

  let theatreState = null;
  if (theatricalRelease) {
    const releaseDay = new Date(theatricalRelease.release_date).toISOString().slice(0, 10);
    theatreState = releaseDay <= new Date().toISOString().slice(0, 10) ? 'released' : 'upcoming';
  }

  const previousProviders = Array.isArray(item.last_provider_names) ? item.last_provider_names : null;
  const previousTheatre = item.last_theatre_state;

  if (previousProviders && providerNames.length) {
    const added = providerNames.filter(name => !previousProviders.includes(name));
    if (added.length) {
      await createNotification(
        item.user_id, item.id, 'ott:' + item.id + ':' + added.join('|'),
        'ott', 'New OTT option listed',
        item.title + ' has new streaming options in India: ' + added.join(', ') + '.'
      );
    }
  }

  if (previousTheatre === 'upcoming' && theatreState === 'released') {
    await createNotification(
      item.user_id, item.id, 'theatre:' + item.id + ':' + new Date().toISOString().slice(0, 10),
      'theatre', 'Theatrical release date reached',
      item.title + ' has reached its listed theatrical release date in India.'
    );
  }

  await pool.query(
    'UPDATE watchlist SET last_provider_names = $1::jsonb, last_theatre_state = $2, checked_at = NOW() WHERE id = $3 AND user_id = $4',
    [JSON.stringify(providerNames), theatreState, item.id, item.user_id]
  );
}

async function refreshAvailabilityForUser(userId) {
  const result = await pool.query(
    "SELECT * FROM watchlist WHERE user_id = $1 AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '12 hours') ORDER BY checked_at NULLS FIRST LIMIT 12",
    [userId]
  );
  for (const item of result.rows) {
    try {
      await refreshOneWatchlistItem(item);
    } catch (error) {
      console.error('Availability check failed for movie', item.tmdb_id, error.message);
      await pool.query('UPDATE watchlist SET checked_at = NOW() WHERE id = $1 AND user_id = $2', [item.id, userId]);
    }
  }
}

app.get('/health', (_req, res) => res.json({ ok: true, app: 'Movies143' }));

app.post('/api/auth/register', authLimiter, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 60);
    const email = cleanText(req.body.email, 254).toLowerCase();
    const password = String(req.body.password || '');
    if (name.length < 2) return res.status(400).json({ error: 'Enter your name.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8 || password.length > 100) return res.status(400).json({ error: 'Password must be between 8 and 100 characters.' });

    const passwordHash = await bcrypt.hash(password, 12);
    const created = await pool.query(
      'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email',
      [name, email, passwordHash]
    );
    const user = created.rows[0];
    res.cookie('movies143_session', signToken(user), cookieOptions);
    res.status(201).json({ user });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'An account with this email already exists.' });
    next(error);
  }
});

app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  try {
    const email = cleanText(req.body.email, 254).toLowerCase();
    const password = String(req.body.password || '');
    const result = await pool.query('SELECT id, name, email, password_hash FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    res.cookie('movies143_session', signToken(user), cookieOptions);
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie('movies143_session', { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', authRequired, async (req, res, next) => {
  try {
    const result = await pool.query('SELECT id, name, email FROM users WHERE id = $1', [req.userId]);
    if (!result.rows[0]) return res.status(401).json({ error: 'Account not found.' });
    res.json({ user: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.get('/api/movies/trending', async (_req, res, next) => {
  try {
    const data = await tmdb('/trending/movie/week', { language: 'en-US' });
    res.json({ results: data.results || [] });
  } catch (error) {
    next(error);
  }
});

app.get('/api/movies/search', async (req, res, next) => {
  try {
    const query = cleanText(req.query.q, 100);
    if (query.length < 2) return res.status(400).json({ error: 'Enter at least two characters to search.' });
    const data = await tmdb('/search/movie', {
      query: query,
      include_adult: false,
      language: 'en-US',
      region: 'IN',
      page: Math.max(1, Math.min(10, Number(req.query.page) || 1))
    });
    res.json({ results: data.results || [], page: data.page, total_pages: data.total_pages });
  } catch (error) {
    next(error);
  }
});

app.get('/api/movies/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid movie ID.' });
    res.json(await tmdb('/movie/' + id, { language: 'en-US' }));
  } catch (error) {
    next(error);
  }
});

app.get('/api/movies/:id/providers', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid movie ID.' });
    const data = await tmdb('/movie/' + id + '/watch/providers', {});
    res.json({ india: data.results && data.results.IN ? data.results.IN : null });
  } catch (error) {
    next(error);
  }
});

app.get('/api/watchlist', authRequired, async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT id, tmdb_id, title, original_title, poster_path, backdrop_path, release_date, overview, status, notes, created_at, updated_at FROM watchlist WHERE user_id = $1 ORDER BY updated_at DESC',
      [req.userId]
    );
    res.json({ results: result.rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/watchlist', authRequired, async (req, res, next) => {
  try {
    const tmdbId = Number(req.body.tmdb_id);
    const title = cleanText(req.body.title, 200);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0 || !title) {
      return res.status(400).json({ error: 'A valid movie and title are required.' });
    }
    const result = await pool.query(
      'INSERT INTO watchlist (user_id, tmdb_id, title, original_title, poster_path, backdrop_path, release_date, overview) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (user_id, tmdb_id) DO UPDATE SET title = EXCLUDED.title, poster_path = EXCLUDED.poster_path, backdrop_path = EXCLUDED.backdrop_path, release_date = EXCLUDED.release_date, overview = EXCLUDED.overview, updated_at = NOW() RETURNING id, tmdb_id, title, poster_path, release_date, status, notes',
      [
        req.userId, tmdbId, title, cleanText(req.body.original_title, 200),
        cleanText(req.body.poster_path, 300), cleanText(req.body.backdrop_path, 300),
        cleanText(req.body.release_date, 20), cleanText(req.body.overview, 3000)
      ]
    );
    res.status(201).json({ item: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/watchlist/:id', authRequired, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = ['planned', 'watching', 'watched'].includes(req.body.status) ? req.body.status : null;
    const notes = req.body.notes === undefined ? null : cleanText(req.body.notes, 1000);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid watchlist item.' });
    if (!status && notes === null) return res.status(400).json({ error: 'There is nothing to update.' });
    const result = await pool.query(
      'UPDATE watchlist SET status = COALESCE($1, status), notes = COALESCE($2, notes), updated_at = NOW() WHERE id = $3 AND user_id = $4 RETURNING id, tmdb_id, title, poster_path, release_date, status, notes',
      [status, notes, id, req.userId]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Watchlist item not found.' });
    res.json({ item: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/watchlist/:id', authRequired, async (req, res, next) => {
  try {
    const result = await pool.query('DELETE FROM watchlist WHERE id = $1 AND user_id = $2', [Number(req.params.id), req.userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'Watchlist item not found.' });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get('/api/notifications', authRequired, async (req, res, next) => {
  try {
    refreshAvailabilityForUser(req.userId).catch(err => console.error('Availability refresh error:', err.message));
    const result = await pool.query(
      'SELECT id, kind, title, message, created_at, read_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60',
      [req.userId]
    );
    res.json({ results: result.rows, unread: result.rows.filter(row => !row.read_at).length });
  } catch (error) {
    next(error);
  }
});

app.post('/api/notifications/check', authRequired, async (req, res, next) => {
  try {
    await refreshAvailabilityForUser(req.userId);
    const result = await pool.query(
      'SELECT id, kind, title, message, created_at, read_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60',
      [req.userId]
    );
    res.json({ results: result.rows, unread: result.rows.filter(row => !row.read_at).length });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/notifications/:id/read', authRequired, async (req, res, next) => {
  try {
    await pool.query('UPDATE notifications SET read_at = NOW() WHERE id = $1 AND user_id = $2', [Number(req.params.id), req.userId]);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error.stack || error.message || error);
  const status = Number(error.status) || 500;
  res.status(status).json({
    error: status >= 500 && !error.status ? 'Something went wrong. Please try again.' : error.message
  });
});

async function start() {
  await initDatabase();
  app.listen(PORT, '0.0.0.0', () => console.log('Movies143 listening on port ' + PORT));
}

start().catch(error => {
  console.error('Startup failed:', error);
  process.exit(1);
});

process.on('SIGTERM', async () => {
  await pool.end().catch(() => {});
  process.exit(0);
});
