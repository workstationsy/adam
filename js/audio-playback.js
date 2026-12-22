/* ==========================================================================
   ADAM — PCM Playback Queue (js/audio-playback.js)
   Queues 24 kHz PCM16 Base64 chunks returned by Gemini Live and reports
   speaking start/stop/clear so the app can update UI and mute the mic.
   clear()/bargeIn() flush the queue when the user interrupts the AI.
   ========================================================================== */

(function (global) {
  "use strict";

  function create(hooks = {}) {
    let context = null;
    let outputGain = null;
    let nextPlaybackTime = 0;
    let sources = [];
    let speaking = false;

    function ensureContext() {
      if (!context) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        // Use the device's native output rate. The 24 kHz PCM buffers are
        // resampled by the AudioBufferSourceNode; forcing a 24 kHz context on
        // mobile can route audio through a quieter/compatibility output path.
        try {
          context = new AudioCtx({ latencyHint: "interactive" });
        } catch (_) {
          context = new AudioCtx();
        }
        outputGain = context.createGain();
        outputGain.gain.value = 1;
        outputGain.connect(context.destination);
        nextPlaybackTime = context.currentTime;
      }
      if (context.state !== "running") {
        context.resume().catch(() => {});
      }
      return context;
    }

    function enqueue(base64Pcm) {
      if (!global.adamAudioUtils || !global.adamAudioUtils.base64Pcm16ToFloat32) return;
      const ctx = ensureContext();
      const float32 = global.adamAudioUtils.base64Pcm16ToFloat32(base64Pcm);
      if (!float32.length) return;

      const buffer = ctx.createBuffer(1, float32.length, 24000);
      buffer.getChannelData(0).set(float32);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(outputGain || ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.015, nextPlaybackTime);
      source.start(startAt);
      nextPlaybackTime = startAt + buffer.duration;

      if (!speaking) {
        speaking = true;
        if (typeof hooks.onStartSpeaking === "function") hooks.onStartSpeaking();
      }
      sources.push(source);

      source.onended = () => {
        sources = sources.filter((s) => s !== source);
        if (sources.length === 0) {
          speaking = false;
          if (typeof hooks.onStopSpeaking === "function") hooks.onStopSpeaking();
        }
      };
    }

    function clear() {
      sources.forEach((source) => {
        source.onended = null;
        try {
          source.stop();
        } catch (_) {
          // source may already have ended
        }
      });
      sources = [];
      speaking = false;
      if (typeof hooks.onClear === "function") hooks.onClear();
      if (context) nextPlaybackTime = context.currentTime;
    }

    // Barge-in: the user started talking over the AI. Drop every queued
    // 24 kHz chunk and cancel the chunk already playing, then report it via
    // onClear so the UI leaves the speaking state immediately.
    function bargeIn() {
      const hadAudio = speaking || sources.length > 0;
      if (hadAudio) clear();
      return hadAudio;
    }

    return {
      ensureContext,
      enqueue,
      clear,
      bargeIn,
      isSpeaking: () => speaking,
      getContext: () => context,
    };
  }

  global.ADAMAudioPlayback = { create };
})(window);
