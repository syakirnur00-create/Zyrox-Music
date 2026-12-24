const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const state = {
  page: "home",
  queue: [],
  index: -1,
  playing: false,
  shuffle: false,
  repeat: false,
  liked: load("zyrox-liked", []),
  recent: load("zyrox-recent", []),
  discover: null,
  searchTracks: []
};

const audio = $("#audio");
let toastTimer;

const ICON = {
  play: `<svg class="icon-svg solid" viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>`,
  pause: `<svg class="icon-svg solid" viewBox="0 0 24 24"><path d="M7 5.5h3.5v13H7zm6.5 0H17v13h-3.5z"/></svg>`,
  heart: `<svg class="icon-svg" viewBox="0 0 24 24"><path d="M12 20.5s-7-4.4-9.2-9C1.1 7.8 3.6 4.5 7.2 4.5c2.1 0 3.8 1.1 4.8 2.6 1-1.5 2.7-2.6 4.8-2.6 3.6 0 6.1 3.3 4.4 7-2.2 4.6-9.2 9-9.2 9Z"/></svg>`,
  heartFill: `<svg class="icon-svg solid" viewBox="0 0 24 24"><path d="M12 20.5s-7-4.4-9.2-9C1.1 7.8 3.6 4.5 7.2 4.5c2.1 0 3.8 1.1 4.8 2.6 1-1.5 2.7-2.6 4.8-2.6 3.6 0 6.1 3.3 4.4 7-2.2 4.6-9.2 9-9.2 9Z"/></svg>`
};

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}

function save() {
  localStorage.setItem("zyrox-liked", JSON.stringify(state.liked));
  localStorage.setItem("zyrox-recent", JSON.stringify(state.recent));
}

function esc(v = "") {
  return String(v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function art(t) {
  return t.artwork || t.thumbnails?.[0]?.url || "";
}

function fmt(n) {
  if (!Number.isFinite(Number(n)) || n <= 0) return "0:00";
  return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, "0")}`;
}

async function api(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) throw new Error("Request failed");
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

function toast(msg) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

function setPage(page) {
  state.page = page;
  $$(".page").forEach((p) => p.classList.toggle("active", p.id === `page-${page}`));
  $$("[data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  if (page === "library") renderLibrary("liked");
  if (page === "liked") renderList("#likedList", state.liked);
  if (page === "recent") renderList("#recentList", state.recent);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function trackCard(t) {
  return `<article class="track-card" data-play="${esc(t.id)}"><div class="cover-wrap"><img loading="lazy" src="${esc(art(t))}" alt="" onerror="this.style.opacity=.15"><button type="button" class="cover-play" data-play="${esc(t.id)}">${ICON.play}</button></div><strong>${esc(t.title)}</strong><small>${esc(t.artist)}</small></article>`;
}

function rowCard(t) {
  return `<article class="row-card" data-play="${esc(t.id)}"><img class="row-cover" loading="lazy" src="${esc(art(t))}" alt=""><strong>${esc(t.title)}</strong><small>${esc(t.artist)}</small></article>`;
}

function renderTrackRow(selector, tracks) {
  const el = $(selector);
  if (!el) return;
  el.innerHTML = tracks?.length
    ? tracks.slice(0, 12).map(rowCard).join("")
    : `<div class="muted tiny">No tracks available right now.</div>`;
}

async function discover() {
  if ($("#apiStatus")) $("#apiStatus").textContent = "Loading catalogue…";
  try {
    const d = await api("/api/discover", 8000);
    state.discover = d;
    if ($("#trendingGrid")) {
      $("#trendingGrid").innerHTML = d.trending?.length
        ? d.trending.slice(0, 12).map(trackCard).join("")
        : `<div class="empty-state">No trending tracks available.</div>`;
    }
    renderTrackRow("#popularRow", d.popular);
    renderTrackRow("#chillRow", d.chill);
    if ($("#apiStatus")) $("#apiStatus").textContent = "Music services connected";
    $(".status-dot")?.classList.add("online");
  } catch {
    if ($("#trendingGrid")) {
      $("#trendingGrid").innerHTML = `<div class="empty-state">Could not connect to the music service. Check the backend deployment.</div>`;
    }
    if ($("#apiStatus")) $("#apiStatus").textContent = "Service unavailable";
  }
}

function findTrack(id) {
  return [
    ...(state.queue || []),
    ...(state.discover?.trending || []),
    ...(state.discover?.popular || []),
    ...(state.discover?.chill || []),
    ...(state.searchTracks || []),
    ...(state.liked || []),
    ...(state.recent || [])
  ].find((t) => String(t.id) === String(id));
}

function playTrack(track, queue) {
  if (!track) return;
  if (queue?.length) state.queue = queue;
  else if (!state.queue.some((t) => t.id === track.id)) state.queue = [track];

  let i = state.queue.findIndex((t) => t.id === track.id);
  if (i < 0) {
    state.queue.push(track);
    i = state.queue.length - 1;
  }
  state.index = i;
  const t = state.queue[i];

  if (!t.streamUrl) {
    toast("This catalogue result has no playable audio source.");
    return;
  }

  audio.src = `/api/stream?trackId=${encodeURIComponent(t.id)}`;
  audio.play().then(() => {
    state.playing = true;
    updatePlayer();
  }).catch(() => toast("Playback could not start. Try another track."));

  state.recent = [t, ...state.recent.filter((x) => x.id !== t.id)].slice(0, 40);
  save();
  updatePlayer();
}

function current() {
  return state.queue[state.index];
}

function updatePlayer() {
  const t = current();
  if (t) {
    if ($("#playerTitle")) $("#playerTitle").textContent = t.title;
    if ($("#playerArtist")) $("#playerArtist").textContent = t.artist;
    if ($("#playerArt")) $("#playerArt").src = art(t);
    const isLiked = state.liked.some((x) => x.id === t.id);
    if ($("#playerLike")) {
      $("#playerLike").classList.toggle("liked", isLiked);
      $("#playerLike").innerHTML = isLiked ? ICON.heartFill : ICON.heart;
    }
  }
  if ($("#playBtn")) $("#playBtn").innerHTML = audio.paused ? ICON.play : ICON.pause;
  if ($("#shuffleBtn")) $("#shuffleBtn").classList.toggle("active", state.shuffle);
  if ($("#repeatBtn")) $("#repeatBtn").classList.toggle("active", state.repeat);
}

function toggleLike(t) {
  if (!t) return;
  const exists = state.liked.some((x) => x.id === t.id);
  state.liked = exists ? state.liked.filter((x) => x.id !== t.id) : [t, ...state.liked];
  save();
  updatePlayer();
  renderLibrary("liked");
  renderList("#likedList", state.liked);
  toast(exists ? "Removed from Liked Songs" : "Added to Liked Songs");
}

function next() {
  if (!state.queue.length) return;
  let i = state.shuffle ? Math.floor(Math.random() * state.queue.length) : state.index + 1;
  if (i >= state.queue.length) {
    if (state.repeat) i = 0;
    else return;
  }
  state.index = i;
  playTrack(state.queue[i], state.queue);
}

function prev() {
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  state.index = Math.max(0, state.index - 1);
  playTrack(state.queue[state.index], state.queue);
}

function renderList(selector, items) {
  const el = $(selector);
  if (!el) return;
  el.innerHTML = items?.length
    ? `<div class="result-list">${items.map((t) => `<div class="result-track"><img src="${esc(art(t))}" alt=""><div><strong>${esc(t.title)}</strong><small>${esc(t.artist)}</small></div><button type="button" data-play="${esc(t.id)}">${ICON.play}</button><button type="button" data-like="${esc(t.id)}">${ICON.heart}</button></div>`).join("")}</div>`
    : `<div class="empty-state">Nothing here yet. Explore music and save your favourites.</div>`;
}

function renderLibrary(tab) {
  $$("[data-library]").forEach((b) => b.classList.toggle("active", b.dataset.library === tab));
  renderList("#libraryList", tab === "liked" ? state.liked : state.recent);
}

async function search(q) {
  if (!q.trim()) return;
  $("#suggestions")?.classList.add("hidden");
  if ($("#searchResults")) $("#searchResults").innerHTML = '<div class="loading">Searching music…</div>';
  try {
    const d = await api(`/api/search?q=${encodeURIComponent(q)}`, 8000);
    state.searchTracks = d.songs || [];
    let html = `<h3 class="results-title">Songs</h3>`;
    html += d.songs?.length
      ? `<div class="result-list">${d.songs.map((t) => `<div class="result-track"><img src="${esc(art(t))}" alt=""><div><strong>${esc(t.title)}</strong><small>${esc(t.artist)}</small></div><button type="button" data-play="${esc(t.id)}">${ICON.play}</button><button type="button" data-like="${esc(t.id)}">${ICON.heart}</button></div>`).join("")}</div>`
      : '<div class="empty-state">No matching tracks found in the playable catalogue.</div>';
    if (d.albums?.length) {
      html += `<h3 class="results-title">Albums</h3><div class="track-row">${d.albums.slice(0, 8).map((a) => `<article class="row-card"><img class="row-cover" src="${esc(a.artwork)}"><strong>${esc(a.title)}</strong><small>${esc(a.artist)}</small></article>`).join("")}</div>`;
    }
    if (d.artists?.length) {
      html += `<h3 class="results-title">Artists</h3><div class="track-row">${d.artists.slice(0, 8).map((a) => `<article class="row-card"><img class="row-cover" src="${esc(a.artwork)}"><strong>${esc(a.name)}</strong><small>Artist</small></article>`).join("")}</div>`;
    }
    if ($("#searchResults")) $("#searchResults").innerHTML = html;
  } catch {
    if ($("#searchResults")) $("#searchResults").innerHTML = '<div class="empty-state">Search service unavailable. Please try again.</div>';
  }
}

function finishIntroToLogin() {
  const splash = $("#splash");
  const welcome = $("#welcome");
  const app = $("#app");

  if (splash) {
    splash.classList.add("dismissed");
    splash.classList.add("hidden");
  }

  app?.classList.add("hidden");
  welcome?.classList.remove("hidden");
}

function enterAppAsGuest() {
  sessionStorage.setItem("zyrox-entered", "1");
  $("#splash")?.classList.add("hidden");
  $("#welcome")?.classList.add("hidden");
  $("#app")?.classList.remove("hidden");
  toast("Signed in as Guest");
  discover();
}

let suggestTimer;
$("#searchInput")?.addEventListener("input", (e) => {
  const q = e.target.value.trim();
  clearTimeout(suggestTimer);
  if (!q) {
    $("#suggestions")?.classList.add("hidden");
    return;
  }
  suggestTimer = setTimeout(async () => {
    try {
      const d = await api(`/api/suggestions?q=${encodeURIComponent(q)}`, 5000);
      if ($("#suggestions")) {
        $("#suggestions").innerHTML = (d.suggestions || []).map((s) => `<button type="button">${esc(s)}</button>`).join("");
        $("#suggestions").classList.toggle("hidden", !d.suggestions?.length);
      }
    } catch {}
  }, 250);
});

$("#searchInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") search(e.target.value);
});

$("#suggestions")?.addEventListener("click", (e) => {
  if (e.target.tagName === "BUTTON") {
    $("#searchInput").value = e.target.textContent;
    search(e.target.textContent);
  }
});

if ($("#clearSearch")) {
  $("#clearSearch").onclick = () => {
    if ($("#searchInput")) $("#searchInput").value = "";
    if ($("#searchResults")) $("#searchResults").innerHTML = '<div class="empty-state">Search for a song, artist or mood.</div>';
    $("#suggestions")?.classList.add("hidden");
  };
}

document.addEventListener("click", (e) => {
  const p = e.target.closest("[data-page]");
  if (p) {
    e.preventDefault();
    setPage(p.dataset.page);
  }
  const g = e.target.closest("[data-goto]");
  if (g) setPage(g.dataset.goto);

  const play = e.target.closest("[data-play]");
  if (play) {
    const t = findTrack(play.dataset.play);
    if (t) {
      const pool = state.searchTracks?.length && state.page === "search"
        ? state.searchTracks
        : (state.discover?.trending || []);
      playTrack(t, pool);
    }
  }

  const like = e.target.closest("[data-like]");
  if (like) {
    const t = findTrack(like.dataset.like);
    if (t) toggleLike(t);
  }
});

$$("[data-library]").forEach((b) => {
  b.onclick = () => renderLibrary(b.dataset.library);
});

if ($("#guestBtn")) {
  $("#guestBtn").onclick = enterAppAsGuest;
}

if ($("#exploreBtn")) $("#exploreBtn").onclick = () => setPage("search");
if ($("#settingsBtn")) $("#settingsBtn").onclick = () => setPage("settings");

if ($("#playBtn")) {
  $("#playBtn").onclick = () => {
    if (!audio.src) {
      toast("Choose a track first.");
      return;
    }
    audio.paused ? audio.play() : audio.pause();
    updatePlayer();
  };
}

if ($("#nextBtn")) $("#nextBtn").onclick = next;
if ($("#prevBtn")) $("#prevBtn").onclick = prev;
if ($("#shuffleBtn")) $("#shuffleBtn").onclick = () => { state.shuffle = !state.shuffle; updatePlayer(); };
if ($("#repeatBtn")) $("#repeatBtn").onclick = () => { state.repeat = !state.repeat; updatePlayer(); };
if ($("#playerLike")) $("#playerLike").onclick = () => toggleLike(current());
if ($("#volume")) $("#volume").oninput = (e) => { audio.volume = Number(e.target.value); };
if ($("#progress")) {
  $("#progress").oninput = (e) => {
    if (audio.duration) audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
  };
}

audio.addEventListener("timeupdate", () => {
  if (audio.duration) {
    if ($("#progress")) $("#progress").value = (audio.currentTime / audio.duration) * 1000;
    if ($("#currentTime")) $("#currentTime").textContent = fmt(audio.currentTime);
    if ($("#duration")) $("#duration").textContent = fmt(audio.duration);
  }
});

audio.addEventListener("play", updatePlayer);
audio.addEventListener("pause", updatePlayer);
audio.addEventListener("ended", () => {
  if (state.repeat) {
    audio.currentTime = 0;
    audio.play();
  } else {
    next();
  }
});

if ($("#resetData")) {
  $("#resetData").onclick = () => {
    if (confirm("Clear your saved likes and listening history on this browser?")) {
      state.liked = [];
      state.recent = [];
      save();
      renderLibrary("liked");
      renderList("#likedList", []);
      renderList("#recentList", []);
      toast("Local library cleared");
    }
  };
}

if ($("#queueBtn")) {
  $("#queueBtn").onclick = () => toast(state.queue.length ? `${state.queue.length} tracks in current queue` : "Your queue is empty");
}

setTimeout(finishIntroToLogin, 500);
