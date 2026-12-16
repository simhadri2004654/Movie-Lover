(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const state = { user: null, movies: [], view: "all", authMode: "login", editingId: null, toastTimer: null };

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options
    });
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && url !== "/api/auth/login" && url !== "/api/auth/register") showAuth();
      throw new Error(data.error || "Something went wrong.");
    }
    return data;
  }

  function toast(message) {
    const node = $("#toast");
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => node.classList.remove("show"), 2600);
  }

  function showAuth() {
    state.user = null;
    $("#appScreen").classList.add("hidden");
    $("#authScreen").classList.remove("hidden");
  }

  function showApp(user) {
    state.user = user;
    $("#authScreen").classList.add("hidden");
    $("#appScreen").classList.remove("hidden");
    $("#profileName").textContent = user.name;
    $("#profileEmail").textContent = user.email;
    $("#avatar").textContent = (user.name || "R").trim().charAt(0).toUpperCase();
    $("#welcomeTitle").innerHTML = "Your cinema, <em>" + escapeHtml(firstName(user.name)) + ".</em>";
    $("#todayLabel").textContent = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date());
    loadAll();
  }

  function firstName(name) { return String(name || "your story").trim().split(/\s+/)[0]; }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(date);
  }

  function formatDateTimeLocal(value) {
    const date = value ? new Date(value) : new Date();
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  }

  function formatTime12(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  }

  function populateTimeOptions() {
    $("#watchedMinute").innerHTML = Array.from({ length: 60 }, (_, minute) =>
      '<option value="' + String(minute).padStart(2, "0") + '">' + String(minute).padStart(2, "0") + '</option>'
    ).join("");
  }

  function currentFilter() {
    const chip = $(".chip.active");
    return chip ? chip.dataset.filter : "all";
  }

  function setView(view) {
    state.view = view;
    $$(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    $$(".chip").forEach(button => button.classList.toggle("active", button.dataset.filter === view));
    const labels = { all: "MY COLLECTION", theatre: "THEATRE DIARIES", ott: "OTT NIGHTS", favorites: "FAVOURITES" };
    const titles = { all: "Your collection", theatre: "Theatre diaries", ott: "OTT nights", favorites: "Your favourites" };
    $("#crumbName").textContent = labels[view] || labels.all;
    $("#collectionTitle").childNodes[0].textContent = titles[view] + " ";
    renderMovies();
    $("#sidebar").classList.remove("open");
  }

  async function loadAll() {
    try {
      const [movieData, statsData] = await Promise.all([api("/api/movies"), api("/api/stats")]);
      state.movies = movieData.movies || [];
      const stats = statsData.stats || {};
      $("#statTotal").textContent = stats.total || 0;
      $("#statTheatre").textContent = stats.theatre || 0;
      $("#statOtt").textContent = stats.ott || 0;
      $("#statRating").textContent = stats.average_rating ?? "—";
      renderMovies();
    } catch (error) { toast(error.message); }
  }

  function visibleMovies() {
    const search = $("#searchInput").value.trim().toLowerCase();
    const filter = currentFilter();
    let movies = state.movies.filter(movie => {
      if (filter === "theatre" && movie.watchType !== "theatre") return false;
      if (filter === "ott" && movie.watchType !== "ott") return false;
      if (filter === "favorites" && !movie.isFavorite) return false;
      const searchable = [movie.title, movie.description, movie.language, movie.platform, movie.review].join(" ").toLowerCase();
      return !search || searchable.includes(search);
    });
    const sort = $("#sortSelect").value;
    movies = movies.slice();
    if (sort === "oldest") movies.sort((a, b) => new Date(a.watchedAt) - new Date(b.watchedAt));
    else if (sort === "top") movies.sort((a, b) => (Number(b.rating) || -1) - (Number(a.rating) || -1));
    else if (sort === "lowest") movies.sort((a, b) => (Number(a.rating) || 99) - (Number(b.rating) || 99));
    else if (sort === "title") movies.sort((a, b) => a.title.localeCompare(b.title));
    else movies.sort((a, b) => new Date(b.watchedAt) - new Date(a.watchedAt));
    return movies;
  }

  function posterMarkup(movie) {
    const title = escapeHtml(movie.title);
    const placeholder = '<div class="poster-placeholder"><span>✦</span><strong>' + title + '</strong></div>';
    if (!movie.posterUrl) return placeholder;
    return '<img src="' + escapeHtml(movie.posterUrl) + '" alt="' + title + ' poster" loading="lazy" referrerpolicy="no-referrer"><div class="poster-placeholder" hidden><span>✦</span><strong>' + title + '</strong></div>';
  }
  function renderMovies() {
    const movies = visibleMovies();
    $("#movieCount").textContent = movies.length;
    $("#movieGrid").innerHTML = movies.map(movie => {
      const id = Number(movie.id);
      const rating = movie.rating === null || movie.rating === undefined ? "—" : Number(movie.rating).toFixed(1);
      const details = [movie.releaseYear, movie.language, formatDate(movie.watchedAt)].filter(Boolean).join(" · ");
      const type = movie.watchType === "theatre" ? "THEATRE" : "OTT";
      return '<article class="movie-card" data-open="' + id + '"><div class="poster">' + posterMarkup(movie) +
        '<span class="poster-badge">' + type + '</span><button class="favorite-toggle ' + (movie.isFavorite ? "on" : "") +
        '" data-favorite="' + id + '" title="Toggle favourite" aria-label="Toggle favourite">' + (movie.isFavorite ? "♥" : "♡") +
        '</button></div><div class="movie-info"><div class="movie-title-row"><h3 class="movie-title">' + escapeHtml(movie.title) +
        '</h3><span class="movie-rating">★ ' + rating + '</span></div><p class="movie-meta">' + escapeHtml(details || "A new memory") +
        (movie.platform ? " · " + escapeHtml(movie.platform) : "") + '</p><p class="movie-review">' +
        escapeHtml(movie.review || "No review added yet. Your memory is safe here.") +
        '</p><div class="movie-actions"><button data-edit="' + id + '">✎ Edit details</button><button data-delete="' + id + '">Delete ×</button></div></div></article>';
    }).join("");
    document.querySelectorAll("#movieGrid .poster img").forEach(image => image.addEventListener("error", () => {
      image.hidden = true;
      if (image.nextElementSibling) image.nextElementSibling.hidden = false;
    }, { once: true }));
    $("#emptyState").classList.toggle("hidden", movies.length !== 0);
    $("#movieGrid").classList.toggle("hidden", movies.length === 0);
  }

  function openModal(movie = null) {
    state.editingId = movie ? Number(movie.id) : null;
    $("#movieForm").reset();
    $("#movieError").textContent = "";
    $("#modalTitle").textContent = movie ? "Edit this memory." : "A new memory.";
    $(".modal-head .eyebrow").textContent = movie ? "UPDATE YOUR ARCHIVE" : "ADD TO YOUR ARCHIVE";
    $("#saveMovieBtn").textContent = movie ? "Save changes ↗" : "Save to journal ↗";
    $("#movieTitle").value = movie?.title || "";
    $("#watchType").value = movie?.watchType || "theatre";
    $("#rating").value = movie?.rating ?? "";
    const watchedLocal = formatDateTimeLocal(movie?.watchedAt).split("T");
    $("#watchedDate").value = watchedLocal[0];
    const watchedParts = (watchedLocal[1] || "19:00").split(":");
    const hour24 = Number(watchedParts[0]);
    $("#watchedHour").value = String(hour24 % 12 || 12).padStart(2, "0");
    $("#watchedMinute").value = String(watchedParts[1] || "00").padStart(2, "0");
    $("#watchedPeriod").value = hour24 >= 12 ? "PM" : "AM";
    $("#description").value = movie?.description || "";
    $("#releaseYear").value = movie?.releaseYear ?? "";
    $("#language").value = movie?.language || "";
    $("#platform").value = movie?.platform || "";
    $("#posterUrl").value = movie?.posterUrl || "";
    $("#review").value = movie?.review || "";
    $("#isFavorite").checked = Boolean(movie?.isFavorite);
    $("#movieModal").classList.remove("hidden");
    $("#movieTitle").focus();
  }

  function closeModal() {
    $("#movieModal").classList.add("hidden");
    state.editingId = null;
  }

  async function saveMovie(event) {
    event.preventDefault();
    $("#movieError").textContent = "";
    const dateValue = $("#watchedDate").value;
    const [year, month, day] = dateValue.split("-").map(Number);
    const hour12 = Number($("#watchedHour").value);
    const hour24 = (hour12 % 12) + ($("#watchedPeriod").value === "PM" ? 12 : 0);
    const minute = Number($("#watchedMinute").value);
    const date = new Date(year, month - 1, day, hour24, minute, 0);
    if (!dateValue || Number.isNaN(date.getTime())) {
      $("#movieError").textContent = "Please choose a valid watched date and time.";
      return;
    }
    const body = {
      title: $("#movieTitle").value, watchType: $("#watchType").value, rating: $("#rating").value,
      watchedAt: date.toISOString(), description: $("#description").value, releaseYear: $("#releaseYear").value,
      language: $("#language").value, platform: $("#platform").value,
      posterUrl: $("#posterUrl").value, review: $("#review").value, isFavorite: $("#isFavorite").checked
    };
    const button = $("#saveMovieBtn");
    button.disabled = true;
    button.textContent = "Saving...";
    const wasEditing = Boolean(state.editingId);
    try {
      if (state.editingId) await api("/api/movies/" + state.editingId, { method: "PUT", body: JSON.stringify(body) });
      else await api("/api/movies", { method: "POST", body: JSON.stringify(body) });
      closeModal();
      await loadAll();
      toast(wasEditing ? "Your memory has been updated." : "Movie added to your journal.");
    } catch (error) { $("#movieError").textContent = error.message; }
    finally {
      button.disabled = false;
      button.textContent = wasEditing ? "Save changes ↗" : "Save to journal ↗";
    }
  }

  async function toggleFavorite(id) {
    const movie = state.movies.find(item => Number(item.id) === id);
    if (!movie) return;
    const body = {
      title: movie.title, watchType: movie.watchType, rating: movie.rating, watchedAt: movie.watchedAt,
      description: movie.description, releaseYear: movie.releaseYear, language: movie.language, platform: movie.platform,
      posterUrl: movie.posterUrl, review: movie.review, isFavorite: !movie.isFavorite
    };
    try {
      await api("/api/movies/" + id, { method: "PUT", body: JSON.stringify(body) });
      await loadAll();
      toast(body.isFavorite ? "Added to your favourites ♥" : "Removed from favourites.");
    } catch (error) { toast(error.message); }
  }

  async function deleteMovie(id) {
    const movie = state.movies.find(item => Number(item.id) === id);
    if (!movie || !window.confirm('Remove "' + movie.title + '" from your journal?')) return;
    try {
      await api("/api/movies/" + id, { method: "DELETE" });
      await loadAll();
      toast("Movie removed from your journal.");
    } catch (error) { toast(error.message); }
  }

  function openMovieDetails(movie) {
    if (!movie) return;
    $("#detailTitle").textContent = movie.title;
    $("#detailMeta").textContent = [movie.releaseYear, movie.language, movie.watchType === "theatre" ? "Theatre" : "OTT", movie.platform].filter(Boolean).join(" · ");
    $("#detailRating").textContent = movie.rating === null || movie.rating === undefined ? "Not rated yet" : "★ " + Number(movie.rating).toFixed(1) + " / 10";
    $("#detailDescription").textContent = movie.description || "No movie description added yet. Choose Edit movie to add a synopsis.";
    $("#detailWatch").textContent = formatDate(movie.watchedAt) + " · " + formatTime12(movie.watchedAt);
    $("#detailReview").textContent = movie.review || "You haven't written a review for this movie yet.";
    $("#detailPoster").innerHTML = posterMarkup(movie);
    const image = $("#detailPoster img");
    if (image) image.addEventListener("error", () => {
      image.hidden = true;
      if (image.nextElementSibling) image.nextElementSibling.hidden = false;
    }, { once: true });
    $("#detailEditBtn").onclick = () => {
      $("#movieDetailsModal").classList.add("hidden");
      openModal(movie);
    };
    $("#movieDetailsModal").classList.remove("hidden");
  }

  function closeMovieDetails() {
    $("#movieDetailsModal").classList.add("hidden");
  }

  function exportCsv() {
    const rows = visibleMovies();
    if (!rows.length) return toast("There are no movies to export.");
    const columns = ["title", "watchType", "watchedAt", "rating", "releaseYear", "language", "platform", "description", "review", "isFavorite"];
    const csvCell = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
    const csv = [columns.join(","), ...rows.map(movie => columns.map(key => csvCell(movie[key])).join(","))].join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "reelvault-movie-journal.csv";
    anchor.click();
    URL.revokeObjectURL(url);
    toast("Your journal export is ready.");
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    const register = mode === "register";
    $$(".auth-tab").forEach(button => button.classList.toggle("active", button.dataset.authMode === mode));
    $("#nameWrap").classList.toggle("hidden", !register);
    $("#name").required = register;
    $("#authEyebrow").textContent = register ? "START YOUR COLLECTION" : "WELCOME BACK";
    $("#authTitle").textContent = register ? "A new chapter begins." : "Your story continues.";
    $("#authSubtitle").textContent = register ? "Create an account for your personal cinema journal." : "Sign in to open your cinema journal.";
    $("#authSubmit").innerHTML = register ? "Create my journal <span>↗</span>" : "Enter ReelVault <span>↗</span>";
    $("#authError").textContent = "";
  }

  async function submitAuth(event) {
    event.preventDefault();
    $("#authError").textContent = "";
    const button = $("#authSubmit");
    button.disabled = true;
    try {
      const register = state.authMode === "register";
      const body = { email: $("#email").value, password: $("#password").value };
      if (register) body.name = $("#name").value;
      const data = await api(register ? "/api/auth/register" : "/api/auth/login", {
        method: "POST", body: JSON.stringify(body)
      });
      showApp(data.user);
    } catch (error) { $("#authError").textContent = error.message; }
    finally { button.disabled = false; }
  }

  async function logout() {
    try { await api("/api/auth/logout", { method: "POST" }); } catch {}
    showAuth();
    $("#password").value = "";
    setAuthMode("login");
  }

  function bindEvents() {
    $("#authForm").addEventListener("submit", submitAuth);
    $$(".auth-tab").forEach(button => button.addEventListener("click", () => setAuthMode(button.dataset.authMode)));
    $("#movieForm").addEventListener("submit", saveMovie);
    $("#addTopBtn").addEventListener("click", () => openModal());
    $("#emptyAddBtn").addEventListener("click", () => openModal());
    $("#exportBtn").addEventListener("click", exportCsv);
    $("#logoutBtn").addEventListener("click", logout);
    $("#menuBtn").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
    $("#searchInput").addEventListener("input", renderMovies);
    $("#sortSelect").addEventListener("change", renderMovies);
    $$(".nav-link").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
    $$(".chip").forEach(button => button.addEventListener("click", () => setView(button.dataset.filter)));
    $$("[data-close-modal]").forEach(button => button.addEventListener("click", closeModal));
    $("#movieGrid").addEventListener("click", event => {
      const favorite = event.target.closest("[data-favorite]");
      const edit = event.target.closest("[data-edit]");
      const remove = event.target.closest("[data-delete]");
      if (favorite) toggleFavorite(Number(favorite.dataset.favorite));
      if (edit) {
        const movie = state.movies.find(item => Number(item.id) === Number(edit.dataset.edit));
        if (movie) openModal(movie);
      }
      if (remove) deleteMovie(Number(remove.dataset.delete));
      if (!favorite && !edit && !remove) {
        const card = event.target.closest("[data-open]");
        if (card) openMovieDetails(state.movies.find(item => Number(item.id) === Number(card.dataset.open)));
      }
    });
    document.querySelectorAll("[data-close-details]").forEach(button => button.addEventListener("click", closeMovieDetails));
    document.addEventListener("keydown", event => { if (event.key === "Escape") closeModal(); });
  }

  async function boot() {
    populateTimeOptions();
    bindEvents();
    try {
      const data = await api("/api/auth/me");
      showApp(data.user);
    } catch { showAuth(); }
  }

  boot();
})();