const state = {
  user: null,
  movies: [],
  watchlist: [],
  notifications: [],
  view: 'discover',
  filter: 'all',
  authMode: 'login',
  activeMovie: null
};

const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const posterUrl = path => path ? 'https://image.tmdb.org/t/p/w500' + path : '';
const backdropUrl = path => path ? 'https://image.tmdb.org/t/p/w1280' + path : '';

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove('show'), 2800);
}

async function api(path, options) {
  const config = Object.assign({ credentials: 'same-origin' }, options || {});
  config.headers = Object.assign({ 'Content-Type': 'application/json' }, config.headers || {});
  const response = await fetch(path, config);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function movieCard(movie, savedItem) {
  const id = Number(movie.id || movie.tmdb_id);
  const image = posterUrl(movie.poster_path);
  const year = (movie.release_date || '').slice(0, 4);
  const rating = Number(movie.vote_average || 0);
  const saved = savedItem || state.watchlist.find(item => Number(item.tmdb_id) === id);
  const status = saved ? '<span class="card-status">' + escapeHtml(saved.status) + '</span>' : '';
  return '<article class="movie-card">' +
    '<button class="poster-wrap" data-action="details" data-id="' + id + '" aria-label="View ' + escapeHtml(movie.title || movie.name) + '">' +
      (image ? '<img loading="lazy" src="' + image + '" alt="' + escapeHtml(movie.title || movie.name) + '">' :
        '<span class="poster-placeholder">' + escapeHtml(movie.title || movie.name || 'Movie') + '</span>') +
      (rating ? '<span class="rating-badge">★ ' + rating.toFixed(1) + '</span>' : '') +
      '<span class="movie-overlay"><span></span><span class="overlay-button">' + (saved ? '✓' : '+') + '</span></span>' +
    '</button>' +
    '<div class="movie-info"><h3 title="' + escapeHtml(movie.title || movie.name) + '">' + escapeHtml(movie.title || movie.name) + '</h3>' +
      '<p>' + escapeHtml(year || 'Release date TBA') + (movie.original_language ? ' · ' + escapeHtml(movie.original_language.toUpperCase()) : '') + '</p>' +
      status + '</div>' +
    '</article>';
}

function emptyState(title, description, symbol) {
  return '<div class="empty-state"><span>' + (symbol || '✦') + '</span><h3>' + escapeHtml(title) + '</h3><p>' + escapeHtml(description) + '</p></div>';
}

function renderMovies(target, movies, emptyTitle, emptyDescription) {
  const element = $(target);
  if (!movies.length) {
    element.innerHTML = emptyState(emptyTitle, emptyDescription);
    return;
  }
  element.innerHTML = movies.map(movie => movieCard(movie)).join('');
}

function setView(view) {
  state.view = view;
  $$('.view').forEach(section => section.classList.toggle('active', section.id === view + '-view'));
  $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  $('#current-section').textContent = view === 'discover' ? 'Discover' : view === 'watchlist' ? 'My watchlist' : 'Availability alerts';
  $('#sidebar').classList.remove('open');
  if (view === 'watchlist') loadWatchlist();
  if (view === 'alerts') loadNotifications();
}

function renderProfile() {
  const signedIn = Boolean(state.user);
  $('#profile-name').textContent = signedIn ? state.user.name : 'Guest';
  $('#profile-caption').textContent = signedIn ? state.user.email : 'Sign in to sync your list';
  $('#avatar').textContent = signedIn ? (state.user.name || 'M').slice(0, 1).toUpperCase() : 'G';
  $('#profile-action').textContent = signedIn ? '↗' : '＋';
  $('#profile-action').setAttribute('aria-label', signedIn ? 'Sign out' : 'Sign in');
  $('#top-auth').textContent = signedIn ? 'Sign out' : 'Sign in';
}

function updateWatchCount() {
  $('#watch-count').textContent = state.watchlist.length;
  const unread = state.notifications.filter(item => !item.read_at).length;
  $('#alert-dot').hidden = unread === 0;
  $('#top-alert-dot').hidden = unread === 0;
}

async function loadTrending() {
  const grid = $('#trending-grid');
  try {
    const data = await api('/api/movies/trending');
    state.movies = data.results || [];
    renderMovies('#trending-grid', state.movies.slice(0, 10), 'No trending films yet', 'Try refreshing in a moment.');
  } catch (error) {
    grid.innerHTML = emptyState('Movie search needs one setup step', error.message, '✦');
  }
}

async function loadWatchlist() {
  if (!state.user) {
    $('#watchlist-grid').innerHTML = emptyState('Sign in to build your list', 'Your personal watchlist will be saved securely to your account.', '▣');
    return;
  }
  try {
    const data = await api('/api/watchlist');
    state.watchlist = data.results || [];
    const counts = {
      total: state.watchlist.length,
      planned: state.watchlist.filter(item => item.status === 'planned').length,
      watching: state.watchlist.filter(item => item.status === 'watching').length,
      watched: state.watchlist.filter(item => item.status === 'watched').length
    };
    $('#stat-total').textContent = counts.total;
    $('#stat-planned').textContent = counts.planned;
    $('#stat-watching').textContent = counts.watching;
    $('#stat-watched').textContent = counts.watched;
    const visible = state.filter === 'all' ? state.watchlist : state.watchlist.filter(item => item.status === state.filter);
    $('#watch-results-count').textContent = visible.length + ' films';
    const grid = $('#watchlist-grid');
    if (!visible.length) {
      grid.innerHTML = emptyState(state.filter === 'all' ? 'Your list starts here' : 'Nothing in this section yet',
        state.filter === 'all' ? 'Search for a movie and tap the plus icon to save it.' : 'Change a movie status or choose another filter.', '▣');
    } else {
      grid.innerHTML = visible.map(item => movieCard({
        id: item.tmdb_id, title: item.title, poster_path: item.poster_path, release_date: item.release_date
      }, item) + '<div class="watch-edit-row"><select data-status-id="' + item.id + '" aria-label="Change status">' +
        '<option value="planned"' + (item.status === 'planned' ? ' selected' : '') + '>To watch</option>' +
        '<option value="watching"' + (item.status === 'watching' ? ' selected' : '') + '>Watching</option>' +
        '<option value="watched"' + (item.status === 'watched' ? ' selected' : '') + '>Watched</option>' +
        '</select><button class="read-button" data-action="remove" data-id="' + item.id + '">Remove</button></div>').join('');
    }
    updateWatchCount();
  } catch (error) {
    toast(error.message);
  }
}

async function runSearch(query) {
  const block = $('#search-results-block');
  const grid = $('#search-grid');
  block.hidden = false;
  $('#search-heading').textContent = 'Results for "' + query + '"';
  grid.innerHTML = '<div class="loading-state">Searching the movie library...</div>';
  try {
    const data = await api('/api/movies/search?q=' + encodeURIComponent(query));
    renderMovies('#search-grid', data.results || [], 'No movies found', 'Try a different title or spelling.');
    block.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    grid.innerHTML = emptyState('Search is unavailable', error.message, '⌕');
  }
}

async function showDetails(id) {
  try {
    const movie = await api('/api/movies/' + id);
    state.activeMovie = movie;
    $('#detail-title').textContent = movie.title || 'Movie details';
    $('#detail-meta').innerHTML = [
      movie.release_date ? escapeHtml(movie.release_date.slice(0, 4)) : 'Release date TBA',
      movie.runtime ? movie.runtime + ' min' : '',
      movie.vote_average ? '★ ' + Number(movie.vote_average).toFixed(1) : '',
      movie.original_language ? escapeHtml(movie.original_language.toUpperCase()) : ''
    ].filter(Boolean).map(item => '<span>' + item + '</span>').join('');
    $('#detail-overview').textContent = movie.overview || 'No description is available for this title yet.';
    $('#detail-backdrop').style.backgroundImage = movie.backdrop_path
      ? 'linear-gradient(0deg, #1b1820, transparent), url("' + backdropUrl(movie.backdrop_path) + '")'
      : '';
    const saved = state.watchlist.find(item => Number(item.tmdb_id) === Number(movie.id));
    $('#detail-actions').innerHTML = saved
      ? '<button class="secondary-button" data-action="remove" data-id="' + saved.id + '">Remove from watchlist</button>'
      : '<button class="primary-button" data-action="add" data-id="' + movie.id + '">＋ Add to watchlist</button>';
    $('#detail-providers').textContent = 'Checking theatre and OTT options...';
    $('#movie-modal').hidden = false;
    api('/api/movies/' + id + '/providers').then(result => {
      const india = result.india;
      const names = [].concat(india && india.flatrate || []).concat(india && india.rent || []).concat(india && india.buy || [])
        .map(provider => provider.provider_name);
      $('#detail-providers').textContent = names.length
        ? 'OTT options in India: ' + Array.from(new Set(names)).join(', ')
        : 'No India OTT provider details are listed for this title right now.';
    }).catch(() => { $('#detail-providers').textContent = 'OTT availability details are not available right now.'; });
  } catch (error) {
    toast(error.message);
  }
}

async function addToWatchlist(id) {
  if (!state.user) {
    openAuth('login');
    toast('Sign in to save movies to your watchlist.');
    return;
  }
  const movie = state.activeMovie && Number(state.activeMovie.id) === Number(id)
    ? state.activeMovie
    : state.movies.find(item => Number(item.id) === Number(id));
  if (!movie) return showDetails(id);
  try {
    await api('/api/watchlist', {
      method: 'POST',
      body: JSON.stringify({
        tmdb_id: movie.id, title: movie.title, original_title: movie.original_title,
        poster_path: movie.poster_path, backdrop_path: movie.backdrop_path,
        release_date: movie.release_date, overview: movie.overview
      })
    });
    toast('Added to your watchlist.');
    await loadWatchlist();
    if (state.activeMovie) {
      const item = state.watchlist.find(entry => Number(entry.tmdb_id) === Number(id));
      if (item) $('#detail-actions').innerHTML = '<button class="secondary-button" data-action="remove" data-id="' + item.id + '">Remove from watchlist</button>';
    }
  } catch (error) {
    toast(error.message);
  }
}

async function removeFromWatchlist(id) {
  try {
    await api('/api/watchlist/' + id, { method: 'DELETE' });
    toast('Removed from your watchlist.');
    if (state.view === 'watchlist') await loadWatchlist();
    else {
      state.watchlist = state.watchlist.filter(entry => Number(entry.id) !== Number(id));
      updateWatchCount();
      if (state.activeMovie) $('#detail-actions').innerHTML = '<button class="primary-button" data-action="add" data-id="' + state.activeMovie.id + '">＋ Add to watchlist</button>';
    }
  } catch (error) {
    toast(error.message);
  }
}

async function loadNotifications(force) {
  const list = $('#notification-list');
  if (!state.user) {
    list.innerHTML = emptyState('Sign in to receive alerts', 'Your availability updates are linked to your private watchlist.', '♧');
    return;
  }
  list.innerHTML = '<div class="loading-state">Checking your saved films...</div>';
  try {
    const data = force
      ? await api('/api/notifications/check', { method: 'POST', body: '{}' })
      : await api('/api/notifications');
    state.notifications = data.results || [];
    updateWatchCount();
    if (!state.notifications.length) {
      list.innerHTML = emptyState('All quiet for now', 'When a saved movie reaches theatres or gets new OTT options in India, your updates will appear here.', '♧');
      return;
    }
    list.innerHTML = state.notifications.map(item =>
      '<article class="notification-item' + (!item.read_at ? ' unread' : '') + '">' +
      '<div class="notification-symbol">' + (item.kind === 'ott' ? '▣' : '✦') + '</div>' +
      '<div class="notification-copy"><strong>' + escapeHtml(item.title) + '</strong><p>' + escapeHtml(item.message) + '</p>' +
      '<time>' + new Date(item.created_at).toLocaleString() + '</time></div>' +
      (!item.read_at ? '<button class="read-button" data-action="read" data-id="' + item.id + '">Mark read</button>' : '') +
      '</article>'
    ).join('');
  } catch (error) {
    list.innerHTML = emptyState('Could not load alerts', error.message, '!');
  }
}

function openAuth(mode) {
  state.authMode = mode || 'login';
  syncAuthForm();
  $('#auth-modal').hidden = false;
  $('#auth-error').textContent = '';
}

function syncAuthForm() {
  const register = state.authMode === 'register';
  $('#auth-title').textContent = register ? 'Join the movie club.' : 'Welcome back.';
  $('#auth-description').textContent = register ? 'Create an account and start your personal cinema list.' : 'Sign in to keep your watchlist with you.';
  $('#name-field').hidden = !register;
  $('#auth-form [name="name"]').required = register;
  $('#auth-form [name="password"]').autocomplete = register ? 'new-password' : 'current-password';
  $('#auth-submit').innerHTML = register ? 'Create account <span>→</span>' : 'Sign in <span>→</span>';
  $$('.auth-tabs button').forEach(button => button.classList.toggle('active', button.dataset.authMode === state.authMode));
}

async function submitAuth(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const payload = Object.fromEntries(form.entries());
  $('#auth-error').textContent = '';
  $('#auth-submit').disabled = true;
  try {
    const data = await api('/api/auth/' + (state.authMode === 'register' ? 'register' : 'login'), {
      method: 'POST', body: JSON.stringify(payload)
    });
    state.user = data.user;
    $('#auth-modal').hidden = true;
    renderProfile();
    toast(state.authMode === 'register' ? 'Your Movies143 account is ready.' : 'Welcome back.');
    await loadWatchlist();
    if (state.view === 'alerts') await loadNotifications();
  } catch (error) {
    $('#auth-error').textContent = error.message;
  } finally {
    $('#auth-submit').disabled = false;
  }
}

async function signOut() {
  await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  state.user = null;
  state.watchlist = [];
  state.notifications = [];
  renderProfile();
  updateWatchCount();
  if (state.view === 'watchlist') loadWatchlist();
  if (state.view === 'alerts') loadNotifications();
  toast('You have signed out.');
}

document.addEventListener('click', async event => {
  const viewButton = event.target.closest('[data-view]');
  if (viewButton) {
    event.preventDefault();
    setView(viewButton.dataset.view);
    return;
  }
  const action = event.target.closest('[data-action]');
  if (action) {
    const id = Number(action.dataset.id);
    if (action.dataset.action === 'details') return showDetails(id);
    if (action.dataset.action === 'add') return addToWatchlist(id);
    if (action.dataset.action === 'remove') return removeFromWatchlist(id);
    if (action.dataset.action === 'read') {
      await api('/api/notifications/' + id + '/read', { method: 'PATCH', body: '{}' }).catch(error => toast(error.message));
      return loadNotifications();
    }
  }
  if (event.target.closest('[data-focus-search]')) {
    $('#search-input').focus();
    $('#search-input').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (event.target.closest('[data-close-modal]')) {
    $('#auth-modal').hidden = true;
    $('#movie-modal').hidden = true;
  }
});

$('#search-form').addEventListener('submit', event => {
  event.preventDefault();
  const value = $('#search-input').value.trim();
  if (value.length >= 2) runSearch(value);
});
$('#clear-search').addEventListener('click', () => {
  $('#search-input').value = '';
  $('#search-results-block').hidden = true;
});
$('#refresh-trending').addEventListener('click', loadTrending);
$('#mobile-menu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
$('#top-auth').addEventListener('click', () => state.user ? signOut() : openAuth('login'));
$('#profile-action').addEventListener('click', () => state.user ? signOut() : openAuth('login'));
$('#auth-form').addEventListener('submit', submitAuth);
$$('[data-auth-mode]').forEach(button => button.addEventListener('click', () => {
  state.authMode = button.dataset.authMode;
  syncAuthForm();
}));
$('#check-alerts').addEventListener('click', () => loadNotifications(true));
$('#watch-filters').addEventListener('click', event => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  state.filter = button.dataset.filter;
  $$('#watch-filters button').forEach(item => item.classList.toggle('active', item === button));
  loadWatchlist();
});
$('#watchlist-grid').addEventListener('change', async event => {
  const select = event.target.closest('[data-status-id]');
  if (!select) return;
  try {
    await api('/api/watchlist/' + select.dataset.statusId, {
      method: 'PATCH', body: JSON.stringify({ status: select.value })
    });
    toast('Watchlist updated.');
    await loadWatchlist();
  } catch (error) {
    toast(error.message);
  }
});
$('#movie-modal').addEventListener('click', event => { if (event.target === $('#movie-modal')) $('#movie-modal').hidden = true; });
$('#auth-modal').addEventListener('click', event => { if (event.target === $('#auth-modal')) $('#auth-modal').hidden = true; });

async function init() {
  $('#year').textContent = new Date().getFullYear();
  renderProfile();
  await loadTrending();
  try {
    const data = await api('/api/auth/me');
    state.user = data.user;
    renderProfile();
    await loadWatchlist();
  } catch (_) {
    state.user = null;
  }
  updateWatchCount();
}

init();
