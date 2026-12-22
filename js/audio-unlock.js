/* ==========================================================================
   ADAM — Audio Unlock Helper (audio-unlock.js)
   Chrome starts AudioContexts suspended when they are created without a user
   gesture (e.g. auto-start on page load). This small module resumes the mic
   capture and playback contexts on the first pointer/touch/key interaction.
   ========================================================================== */

(function (global) {
  "use strict";

  function createAudioUnlock(options = {}) {
    const getContexts = options.getContexts || (() => []);
    const onResumed = options.onResumed || (() => {});
    let lastUnlockAt = 0;

    function hasSuspendedContext() {
      return (getContexts() || []).some(
        (ctx) => ctx && ctx.state !== "running" && ctx.state !== "closed"
      );
    }

    function resumeAudioContexts() {
      let resumed = false;
      (getContexts() || []).forEach((ctx) => {
        if (ctx && ctx.state !== "running" && ctx.state !== "closed") {
          resumed = true;
          ctx
            .resume()
            .then(() => onResumed(ctx))
            .catch(() => {});
        }
      });
      return resumed;
    }

    function handleGesture() {
      if (resumeAudioContexts()) {
        lastUnlockAt = Date.now();
      }
    }

    document.addEventListener("pointerdown", handleGesture, {
      capture: true,
      passive: true,
    });
    document.addEventListener("touchstart", handleGesture, {
      capture: true,
      passive: true,
    });
    document.addEventListener("keydown", handleGesture, { capture: true });

    return {
      hasSuspendedContext,
      resumeAudioContexts,
      isRecentlyUnlocked: (windowMs = 600) => Date.now() - lastUnlockAt < windowMs,
    };
  }

  global.ADAMAudioUnlock = { create: createAudioUnlock };
})(window);
