// LiveVote service worker: makes the app installable and lets it open quickly.
// Voting itself always needs the internet (Firebase), so nothing about votes is cached here.
const CACHE = 'livevote-v2'; // bump when cached files (e.g. icons) change

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // Firebase etc. go straight to the network

  if (req.mode === 'navigate') {
    // Page loads: always try the network first so updates show immediately; fall back to the last copy offline.
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(CACHE);
        cache.put('./', res.clone());
        return res;
      } catch {
        return (await caches.match('./')) || new Response('<h1>You are offline</h1><p>LiveVote needs an internet connection.</p>',
          { headers: { 'Content-Type': 'text/html' } });
      }
    })());
    return;
  }

  if (url.pathname.includes('/assets/') || url.pathname.includes('/icons/')) {
    // Built files have a unique name per version, so a cached copy is always correct.
    event.respondWith((async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    })());
  }
});
