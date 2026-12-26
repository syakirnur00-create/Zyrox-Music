import YTMusic from 'ytmusic-api';
let ready;
export default async function handler(req, res) {
  const q = String(req.query.q || '').slice(0, 100);
  if (!q) return res.status(200).json([]);
  try {
    ready ??= (async () => { const y = new YTMusic(); await y.initialize(); return y; })();
    const songs = await (await ready).searchSongs(q);
    res.status(200).json(songs.slice(0, 20).map(s => ({
      id: s.videoId, title: s.name, artist: s.artist?.name || '',
      img: s.thumbnails?.at(-1)?.url || ''
    })));
  } catch (e) {
    ready = undefined;
    res.status(500).json({ error: 'Carian gagal' });
  }
}
