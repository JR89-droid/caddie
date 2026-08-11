/* Caddie service worker — cache-first app shell, network-first data, iOS video range support */
const VERSION = 'caddie-v1';
const SHELL = [
  './',
  './index.html',
  './data.json',
  './manifest.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
];
// Media listed separately so install doesn't fail hard if one file hiccups
const MEDIA = [
  './assets/video/v1.mp4',
  './assets/video/v2.mp4',
  './assets/video/v3.mp4',
  './assets/video/v4.mp4',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL);
    // best-effort media precache (full videos, so offline playback works)
    await Promise.all(MEDIA.map(async (url) => {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (res.ok) await cache.put(url, res);
      } catch (_) { /* stays network-only until next visit */ }
    }));
    // frames manifest-driven: cache whatever data.json says exists
    try {
      const res = await fetch('./data.json', { cache: 'no-cache' });
      const data = await res.json();
      const frames = (data.swings || []).flatMap(s => (s.stills || []).map(st => './' + st.src));
      await Promise.all(frames.map(async (url) => {
        try { const r = await fetch(url, { cache: 'no-cache' }); if (r.ok) await cache.put(url, r); } catch (_) {}
      }));
    } catch (_) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Serve byte-range requests from a fully cached response (required for <video> on iOS Safari)
async function rangedResponse(request, cached) {
  const rangeHeader = request.headers.get('range');
  if (!rangeHeader) return cached;
  const buf = await cached.arrayBuffer();
  const size = buf.byteLength;
  const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
  if (!m) return cached;
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': cached.headers.get('Content-Type') || 'video/mp4',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  const isData = url.pathname.endsWith('/data.json') || req.mode === 'navigate' || url.pathname.endsWith('/index.html');
  const isVideo = url.pathname.endsWith('.mp4');

  if (isData) {
    // network-first: fresh when online, cached when offline
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      try {
        const fresh = await fetch(req);
        if (fresh.ok) cache.put(req.mode === 'navigate' ? './index.html' : req, fresh.clone());
        return fresh;
      } catch (_) {
        const cached = await cache.match(req.mode === 'navigate' ? './index.html' : req, { ignoreSearch: true });
        return cached || Response.error();
      }
    })());
    return;
  }

  // cache-first for everything else (media, icons, frames)
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    // range requests never match directly — look up the full URL
    const cached = await cache.match(url.pathname.startsWith('/') ? req.url.split('#')[0] : req, { ignoreSearch: true, ignoreVary: true })
      || await cache.match(req, { ignoreSearch: true, ignoreVary: true });
    if (cached) {
      return isVideo ? rangedResponse(req, cached.clone()) : cached;
    }
    try {
      const res = await fetch(req);
      if (res.ok && res.status === 200) cache.put(req, res.clone());
      return res;
    } catch (err) {
      return Response.error();
    }
  })());
});
