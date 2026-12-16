require("dotenv").config();

const express = require("express");
const path = require("path");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { Pool } = require("pg");

const app = express();
const isProduction = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT || 10000);
const JWT_SECRET = process.env.JWT_SECRET;
const LOCAL_SECRET = "reelvault-local-development-secret-change-me";

if (isProduction && !JWT_SECRET) {
  console.error("JWT_SECRET is required in production.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isProduction ? { rejectUnauthorized: false } : undefined,
  max: 8,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "https:", "http:"],
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many attempts. Please try again in a few minutes." }
});

const COOKIE_NAME = "rv_session";
const cookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: "lax",
  path: "/",
  maxAge: 7 * 24 * 60 * 60 * 1000
};

function readCookie(req, name) {
  const cookies = (req.headers.cookie || "").split(";");
  for (const item of cookies) {
    const separator = item.indexOf("=");
    if (separator < 0) continue;
    const key = item.slice(0, separator).trim();
    if (key === name) return decodeURIComponent(item.slice(separator + 1).trim());
  }
  return null;
}

function createToken(user) {
  return jwt.sign(
    { sub: String(user.id), email: user.email },
    JWT_SECRET || LOCAL_SECRET,
    { expiresIn: "7d", issuer: "reelvault" }
  );
}

function setSession(res, user) {
  const parts = [
    COOKIE_NAME + "=" + encodeURIComponent(createToken(user)),
    "Path=/", "HttpOnly", "SameSite=Lax",
    "Max-Age=" + Math.floor(cookieOptions.maxAge / 1000)
  ];
  if (isProduction) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}

function clearSession(res) {
  const parts = [COOKIE_NAME + "=", "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isProduction) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}

function requireAuth(req, res, next) {
  const token = readCookie(req, COOKIE_NAME);
  if (!token) return res.status(401).json({ error: "Please sign in to continue." });

  try {
    const payload = jwt.verify(token, JWT_SECRET || LOCAL_SECRET, { issuer: "reelvault" });
    req.userId = Number(payload.sub);
    if (!Number.isSafeInteger(req.userId) || req.userId < 1) {
      return res.status(401).json({ error: "Your session is invalid. Please sign in again." });
    }
    next();
  } catch {
    clearSession(res);
    return res.status(401).json({ error: "Your session expired. Please sign in again." });
  }
}

function cleanText(value, maxLength = 500) {
  if (value === undefined || value === null) return "";
  return String(value).trim().slice(0, maxLength);
}

function parseMovie(body) {
  const title = cleanText(body.title, 160);
  const watchType = cleanText(body.watchType, 12).toLowerCase();
  const watchedAtRaw = cleanText(body.watchedAt, 40);
  const watchedAt = watchedAtRaw ? new Date(watchedAtRaw) : new Date();
  const ratingRaw = body.rating === "" || body.rating === undefined || body.rating === null
    ? null
    : Number(body.rating);
  const yearRaw = body.releaseYear === "" || body.releaseYear === undefined || body.releaseYear === null
    ? null
    : Number(body.releaseYear);
  const posterUrl = cleanText(body.posterUrl, 1000);
  const posterValid = !posterUrl || /^https?:\/\/\S+$/i.test(posterUrl);

  if (!title) throw new Error("Movie title is required.");
  if (!["theatre", "ott"].includes(watchType)) throw new Error("Choose Theatre or OTT.");
  if (Number.isNaN(watchedAt.getTime())) throw new Error("Enter a valid watched date and time.");
  if (ratingRaw !== null && (!Number.isFinite(ratingRaw) || ratingRaw < 0 || ratingRaw > 10)) {
    throw new Error("Rating must be between 0 and 10.");
  }
  if (yearRaw !== null && (!Number.isInteger(yearRaw) || yearRaw < 1888 || yearRaw > new Date().getFullYear() + 5)) {
    throw new Error("Enter a valid release year.");
  }
  if (!posterValid) throw new Error("Poster URL must begin with http:// or https://.");

  return {
    title,
    watchType,
    watchedAt: watchedAt.toISOString(),
    rating: ratingRaw,
    releaseYear: yearRaw,
    language: cleanText(body.language, 40),
    platform: cleanText(body.platform, 80),
    posterUrl,
    description: cleanText(body.description, 3000),
    review: cleanText(body.review, 3000),
    isFavorite: Boolean(body.isFavorite)
  };
}

function publicUser(row) {
  return { id: row.id, name: row.name, email: row.email };
}

async function initializeDatabase() {
  const schema = [
    "CREATE TABLE IF NOT EXISTS users (" +
      "id BIGSERIAL PRIMARY KEY, name VARCHAR(80) NOT NULL, " +
      "email VARCHAR(254) NOT NULL UNIQUE, password_hash TEXT NOT NULL, " +
      "created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    "CREATE TABLE IF NOT EXISTS movies (" +
      "id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, " +
      "title VARCHAR(160) NOT NULL, watch_type VARCHAR(12) NOT NULL CHECK (watch_type IN ('theatre', 'ott')), " +
      "watched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), " +
      "rating NUMERIC(3,1) CHECK (rating IS NULL OR (rating >= 0 AND rating <= 10)), " +
      "release_year INTEGER, language VARCHAR(40) NOT NULL DEFAULT '', " +
      "platform VARCHAR(80) NOT NULL DEFAULT '', poster_url TEXT NOT NULL DEFAULT '', " +
      "description TEXT NOT NULL DEFAULT '', review TEXT NOT NULL DEFAULT '', is_favorite BOOLEAN NOT NULL DEFAULT FALSE, " +
      "created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    "ALTER TABLE movies ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''",
    "CREATE INDEX IF NOT EXISTS movies_user_watched_idx ON movies(user_id, watched_at DESC)",
    "CREATE INDEX IF NOT EXISTS movies_user_favorite_idx ON movies(user_id, is_favorite)"
  ];
  for (const statement of schema) await pool.query(statement);
}

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.status(200).json({ status: "ok", app: "ReelVault" });
  } catch {
    res.status(503).json({ status: "database_unavailable" });
  }
});

app.post("/api/auth/register", authLimiter, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 80);
    const email = cleanText(req.body.email, 254).toLowerCase();
    const password = String(req.body.password || "");

    if (name.length < 2) return res.status(400).json({ error: "Name must have at least 2 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email address." });
    }
    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({ error: "Password must be 8–72 characters long." });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email",
      [name, email, passwordHash]
    );
    const user = publicUser(result.rows[0]);
    setSession(res, user);
    return res.status(201).json({ user });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "An account with this email already exists." });
    next(error);
  }
});

app.post("/api/auth/login", authLimiter, async (req, res, next) => {
  try {
    const email = cleanText(req.body.email, 254).toLowerCase();
    const password = String(req.body.password || "");
    const result = await pool.query(
      "SELECT id, name, email, password_hash FROM users WHERE email = $1",
      [email]
    );
    const row = result.rows[0];
    if (!row || !(await bcrypt.compare(password, row.password_hash))) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    const user = publicUser(row);
    setSession(res, user);
    return res.json({ user });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/logout", (_req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

app.get("/api/auth/me", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT id, name, email FROM users WHERE id = $1", [req.userId]);
    if (!result.rows[0]) {
      clearSession(res);
      return res.status(401).json({ error: "Account not found." });
    }
    res.json({ user: publicUser(result.rows[0]) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/stats", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT COUNT(*)::int AS total, " +
      "COUNT(*) FILTER (WHERE watch_type = 'theatre')::int AS theatre, " +
      "COUNT(*) FILTER (WHERE watch_type = 'ott')::int AS ott, " +
      "COUNT(*) FILTER (WHERE is_favorite = TRUE)::int AS favorites, " +
      "ROUND(AVG(rating)::numeric, 1) AS average_rating " +
      "FROM movies WHERE user_id = $1",
      [req.userId]
    );
    res.json({ stats: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.get("/api/movies", requireAuth, async (req, res, next) => {
  try {
    const search = cleanText(req.query.search, 100) || null;
    const watchType = ["theatre", "ott"].includes(req.query.type) ? req.query.type : null;
    const favoritesOnly = req.query.favorites === "true";
    const sortMap = {
      recent: "watched_at DESC, id DESC",
      oldest: "watched_at ASC, id ASC",
      top: "rating DESC NULLS LAST, watched_at DESC",
      lowest: "rating ASC NULLS LAST, watched_at DESC",
      title: "LOWER(title) ASC"
    };
    const sort = sortMap[req.query.sort] || sortMap.recent;
    const sql =
      "SELECT id, title, watch_type AS \"watchType\", watched_at AS \"watchedAt\", " +
      "rating, release_year AS \"releaseYear\", language, platform, poster_url AS \"posterUrl\", " +
      "description, review, is_favorite AS \"isFavorite\" FROM movies " +
      "WHERE user_id = $1 AND ($2::text IS NULL OR title ILIKE '%' || $2 || '%') " +
      "AND ($3::text IS NULL OR watch_type = $3) " +
      "AND ($4::boolean = FALSE OR is_favorite = TRUE) ORDER BY " + sort;
    const result = await pool.query(sql, [req.userId, search, watchType, favoritesOnly]);
    res.json({ movies: result.rows });
  } catch (error) {
    next(error);
  }
});

app.post("/api/movies", requireAuth, async (req, res, next) => {
  try {
    const movie = parseMovie(req.body);
    const result = await pool.query(
      "INSERT INTO movies (user_id, title, watch_type, watched_at, rating, release_year, language, platform, poster_url, description, review, is_favorite) " +
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) " +
      "RETURNING id, title, watch_type AS \"watchType\", watched_at AS \"watchedAt\", rating, " +
      "release_year AS \"releaseYear\", language, platform, poster_url AS \"posterUrl\", description, review, is_favorite AS \"isFavorite\"",
      [req.userId, movie.title, movie.watchType, movie.watchedAt, movie.rating,
       movie.releaseYear, movie.language, movie.platform, movie.posterUrl, movie.description, movie.review, movie.isFavorite]
    );
    res.status(201).json({ movie: result.rows[0] });
  } catch (error) {
    if (error.message && /required|Choose|valid|Rating|Poster/.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.put("/api/movies/:id", requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid movie ID." });
    const movie = parseMovie(req.body);
    const result = await pool.query(
      "UPDATE movies SET title = $1, watch_type = $2, watched_at = $3, rating = $4, " +
      "release_year = $5, language = $6, platform = $7, poster_url = $8, review = $9, " +
      "description = $10, review = $11, is_favorite = $12, updated_at = NOW() WHERE id = $13 AND user_id = $14 " +
      "RETURNING id, title, watch_type AS \"watchType\", watched_at AS \"watchedAt\", rating, " +
      "release_year AS \"releaseYear\", language, platform, poster_url AS \"posterUrl\", description, review, is_favorite AS \"isFavorite\"",
      [movie.title, movie.watchType, movie.watchedAt, movie.rating, movie.releaseYear,
       movie.language, movie.platform, movie.posterUrl, movie.description, movie.review, movie.isFavorite, id, req.userId]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Movie not found." });
    res.json({ movie: result.rows[0] });
  } catch (error) {
    if (error.message && /required|Choose|valid|Rating|Poster/.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.delete("/api/movies/:id", requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid movie ID." });
    const result = await pool.query(
      "DELETE FROM movies WHERE id = $1 AND user_id = $2 RETURNING id",
      [id, req.userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Movie not found." });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.use(express.static(path.join(__dirname, "public"), {
  etag: true,
  maxAge: isProduction ? "1h" : 0
}));

app.use((req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "API endpoint not found." });
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((error, _req, res, _next) => {
  console.error("Request error:", error.message);
  if (res.headersSent) return;
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

async function start() {
  for (let attempt = 1; attempt <= 15; attempt += 1) {
    try {
      await initializeDatabase();
      break;
    } catch (error) {
      console.error("Database connection attempt " + attempt + "/15 failed:", error.message);
      if (attempt === 15) throw error;
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log("ReelVault is listening on port " + PORT);
  });

  const shutdown = signal => {
    console.log(signal + " received. Closing ReelVault...");
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

start().catch(error => {
  console.error("ReelVault failed to start:", error.message);
  process.exit(1);
});
