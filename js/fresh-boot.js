/* ==========================================================================
   ADAM — Boot Marker (fresh-boot.js)
   Non-destructive boot: Cache Storage and the service worker are persistent
   and network-first, so they must not be wiped on every open. Use Settings →
   "Force Reset App" (js/settings.js) when a manual reset is needed.
   ========================================================================== */

(function (global) {
  "use strict";

  global.ADAM_FRESH_BOOT_AT = Date.now();
})(window);
