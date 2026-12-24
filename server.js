const express = require("express");
const cors = require("cors");
const path = require("path");
const YTMusic = require("ytmusic-api");

const app = express();
const PORT = process.env.PORT || 3000;
const AUDIUS = "https://api.audius.co/v1";
const publicDir = path.join(__dirname, "public");

app.disable("x-powered-by");
app.use(cors({ origin: process.env.CORS_ORIGIN || true }));
app.use(express.json({ limit: "32kb" }));
app.use(express.static(publicDir));

const music = new YTMusic();
let musicReady = false;
let musicInitPromise = null;

async function initMusic() {
  if (musicReady) return true;
  if (!musicInitPromise) {
    musicInitPromise = music.initialize()
      .then(() => { musicReady = true; return true; })
      .catch((err) => { musicInitPromise = null; throw err; });
  }
  return musicInitPromise;
}

async function audius(pathname) {
  const response = await fetch(`${AUDIUS}${pathname}`, {
    headers: { Accept: "application/json", "User-Agent": "ZYROX-MUSIC/2.0" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`Audius request failed (${response.status})`);
  return response.json();
}

function unique(items, key) {
  const seen = new Set();
  return (items || []).filter((item) => {
    const value = key(item);
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function trackFromAudius(track) {
  const artwork = track.artwork || {};
  const image = artwork["1000x1000"] || artwork["480x480"] || artwork["150x150"] || "";
  return {
    id: String(track.id),
    provider: "audius",
    title: track.title || "Untitled track",
    artist: track.user?.name || "Unknown artist",
    duration: Number(track.duration) || 0,
    artwork: image,
    genre: track.genre || "",
    streamUrl: `${AUDIUS}/tracks/${encodeURIComponent(track.id)}/stream`,
    permalink: track.permalink || "",
    downloadable: Boolean(track.downloadable)
  };
}

async function trending(limit = 20) {
  const data = await audius(`/tracks/trending?limit=${limit}`);
  return unique((data.data || []).map(trackFromAudius), t => t.id);
}

async function searchAudius(query, limit = 20, offset = 0) {
  const params = new URLSearchParams({
    query, limit: String(limit), offset: String(offset)
  });
  const data = await audius(`/tracks/search?${params}`);
  return unique((data.data || []).map(trackFromAudius), t => t.id);
}

function normalizeAlbum(album) {
  return {
    id: album.albumId || "",
    title: album.name || album.title || "Untitled album",
    artist: album.artist?.name || album.artists?.map(a => a.name).join(", ") || "Unknown artist",
    artwork: album.thumbnails?.at(-1)?.url || album.thumbnails?.[0]?.url || ""
  };
}

function normalizeArtist(artist) {
  return {
    id: artist.artistId || artist.browseId || "",
    name: artist.name || "Unknown artist",
    artwork: artist.thumbnails?.at(-1)?.url || artist.thumbnails?.[0]?.url || ""
  };
}

app.get("/api/status", async (_req, res) => {
  let ytmusic = false;
  try { await initMusic(); ytmusic = true; } catch {}
  res.json({
    status: "online",
    service: "ZYROX MUSIC API",
    catalog: "Audius",
    metadata: ytmusic ? "ready" : "degraded",
    timestamp: new Date().toISOString()
  });
});

app.get("/api/discover", async (_req, res) => {
  const sections = await Promise.allSettled([
    trending(18),
    searchAudius("pop hits", 16),
    searchAudius("electronic chill", 16),
    searchAudius("hip hop rap", 16)
  ]);
  const values = sections.map(s => s.status === "fulfilled" ? s.value : []);
  let albums = [], artists = [];
  try {
    await initMusic();
    const [a, b] = await Promise.all([
      music.searchAlbums("popular albums"),
      music.searchArtists("popular artists")
    ]);
    albums = unique((a || []).map(normalizeAlbum), x => x.id).slice(0, 12);
    artists = unique((b || []).map(normalizeArtist), x => x.id || x.name).slice(0, 12);
  } catch {}
  res.json({
    trending: values[0],
    popular: values[1],
    chill: values[2],
    hiphop: values[3],
    albums,
    artists
  });
});

app.get("/api/suggestions", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 120);
  if (!q) return res.json({ suggestions: [] });
  try {
    await initMusic();
    const result = await music.getSearchSuggestions(q);
    res.json({ suggestions: unique(Array.isArray(result) ? result : [], x => String(x)).slice(0, 8) });
  } catch {
    res.json({ suggestions: [q] });
  }
});

app.get("/api/search", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 120);
  if (!q) return res.json({ songs: [], albums: [], artists: [] });
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 40);
  const [songsResult, metadataResult] = await Promise.allSettled([
    searchAudius(q, limit),
    (async () => {
      await initMusic();
      const [a, b] = await Promise.all([music.searchAlbums(q), music.searchArtists(q)]);
      return {
        albums: unique((a || []).map(normalizeAlbum), x => x.id),
        artists: unique((b || []).map(normalizeArtist), x => x.id || x.name)
      };
    })()
  ]);
  res.json({
    songs: songsResult.status === "fulfilled" ? songsResult.value : [],
    albums: metadataResult.status === "fulfilled" ? metadataResult.value.albums : [],
    artists: metadataResult.status === "fulfilled" ? metadataResult.value.artists : []
  });
});

app.get("/api/album/:id", async (req, res) => {
  try {
    await initMusic();
    const album = await music.getAlbum(req.params.id);
    res.json({
      id: album.albumId || req.params.id,
      title: album.name || album.title || "Untitled album",
      artist: album.artist?.name || "Unknown artist",
      artwork: album.thumbnails?.at(-1)?.url || "",
      songs: (album.songs || []).map(s => ({
        title: s.name || s.title || "Untitled track",
        artist: s.artist?.name || album.artist?.name || "Unknown artist",
        videoId: s.videoId || "",
        duration: s.duration || 0,
        artwork: s.thumbnails?.at(-1)?.url || ""
      }))
    });
  } catch (err) {
    res.status(503).json({ error: "Album metadata is temporarily unavailable." });
  }
});

app.get("/api/lyrics/:videoId", async (req, res) => {
  try {
    await initMusic();
    const lyrics = await music.getLyrics(req.params.videoId);
    res.json({ lyrics: Array.isArray(lyrics) ? lyrics.join("\n") : lyrics || "" });
  } catch {
    res.json({ lyrics: "" });
  }
});

// Redirect only provider track IDs. Do not accept arbitrary URLs here.
app.get("/api/stream", (req, res) => {
  const trackId = String(req.query.trackId || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(trackId)) {
    return res.status(400).json({ error: "A valid Audius track ID is required." });
  }
  res.redirect(302, `${AUDIUS}/tracks/${encodeURIComponent(trackId)}/stream`);
});

app.get("*", (_req, res) => res.sendFile(path.join(publicDir, "index.html")));

app.listen(PORT, () => console.log(`ZYROX MUSIC listening on ${PORT}`));
