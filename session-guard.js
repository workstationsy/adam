/* ==========================================================================
   ADAM — Session Guard (session-guard.js)
   Small pure helpers for API-key validation, Live client availability,
   safe connection, close-message formatting and setup audio state text.
   Keeps connection edge-case logic out of app.js.
   ========================================================================== */

(function (global) {
  "use strict";

  function validateApiKey(value) {
    const key = String(value || "").trim();
    return { ok: key.length > 0, key };
  }

  function isLiveClientAvailable() {
    return typeof global.GeminiLiveClient === "function";
  }

  function safeConnect(client) {
    try {
      client.connect();
      return null;
    } catch (err) {
      return err;
    }
  }

  function buildCloseDetail(info, sessionError) {
    if (sessionError) return sessionError;
    if (info.reason) return `Closed (${info.code}): ${info.reason}`;
    return `Closed (${info.code}). Check model or API key.`;
  }

  function getSetupAudioView(audioSuspended, listeningText) {
    return {
      pill: audioSuspended ? "TAP ANYWHERE TO ENABLE AUDIO" : listeningText,
      hud: audioSuspended ? "STANDBY" : "LIVE",
      latency: audioSuspended ? "// --" : "// LIVE",
      toast: audioSuspended
        ? "Tap anywhere once to enable microphone & audio playback."
        : "",
    };
  }

  global.ADAMSessionGuard = {
    validateApiKey,
    isLiveClientAvailable,
    safeConnect,
    buildCloseDetail,
    getSetupAudioView,
  };
})(window);
