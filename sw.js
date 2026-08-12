/* Caddie service worker — cache-first app shell, network-first data, iOS video range support.
   RULE: bump VERSION on ANY change to site content or files under assets/ — it is the only
   cache invalidator. Videos & stills to precache are derived from data.json (swings[]). */
const VERSION = 'caddie-v2';
const CRITICAL = ['./', './index.html', './data.json', './manifest.json'];
const STATIC = [
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/fonts/fraunces.woff2',
  './assets/fonts/fraunces-italic.woff2',
];

async function bestEffortCache(cache, urls) {
  await Promise.all(urls.map(async (url) => {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (res.ok && res.status === 200) await cache.put(url, res);
    } catch (e) { console.error('[sw] precache miss:', url, e); }
  }));
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(CRITICAL); // must succeed or install retries next visit
    await bestEffortCache(cache, STATIC);
    // media + stills are listed in data.json → new content only needs data.json + VERSION bump
    try {
      const data = await (await fetch('./data.json', { cache: 'no-cache' })).json();
      const media = (data.swings || []).flatMap(s =>
        ['./' + s.video, './' + s.poster, ...(s.stills || []).map(st => './' + st.src)]).filter(Boolean);
      await bestEffortCache(cache, [...new Set(media)]);
    } catch (e) { console.error('[sw] media precache skipped:', e); }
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
  const m = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
  if (!m || (!m[1] && !m[2])) return cached;
  const buf = await cached.arrayBuffer();
  const size = buf.byteLength;
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])); // suffix range support
  let end = (m[1] && m[2]) ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (Number.isNaN(start) || Number.isNaN(end) || start >= size || start > end) {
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
    // network-first with a short leash: fresh when the network is real,
    // cached near-instantly when it isn't (weak course signal, offline, Pages hiccup)
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const key = req.mode === 'navigate' ? './index.html' : req;
      const cachedP = cache.match(key, { ignoreSearch: true, ignoreVary: true });
      try {
        const fresh = await Promise.race([
          fetch(req),
          new Promise((_, rej) => setTimeout(() => rej(new Error('sw-timeout')), 3500)),
        ]);
        if (fresh && fresh.ok) { cache.put(key, fresh.clone()); return fresh; }
        return (await cachedP) || fresh;
      } catch (_) {
        return (await cachedP) || Response.error();
      }
    })());
    return;
  }

  // cache-first for everything else (media, icons, frames)
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
    if (cached) return isVideo ? rangedResponse(req, cached.clone()) : cached;
    // miss: serve network; for videos also backfill the cache with a full (Range-free)
    // fetch so playback works offline next time — iOS Range requests return 206,
    // which is uncacheable, so a separate 200 fetch is the only way in.
    if (isVideo) {
      e.waitUntil((async () => {
        try {
          const full = await fetch(url.pathname);
          if (full.ok && full.status === 200) await cache.put(url.pathname, full);
        } catch (_) {}
      })());
      return fetch(req);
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
