/* ==========================================================================
   ADAM — Fresh Boot (fresh-boot.js)
   Resets every run so no stale service worker, Cache Storage, or app state
   can survive between opens. Only the Google API key is kept so the phone
   does not need it re-entered on every refresh. Remove this module when
   isolated persistent memory is added later.
   ========================================================================== */

(function () {
  "use strict";

  const KEEP_KEYS = ["adam_gemini_api_key"];

  try {
    const kept = {};
    KEEP_KEYS.forEach((key) => {
      const value = localStorage.getItem(key);
      if (value !== null) kept[key] = value;
    });
    localStorage.clear();
    Object.keys(kept).forEach((key) => localStorage.setItem(key, kept[key]));
    sessionStorage.clear();
  } catch (_) {
    // Storage may be unavailable in private mode; ignore.
  }

  try {
    if (window.caches && typeof caches.keys === "function") {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => {});
    }
  } catch (_) {}

  try {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => regs.forEach((reg) => reg.unregister()))
        .catch(() => {});
    }
  } catch (_) {}

  try {
    if (window.indexedDB && typeof indexedDB.databases === "function") {
      indexedDB
        .databases()
        .then((dbs) =>
          dbs.forEach((db) => {
            if (db && db.name) indexedDB.deleteDatabase(db.name);
          })
        )
        .catch(() => {});
    }
  } catch (_) {}

  window.ADAM_FRESH_BOOT_AT = Date.now();
})();
