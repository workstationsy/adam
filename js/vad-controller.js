/* ==========================================================================
   ADAM — Microphone & VAD Controller (js/vad-controller.js)
   Owns the mic capture pipeline (MediaStream, AudioContext, ScriptProcessor,
   Analyser) and voice-activity detection / press-buffer audio capture.
   Detects user barge-in while AI audio is playing and forwards it via
   deps.onBargeIn(). Session state and Live transport stay in
   session-orchestrator.js.
   ========================================================================== */

(function (global) {
  "use strict";

  function create(deps) {
    const cfg = deps.cfg || global.ADAMTranslatorConfig;
    const audioUnlock = deps.audioUnlock;

    // Mic pipeline
    let audioContext = null;
    let micStream = null;
    let sourceNode = null;
    let muteGain = null;
    let analyserNode = null;
    let scriptNode = null;
    let freqData = null;

    // VAD state
    let isUserSpeaking = false;
    let lastSpeechAt = 0;
    let speechEndedAt = 0;
    let waitingFirstResponse = false;
    let micResumeAt = 0;
    let bargeInHits = 0;

    // Local audio buffer captured during press-candidate / hold.
    let pressChunks = [];

    function hasPipeline() {
      return !!(
        micStream &&
        audioContext &&
        audioContext.state !== "closed" &&
        scriptNode
      );
    }

    // Barge-in gate sits above normal speech threshold so speaker echo that
    // survives echo cancellation cannot self-interrupt the AI.
    function bargeInThreshold() {
      const base = Number(cfg.SPEECH_RMS_THRESHOLD) || 0.018;
      return Number(cfg.BARGE_IN_RMS_THRESHOLD) || base * 1.5;
    }

    function teardown() {
      bargeInHits = 0;
      if (scriptNode) {
        scriptNode.onaudioprocess = null;
        try {
          scriptNode.disconnect();
        } catch (_) {}
        scriptNode = null;
      }
      if (sourceNode) {
        try {
          sourceNode.disconnect();
        } catch (_) {}
        sourceNode = null;
      }
      if (muteGain) {
        try {
          muteGain.disconnect();
        } catch (_) {}
        muteGain = null;
      }
      if (micStream) {
        micStream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch (_) {}
        });
        micStream = null;
      }
      if (audioContext) {
        try {
          audioContext.close().catch(() => {});
        } catch (_) {}
        audioContext = null;
      }
      analyserNode = null;
      freqData = null;
    }

    function handleAudioProcess(event) {
      if (!deps.isListening()) return;
      const input = event.inputBuffer.getChannelData(0);

      // Press candidate or confirmed hold: buffer locally and never stream to
      // the live session. Tap releases discard this buffer; hold releases
      // replay it.
      if (deps.isPressBuffering()) {
        if (audioContext && global.adamAudioUtils) {
          let pressSum = 0;
          for (let i = 0; i < input.length; i++) pressSum += input[i] * input[i];
          pressChunks.push({
            b64: global.adamAudioUtils.float32ToPcm16Base64(
              input,
              audioContext.sampleRate
            ),
            rms: Math.sqrt(pressSum / input.length),
          });
        }
        return;
      }

      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.sqrt(sum / input.length);
      const now = Date.now();

      // Barge-in: AI audio is playing and the user talks over it. Flush the
      // playback queue immediately (no server round-trip) and signal the Live
      // session to stop generating. Two consecutive voiced frames are required
      // so clicks/pops cannot cut the AI off.
      if (deps.isAiSpeaking()) {
        if (rms > bargeInThreshold()) {
          bargeInHits += 1;
          if (bargeInHits >= 2) {
            bargeInHits = 0;
            deps.onBargeIn();
          }
        } else {
          bargeInHits = 0;
        }
      } else {
        bargeInHits = 0;
      }

      if (
        deps.isAssistantTurnActive() ||
        deps.isAiSpeaking() ||
        deps.isHoldAwaitingReply() ||
        now < micResumeAt
      ) {
        return;
      }

      if (rms > cfg.SPEECH_RMS_THRESHOLD) {
        if (!isUserSpeaking) {
          isUserSpeaking = true;
          deps.onSpeechStart();
        }
        lastSpeechAt = now;
      } else if (isUserSpeaking && now - lastSpeechAt > deps.getPauseMs()) {
        isUserSpeaking = false;
        speechEndedAt = now;
        waitingFirstResponse = true;
        deps.onSpeechEnd();
      }

      const liveClient = deps.getLiveClient();
      if (liveClient && liveClient.isReady && global.adamAudioUtils) {
        const base64Pcm = global.adamAudioUtils.float32ToPcm16Base64(
          input,
          audioContext.sampleRate
        );
        liveClient.sendAudioChunk(base64Pcm);
      }
    }

    function createMicPipeline(stream) {
      micStream = stream;
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      audioContext = new AudioCtx({ latencyHint: "interactive" });
      audioUnlock.resumeAudioContexts();

      sourceNode = audioContext.createMediaStreamSource(micStream);

      analyserNode = audioContext.createAnalyser();
      analyserNode.fftSize = 256;
      analyserNode.smoothingTimeConstant = 0.72;
      freqData = new Uint8Array(analyserNode.frequencyBinCount);
      sourceNode.connect(analyserNode);

      scriptNode = audioContext.createScriptProcessor(1024, 1, 1);
      muteGain = audioContext.createGain();
      muteGain.gain.value = 0;
      scriptNode.onaudioprocess = handleAudioProcess;
      sourceNode.connect(scriptNode);
      scriptNode.connect(muteGain);
      muteGain.connect(audioContext.destination);
    }

    async function ensurePipeline({ isCancelled } = {}) {
      if (hasPipeline()) return true;
      teardown();

      const stream = await global.navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (typeof isCancelled === "function" && isCancelled()) {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch (_) {}
        });
        return false;
      }

      createMicPipeline(stream);
      return true;
    }

    function clearPressBuffer() {
      pressChunks = [];
    }

    function getPressChunks() {
      return pressChunks;
    }

    function delayMicResume(ms) {
      micResumeAt = Date.now() + ms;
    }

    function consumeResponseLatency() {
      if (!(waitingFirstResponse && speechEndedAt)) return null;
      const latencyMs = Date.now() - speechEndedAt;
      waitingFirstResponse = false;
      return latencyMs;
    }

    function noteAssistantResponse() {
      isUserSpeaking = false;
    }

    function resetForHold() {
      isUserSpeaking = false;
      waitingFirstResponse = false;
      bargeInHits = 0;
    }

    function resetForStop() {
      isUserSpeaking = false;
      waitingFirstResponse = false;
      micResumeAt = 0;
      bargeInHits = 0;
    }

    function endTurn() {
      isUserSpeaking = false;
      micResumeAt = Date.now() + 200;
      bargeInHits = 0;
    }

    function interruptTurn() {
      // Keep streaming if the user is already mid-utterance (barge-in), so
      // the start of the interrupting phrase is not clipped.
      if (!isUserSpeaking) micResumeAt = Date.now() + 200;
      bargeInHits = 0;
    }

    return {
      hasPipeline,
      teardown,
      ensurePipeline,
      clearPressBuffer,
      getPressChunks,
      delayMicResume,
      consumeResponseLatency,
      noteAssistantResponse,
      resetForHold,
      resetForStop,
      endTurn,
      interruptTurn,
      getContext: () => audioContext,
      getAnalyser: () => analyserNode,
      getFreqData: () => freqData,
    };
  }

  global.ADAMVadController = { create };
})(window);
