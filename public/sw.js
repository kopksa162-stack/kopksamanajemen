/**
 * SERVICE WORKER - PWA PRESENSI KOPERASI KARYA SEDANA ARTHA (FIREBASE)
 */

const CACHE_NAME = "ksa-presensi-v2.0.0";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keyList) =>
        Promise.all(
          keyList.map((key) => {
            if (key !== CACHE_NAME) {
              return caches.delete(key);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);

  // Bypass cache untuk seluruh API Firebase, Google Auth, dan peta tile
  if (
    requestUrl.hostname.includes("googleapis.com") ||
    requestUrl.hostname.includes("firebaseapp.com") ||
    requestUrl.hostname.includes("firebaseio.com") ||
    requestUrl.hostname.includes("accounts.google.com") ||
    requestUrl.hostname.includes("googleusercontent.com") ||
    requestUrl.hostname.includes("gstatic.com") ||
    requestUrl.hostname.includes("openstreetmap.org") ||
    event.request.method !== "GET"
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request).then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }
          if (
            event.request.headers.get("accept") &&
            event.request.headers.get("accept").includes("text/html")
          ) {
            return caches.match("./index.html");
          }
        });
      })
  );
});
