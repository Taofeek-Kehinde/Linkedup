const CACHE_NAME = "candyswap-cache-v6";

const FILES_TO_CACHE = [
  "/",
  "/manifest.json",
  "/logo.png",
  "/app-icon-192.png",
  "/app-icon-512.png",
  "/smiles/one.jpg",
  "/smiles/two.jpg",
  "/smiles/three.jpg",
  "/smiles/four.jpg",
  "/smiles/five.jpg",
  "/smiles/six.jpg",
  "/smiles/seven.jpg",
  "/smiles/eight.jpg",
  "/smiles/nine.jpg",
  "/smiles/ten.jpg"
];

// 1. Install files into the cache
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        return cache.addAll(FILES_TO_CACHE);
      })
  );
});

// 2. Clear out older version caches when a new version activates
self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((cacheNames) => {
        return Promise.all(
          cacheNames.map((cache) => {
            if (cache !== CACHE_NAME) {
              console.log("Clearing old cache:", cache);
              return caches.delete(cache);
            }
          })
        );
      }),
      self.clients.claim()
    ])
  );
});

// 3. Network-First Strategy: Check the internet first, fall back to cache if offline
self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    requestUrl.origin !== self.location.origin ||
    requestUrl.pathname.startsWith("/api/")
  ) {
    return;
  }

  const isSmilesAsset = requestUrl.pathname.startsWith("/smiles/");
  if (!isSmilesAsset && !FILES_TO_CACHE.includes(requestUrl.pathname)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const networkResponse = await fetch(event.request);
        if (networkResponse.ok) {
          await cache.put(event.request, networkResponse.clone());
        }
        return networkResponse;
      } catch {
        const cachedResponse = await cache.match(event.request);
        return cachedResponse ?? new Response("Offline and no cached copy is available.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })
  );
});

// 4. Force activation when user approves the update popup
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
