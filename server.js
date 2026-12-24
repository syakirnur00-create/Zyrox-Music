
const express = require("express");
const scrapr = require("@coflyn/scrapr");
const cors = require("cors");
const path = require("path");
const YTMusic = require("ytmusic-api");

const app = express();
const PORT = process.env.PORT || 3000;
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
    musicInitPromise = music.initialize({
      GL: "MY",
      HL: "en",
      cache: {
        ttl: 5 * 60 * 1000,
        size: 100
      }
    })
    .then(() => {
      musicReady = true;
      return true;
    })
    .catch((error) => {
      musicInitPromise = null;
      throw error;
    });
  }

  return musicInitPromise;
}

// Helpers

function unique(items, key) {
  const seen = new Set();

  return (items || []).filter((item) => {
    const value = key(item);

    if (!value || seen.has(value)) return false;

    seen.add(value);
    return true;
  });
}

function thumbnail(item) {
  const images = item?.thumbnails || item?.thumbnail || [];

  if (typeof images === "string") return images;

  if (!Array.isArray(images)) return images?.url || "";

  return images.at(-1)?.url || images[0]?.url || "";
}

function artistName(item) {
  if (item?.artist?.name) return item.artist.name;

  if (Array.isArray(item?.artists)) {
    return item.artists.map((artist) => artist.name).filter(Boolean).join(", ");
  }

  return "Unknown artist";
}

function normalizeSong(song) {
  const videoId = song.videoId || song.id || "";

  return {
    id: String(videoId),
    videoId: String(videoId),
    provider: "youtube-music",
    title: song.name || song.title || "Untitled track",
    artist: artistName(song),
    album: song.album?.name || "",
    albumId: song.album?.albumId || "",
    duration: song.duration || 0,
    artwork: thumbnail(song),
    year: song.year || "",
    explicit: Boolean(song.explicit),
    streamUrl: null,
    permalink: videoId
      ? `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`
      : ""
  };
}

function normalizeAlbum(album) {
  return {
    id: album.albumId || album.id || "",
    title: album.name || album.title || "Untitled album",
    artist: artistName(album),
    artwork: thumbnail(album),
    year: album.year || "",
    type: album.type || "Album"
  };
}

function normalizeArtist(artist) {
  return {
    id: artist.artistId || artist.browseId || "",
    name: artist.name || "Unknown artist",
    artwork: thumbnail(artist)
  };
}

async function searchSongs(query, limit = 20) {
  await initMusic();

  const results = await music.searchSongs(query, { limit });

  return unique(
    (results || []).map(normalizeSong),
    (song) => song.id
  );
}

// Status

app.get("/api/status", async (_req, res) => {
  try {
    await initMusic();

    res.json({
      status: "online",
      service: "ZYROX MUSIC API",
      catalog: "YouTube Music",
      metadata: "ready",
      playback: "external-source-required",
      region: "MY",
      timestamp: new Date().toISOString()
    });
  } catch {
    res.status(503).json({
      status: "degraded",
      service: "ZYROX MUSIC API",
      catalog: "YouTube Music",
      metadata: "unavailable",
      timestamp: new Date().toISOString()
    });
  }
});

// Discover

app.get("/api/discover", async (_req, res) => {
  try {
    const sections = await Promise.allSettled([
      searchSongs("Top songs Malaysia", 18),
      searchSongs("Popular hits 2026", 16),
      searchSongs("Chill music", 16),
      searchSongs("Hip hop rap hits", 16),
      (async () => {
        await initMusic();
        return music.searchAlbums("Popular albums", { limit: 12 });
      })(),
      (async () => {
        await initMusic();
        return music.searchArtists("Popular artists", { limit: 12 });
      })()
    ]);

    const get = (index) =>
      sections[index].status === "fulfilled"
        ? sections[index].value
        : [];

    res.json({
      trending: get(0),
      popular: get(1),
      chill: get(2),
      hiphop: get(3),
      albums: unique(
        get(4).map(normalizeAlbum),
        (item) => item.id
      ),
      artists: unique(
        get(5).map(normalizeArtist),
        (item) => item.id || item.name
      )
    });

  } catch (error) {
    console.error("Discover error:", error.message);

    res.status(503).json({
      error: "Music discovery is temporarily unavailable.",
      trending: [],
      popular: [],
      chill: [],
      hiphop: [],
      albums: [],
      artists: []
    });
  }
});

// Suggestions

app.get("/api/suggestions", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 120);

  if (!q) {
    return res.json({ suggestions: [] });
  }

  try {
    await initMusic();

    const result = await music.getSearchSuggestions(q);

    res.json({
      suggestions: unique(
        Array.isArray(result) ? result : [],
        (item) => String(item)
      ).slice(0, 8)
    });

  } catch (error) {
    console.error("Suggestions error:", error.message);

    res.json({ suggestions: [] });
  }
});

// Search

app.get("/api/search", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 120);

  if (!q) {
    return res.json({
      songs: [],
      albums: [],
      artists: [],
      playlists: []
    });
  }

  const limit = Math.min(
    Math.max(Number(req.query.limit) || 20, 1),
    40
  );

  try {
    await initMusic();

    const results = await Promise.allSettled([
      music.searchSongs(q, { limit }),
      music.searchAlbums(q, { limit: 12 }),
      music.searchArtists(q, { limit: 12 }),
      music.searchPlaylists(q, { limit: 8 })
    ]);

    const get = (index) =>
      results[index].status === "fulfilled"
        ? results[index].value || []
        : [];

    res.json({
      songs: unique(get(0).map(normalizeSong), (x) => x.id),
      albums: unique(get(1).map(normalizeAlbum), (x) => x.id),
      artists: unique(get(2).map(normalizeArtist), (x) => x.id),
      playlists: get(3).map((playlist) => ({
        id: playlist.playlistId || "",
        title: playlist.name || "Untitled playlist",
        artwork: thumbnail(playlist),
        author: playlist.author || ""
      }))
    });

  } catch (error) {
    console.error("Search error:", error.message);

    res.status(503).json({
      error: "Search is temporarily unavailable.",
      songs: [],
      albums: [],
      artists: [],
      playlists: []
    });
  }
});

// Song metadata

app.get("/api/song/:videoId", async (req, res) => {
  try {
    await initMusic();

    const song = await music.getSong(req.params.videoId);

    res.json(normalizeSong(song));

  } catch (error) {
    console.error("Song error:", error.message);

    res.status(503).json({
      error: "Song metadata is temporarily unavailable."
    });
  }
});

// Album

app.get("/api/album/:id", async (req, res) => {
  try {
    await initMusic();

    const album = await music.getAlbum(req.params.id);

    res.json({
      ...normalizeAlbum(album),
      songs: (album.songs || []).map(normalizeSong)
    });

  } catch (error) {
    console.error("Album error:", error.message);

    res.status(503).json({
      error: "Album metadata is temporarily unavailable."
    });
  }
});

// Artist

app.get("/api/artist/:id", async (req, res) => {
  try {
    await initMusic();

    const [artist, songs, albums] = await Promise.all([
      music.getArtist(req.params.id),
      music.getArtistSongs(req.params.id),
      music.getArtistAlbums(req.params.id)
    ]);

    res.json({
      ...normalizeArtist(artist),
      songs: (songs || []).map(normalizeSong),
      albums: (albums || []).map(normalizeAlbum)
    });

  } catch (error) {
    console.error("Artist error:", error.message);

    res.status(503).json({
      error: "Artist information is temporarily unavailable."
    });
  }
});

// Playlist

app.get("/api/playlist/:id", async (req, res) => {
  try {
    await initMusic();

    const playlist = await music.getPlaylist(req.params.id);
    const songs = await music.getPlaylistVideos(req.params.id);

    res.json({
      id: playlist.playlistId || req.params.id,
      title: playlist.name || "Untitled playlist",
      artwork: thumbnail(playlist),
      songs: (songs || []).map(normalizeSong)
    });

  } catch (error) {
    console.error("Playlist error:", error.message);

    res.status(503).json({
      error: "Playlist is temporarily unavailable."
    });
  }
});

// Lyrics

app.get("/api/lyrics/:videoId", async (req, res) => {
  try {
    await initMusic();

    const lyrics = await music.getLyrics(req.params.videoId);

    res.json({
      lyrics: Array.isArray(lyrics)
        ? lyrics.join("\n")
        : lyrics || ""
    });

  } catch (error) {
    console.error("Lyrics error:", error.message);

    res.json({ lyrics: "" });
  }
});

// Playback placeholder
// Metadata API does not provide a decoded audio stream.

app.get("/api/stream", (_req, res) => {
  res.status(501).json({
    error: "A separately authorized audio source is required for playback."
  });
});

// Frontend

app.get("*", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

app.listen(PORT, () => {
  console.log(`ZYROX MUSIC listening on port ${PORT}`);
});
