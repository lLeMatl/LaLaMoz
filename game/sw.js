// Offline-first service worker for LaLaMoz Crusader PWA (version-stamped cache)
const CACHE = 'lalamoz-crusader-v14';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) =>
      Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first so fresh deployments load immediately, fallback to cached app shell
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.status === 200) {
            const cp = res.clone();
            caches.open(CACHE).then((c) => c.put('./index.html', cp)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((m) => m || caches.match('./')))
    );
    return;
  }

  // Range requests (video/audio seeking, resumable downloads): the Cache API would
  // store only a 206 fragment, so they always go to the network.
  if (req.headers.get('range') || url.pathname.endsWith('.mp4') || url.pathname.endsWith('.webm')) {
    return;
  }

  // Everything else same-origin is cache-first, and the cached copy is refreshed in
  // the background (stale-while-revalidate): a returning player starts instantly and
  // still gets a fresh file on the next visit. Previously anything outside
  // /crusader/ and /assets/ was network-first, which made every revisit pay a full
  // round trip for the manifest, icons and textures.
  e.respondWith(
    caches.match(req).then((hit) => {
      const network = fetch(req)
        .then((res) => {
          if (res.status === 200 && res.type === 'basic') {
            const cp = res.clone();
            caches.open(CACHE).then((c) => c.put(req, cp)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || network;
    })
  );

  // Other same-origin static files: network-first with cache fallback
  e.respondWith(
    fetch(req).then((res) => {
      if (res.status === 200 && res.type === 'basic') {
        const cp = res.clone();
        caches.open(CACHE).then((c) => c.put(req, cp)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req))
  );
});

/* Keep every navigation from re-downloading the 940 KB engine on flaky links:
   after the first successful load the shell is served from cache instantly and
   refreshed in the background, so "offline-ish" visits start immediately. */
self.addEventListener('message', (e) => {
  if (e.data === 'aop-precache') {
    e.waitUntil(
      caches.open(CACHE).then((c) =>
        c.addAll(['./assets/index-DoVaXmI7.js', './assets/three-5UVHem51.js', './assets/CrusaderGame-BebnkMKy.js', './assets/index-V1C8sAeE.css']).catch(() => {})
      )
    );
  }
});
