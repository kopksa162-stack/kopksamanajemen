/**
 * ============================================================================
 * SERVICE WORKER - PWA PRESENSI & KEPEGAWAIAN KOPERASI KARYA SEDANA ARTHA
 * ============================================================================
 */

const CACHE_NAME = "ksa-presensi-v2.0.0";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json"
];

const BYPASS_HOST_FRAGMENTS = [
  "googleapis.com",
  "firebaseio.com",
  "firebaseapp.com",
  "accounts.google.com",
  "gstatic.com",
  "script.google.com",
  "googleusercontent.com",
  "drive.google.com"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL);
    }).then(() => {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keyList) => {
      return Promise.all(
        keyList.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return Promise.resolve();
        })
      );
    }).then(() => {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);

  if (
    event.request.method !== "GET" ||
    BYPASS_HOST_FRAGMENTS.some((frag) => requestUrl.hostname.includes(frag))
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && requestUrl.origin === self.location.origin) {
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
          const acceptHeader = event.request.headers.get("accept") || "";
          if (acceptHeader.includes("text/html")) {
            return caches.match("./index.html");
          }
          return undefined;
        });
      })
  );
});
