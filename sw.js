/* ХочуСпать — offline service worker (app shell cache, stale-while-revalidate).
   Новый воркер ждёт, пока страница не попросит его активировать (сообщение SKIP_WAITING),
   чтобы обновление происходило по кнопке «Обновить», а не посреди заполнения формы. */
const CACHE = 'hochuspat-v3';
const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/stats.js',
  './js/store.js',
  './js/ics.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/splash-1290x2796.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(event));
  } else {
    event.respondWith(handleAsset(event, request));
  }
});

/* Navigation requests: stale-while-revalidate with fallback to the cached app shell. */
async function handleNavigate(event) {
  const { request } = event;

  const network = fetch(request).then(async (res) => {
    if (res && res.ok) {
      try {
        const cache = await caches.open(CACHE);
        await cache.put('./index.html', res.clone());
      } catch {
        /* cache write failures must not break navigation */
      }
    }
    return res;
  });

  // Keep the worker alive while the background refresh finishes.
  event.waitUntil(network.then(() => {}, () => {}));

  try {
    const cached = await caches.match('./index.html');
    if (cached) return cached;
  } catch {
    /* fall through to network */
  }

  try {
    const res = await network;
    if (res) return res;
  } catch {
    /* offline and nothing cached yet */
  }

  try {
    const fallback = await caches.match('./index.html');
    if (fallback) return fallback;
  } catch {
    /* ignore */
  }

  throw new TypeError('Offline and index.html is not cached');
}

/* Other same-origin GETs: cache first, refresh in background; fetch and cache on miss. */
async function handleAsset(event, request) {
  let cached = null;
  try {
    cached = await caches.match(request, { ignoreSearch: true });
  } catch {
    cached = null;
  }

  if (cached) {
    event.waitUntil(
      fetch(request)
        .then(async (res) => {
          if (res && res.ok) {
            try {
              const cache = await caches.open(CACHE);
              await cache.put(request, res.clone());
            } catch {
              /* ignore cache write failures */
            }
          }
        })
        .catch(() => {})
    );
    return cached;
  }

  const res = await fetch(request);
  if (res && res.ok) {
    try {
      const cache = await caches.open(CACHE);
      await cache.put(request, res.clone());
    } catch {
      /* ignore cache write failures */
    }
  }
  return res;
}
