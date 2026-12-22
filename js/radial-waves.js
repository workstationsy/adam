/* ==========================================================================
   ADAM — Radial Wave Visualizer (js/radial-waves.js)
   Draws music-player style circular waves around both orbs on canvas.
   Only the active circle reacts to mic/playback; the idle one stays calm.
   ========================================================================== */

(function (global) {
  "use strict";

  const BAR_COUNT = 72;
  const PALETTES = {
    blue: {
      speakA: [125, 211, 252],
      speakB: [52, 211, 153],
      liveA: [52, 211, 153],
      liveB: [56, 189, 248],
      idle: [56, 189, 248],
    },
    red: {
      speakA: [254, 202, 202],
      speakB: [248, 113, 113],
      liveA: [252, 165, 165],
      liveB: [239, 68, 68],
      idle: [248, 113, 113],
    },
  };

  function rgba(rgb, alpha) {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
  }

  function buildOrb(canvasId, dir, palette) {
    const canvas = document.getElementById(canvasId);
    return {
      canvas,
      ctx: canvas ? canvas.getContext("2d") : null,
      dir,
      palette,
      bars: new Float32Array(BAR_COUNT),
      phase: 0,
    };
  }

  function create(options = {}) {
    const orbs = [
      buildOrb("radialWaveCanvas", "toRu", PALETTES.blue),
      buildOrb("radialWaveCanvasRed", "toEn", PALETTES.red),
    ];

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      orbs.forEach((orb) => {
        if (!orb.canvas || !orb.ctx) return;
        const rect = orb.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        orb.canvas.width = Math.round(rect.width * dpr);
        orb.canvas.height = Math.round(rect.height * dpr);
        orb.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      });
    }

    function drawOrbWaves(orb, isActive) {
      if (!orb.canvas || !orb.ctx) return;
      const width = orb.canvas.getBoundingClientRect().width;
      const height = orb.canvas.getBoundingClientRect().height;
      if (!width || !height) return; // hidden canvas

      const ctx = orb.ctx;
      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const baseRadius = Math.min(width, height) * 0.235;
      const maxBarLen = Math.min(width, height) * 0.215;

      const analyser = options.getAnalyser ? options.getAnalyser() : null;
      const freqData = options.getFreqData ? options.getFreqData() : null;
      const listening = options.isListening ? options.isListening() : false;
      const aiSpeaking = options.isSpeaking ? options.isSpeaking() : false;

      let hasLiveMic = false;
      if (isActive && analyser && freqData && listening && !aiSpeaking) {
        analyser.getByteFrequencyData(freqData);
        hasLiveMic = true;
      }
      const speaking = isActive && aiSpeaking;

      orb.phase += speaking ? 0.14 : hasLiveMic ? 0.055 : 0.022;

      for (let i = 0; i < BAR_COUNT; i++) {
        const angle = (i / BAR_COUNT) * Math.PI * 2 - Math.PI / 2;

        let target = 0.08 + 0.05 * Math.sin(orb.phase + i * 0.45);
        if (speaking) {
          const harmonic =
            Math.abs(Math.sin(orb.phase * 1.4 + i * 0.28)) * 0.55 +
            Math.abs(Math.cos(orb.phase * 0.9 - i * 0.42)) * 0.35;
          target = 0.18 + harmonic * 0.72;
        } else if (hasLiveMic) {
          const half = BAR_COUNT / 2;
          const mirrorIdx = i < half ? i : BAR_COUNT - 1 - i;
          const bin = Math.min(
            freqData.length - 1,
            Math.floor((mirrorIdx / half) * (freqData.length * 0.65))
          );
          const norm = freqData[bin] / 255;
          target = 0.09 + Math.pow(norm, 1.15) * 0.92;
        }

        orb.bars[i] += (target - orb.bars[i]) * (speaking || hasLiveMic ? 0.28 : 0.1);
        const barLen = 6 + orb.bars[i] * maxBarLen;

        const innerX = cx + Math.cos(angle) * baseRadius;
        const innerY = cy + Math.sin(angle) * baseRadius;
        const outerX = cx + Math.cos(angle) * (baseRadius + barLen);
        const outerY = cy + Math.sin(angle) * (baseRadius + barLen);

        ctx.beginPath();
        ctx.moveTo(innerX, innerY);
        ctx.lineTo(outerX, outerY);
        ctx.lineWidth = Math.max(2, width * 0.0068);
        ctx.lineCap = "round";

        const alpha = 0.38 + orb.bars[i] * 0.62;
        if (speaking) {
          ctx.strokeStyle = i % 2 === 0 ? rgba(orb.palette.speakA, alpha) : rgba(orb.palette.speakB, alpha);
        } else if (hasLiveMic) {
          ctx.strokeStyle = i % 3 === 0 ? rgba(orb.palette.liveA, alpha) : rgba(orb.palette.liveB, alpha);
        } else {
          ctx.strokeStyle = rgba(orb.palette.idle, alpha * 0.7);
        }
        ctx.stroke();
      }
    }

    function render() {
      const activeDir = options.getActiveDir ? options.getActiveDir() : "toRu";
      orbs.forEach((orb) => drawOrbWaves(orb, orb.dir === activeDir));
      requestAnimationFrame(render);
    }

    // Barge-in: playback was flushed mid-sentence. Snap phase/bars back to the
    // calm listening baseline so bars never linger in the AI-speaking shape.
    function bargeIn() {
      orbs.forEach((orb) => {
        orb.phase = 0;
        orb.bars.fill(0.08);
      });
    }

    function start() {
      resize();
      render();
    }

    return { resize, start, bargeIn };
  }

  global.ADAMRadialWaves = { create };
})(window);
