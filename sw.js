/* ==========================================================================
   ADAM — Service Worker (Network-First PWA Cache)
   Always fetches the latest UI/JS from GitHub Pages on refresh, falling back
   to cached assets only when offline. Live WebSocket traffic is untouched.
   ========================================================================== */

const CACHE_NAME = "adam-pwa-v24";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.json",
  "./assets/icon.svg",
  "./app.js",
  "./js/fresh-boot.js",
  "./js/brain.js",
  "./js/gemini-live.js",
  "./js/audio-unlock.js",
  "./js/session-guard.js",
  "./js/translator-config.js",
  "./js/translator-orbs.js",
  "./js/audio-playback.js",
  "./js/radial-waves.js",
  "./js/ui-shell.js",
  "./js/settings.js",
  "./js/usage-tracker.js",
  "./js/history-log.js",
  "./js/vad-controller.js",
  "./js/session-orchestrator.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first so mobile refreshes immediately receive GitHub Pages updates
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
