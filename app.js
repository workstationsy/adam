/* ==========================================================================
   ADAM — Step 4: Live Mic, Gemini Live API, Idiomatic Rules & 24kHz Playback
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEY_API = "adam_gemini_api_key";
  const STORAGE_KEY_MODEL = "adam_gemini_model";
  const STORAGE_KEY_PAUSE = "adam_vad_pause_ms";
  const DEFAULT_MODEL = "models/gemini-2.5-flash-native-audio-preview-12-2025";
  const VALID_MODELS = [
    "models/gemini-2.5-flash-native-audio-preview-12-2025",
    "models/gemini-live-1",
    "models/gemini-live-duplex-1",
  ];

  /*
   * LANGUAGE ALLOWLIST NOTE (Future Expansion):
   * Currently locked strictly to English (EN) <-> Russian (RU) for maximum
   * detection accuracy and zero cross-language hallucinations.
   * Additional languages (e.g., Arabic [AR], German [DE], etc.) can be added
   * in the future by updating IDIOMATIC_SYSTEM_INSTRUCTION, ALLOWED_LETTER_RE,
   * detectLangCode(), and the UI direction chips in index.html.
   */
  const IDIOMATIC_SYSTEM_INSTRUCTION = `
You are ADAM, a real-time voice idiomatic interpreter.

ALLOWED LANGUAGES ONLY (STRICT ALLOWLIST):
- The user ONLY speaks these 2 languages: English (EN) and Russian (RU).
- NEVER assume, transcribe, or interpret the user's speech as Arabic, German, Korean, Chinese, Japanese, French, Spanish, or ANY other language outside {EN, RU}.
- If audio is very short or noisy, always match it to the closest natural phrase in EN or RU only.

STRICT LANGUAGE DIRECTION RULES:
1. If the user speaks English (EN) -> translate and speak OUT LOUD in natural Russian (RU).
2. If the user speaks Russian (RU) -> translate and speak OUT LOUD in natural English (EN).

CRITICAL TRANSLATION RULES:
- NEVER translate literally word-for-word.
- Capture the true intended meaning, tone, emotion, and cultural nuance.
- Use natural equivalent idioms, slang, and everyday expressions in the target language.
  Example: "Break a leg!" -> "Ни пуха, ни пера!"
  Example: "Не вешай нос!" -> "Keep your chin up!"

OUTPUT FORMAT:
- Speak ONLY the final natural translation in the target language.
- Do NOT explain your reasoning, do NOT add quotes, prefixes, notes, or conversational filler.
- Be patient and wait until the speaker finishes their complete thought before translating.
`.trim();

  // Preview samples currently limited to EN <-> RU.
  // Future languages (e.g., AR, DE) can be appended here when re-enabled.
  const SAMPLE_PHRASES = [
    {
      group: "to_ru",
      srcLang: "EN",
      srcLabel: "EN · DETECTED (PREVIEW)",
      srcText: "Break a leg!",
      srcDir: "ltr",
      tgtLang: "RU",
      tgtLabel: "RU · IDIOMATIC",
      tgtText: "Ни пуха, ни пера!",
      tgtDir: "ltr",
    },
    {
      group: "to_en",
      srcLang: "RU",
      srcLabel: "RU · DETECTED (PREVIEW)",
      srcText: "Не вешай нос, всё наладится!",
      srcDir: "ltr",
      tgtLang: "EN",
      tgtLabel: "EN · IDIOMATIC",
      tgtText: "Keep your chin up, everything will work out!",
      tgtDir: "ltr",
    },
  ];

  const AGENT_MESSAGES = {
    translator: "Live Translator is active. Tap the mic to start listening.",
    research: "Research Agent (Knowledge Graph) is planned for a future phase.",
    coding: "Coding Agent (Synthesis) is planned for a future phase.",
    browser: "Browser Agent (Web Automation) is planned for a future phase.",
    automations: "Automations Agent (Workflows) is planned for a future phase.",
  };

  // DOM References
  const hudClock = document.getElementById("hudClock");
  const systemStatusEl = document.querySelector(".telemetry strong.ok");
  const latencyValueEl = document.getElementById("latencyValue");
  const statusTextEl = document.getElementById("statusText");
  const brainOrbWrap = document.getElementById("brainOrbWrap");
  const micToggleBtn = document.getElementById("micToggleBtn");

  const waveformCanvas = document.getElementById("waveformCanvas");
  const waveCtx = waveformCanvas ? waveformCanvas.getContext("2d") : null;

  const dirChips = document.querySelectorAll(".dir-chip");
  const sourceLangLabel = document.getElementById("sourceLangLabel");
  const sourceLangTag = document.getElementById("sourceLangTag");
  const sourceText = document.getElementById("sourceText");
  const targetLangLabel = document.getElementById("targetLangLabel");
  const targetLangTag = document.getElementById("targetLangTag");
  const targetText = document.getElementById("targetText");

  const settingsModal = document.getElementById("settingsModal");
  const openSettingsTop = document.getElementById("openSettingsTop");
  const openSettingsBtn = document.getElementById("openSettingsBtn");
  const closeSettingsBtn = document.getElementById("closeSettingsBtn");
  const saveSettingsBtn = document.getElementById("saveSettingsBtn");
  const apiKeyInput = document.getElementById("apiKeyInput");
  const modelInput = document.getElementById("modelInput");
  const pauseSlider = document.getElementById("pauseSlider");
  const pauseValue = document.getElementById("pauseValue");

  const agentsModal = document.getElementById("agentsModal");
  const openHubBtn = document.getElementById("openHubBtn");
  const closeAgentsBtn = document.getElementById("closeAgentsBtn");

  const agentNodes = document.querySelectorAll("[data-agent]");
  const toastEl = document.getElementById("toast");

  // Runtime State
  let isListening = false;
  let sampleIndex = 0;
  let toastTimer = null;
  let wavePhase = 0;
  let waveAmplitude = 6;

  // Audio & Playback State
  let audioContext = null;
  let playbackContext = null;
  let nextPlaybackTime = 0;
  let activeAudioSources = [];
  let isAiSpeaking = false;

  let micStream = null;
  let analyserNode = null;
  let scriptNode = null;
  let liveClient = null;
  let freqData = null;

  // Local VAD State
  let isUserSpeaking = false;
  let lastSpeechAt = 0;
  let speechEndedAt = 0;
  let waitingFirstResponse = false;
  let currentInputBuffer = "";
  let currentOutputBuffer = "";

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 3600);
  }

  function setStatus(pillText, hudText) {
    if (statusTextEl) statusTextEl.textContent = pillText;
    if (systemStatusEl && hudText) systemStatusEl.textContent = `// ${hudText}`;
  }

  function detectTextDir(text) {
    return /[\u0600-\u06FF]/.test(text) ? "rtl" : "ltr";
  }

  function detectLangCode(text) {
    // Future expansion: add AR / DE detection rules here when re-enabled.
    if (/[\u0400-\u04FF]/.test(text)) return "RU";
    return "EN";
  }

  function stripThinkingNoise(text) {
    return String(text || "")
      .replace(/\*\*[^*]+\*\*/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  // Strictly allow ONLY English (ASCII Latin) and Russian (Cyrillic).
  // Future expansion: extend ALLOWED_LETTER_RE (e.g., Arabic \u0600-\u06FF, German À-ÿ).
  const DISALLOWED_SCRIPTS_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3130-\u318F\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;
  const ALLOWED_LETTER_RE = /[A-Za-z\u0400-\u04FF]/;

  function isAllowedTranscript(text) {
    const clean = String(text || "").trim();
    if (!clean) return false;
    if (DISALLOWED_SCRIPTS_RE.test(clean)) return false;
    return ALLOWED_LETTER_RE.test(clean);
  }

  function updateDirectionChips(isToRu) {
    dirChips.forEach((chip, i) => {
      chip.classList.toggle("active", (i === 0 && isToRu) || (i === 1 && !isToRu));
    });
  }

  // -------------------------------------------------------------------------
  // 24 kHz PCM Streaming Audio Playback Queue
  // -------------------------------------------------------------------------
  function ensurePlaybackContext() {
    if (!playbackContext) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      playbackContext = new AudioCtx({ sampleRate: 24000 });
      nextPlaybackTime = playbackContext.currentTime;
    }
    if (playbackContext.state === "suspended") {
      playbackContext.resume().catch(() => {});
    }
    return playbackContext;
  }

  function enqueuePcmAudio(base64Pcm) {
    if (!window.adamAudioUtils || !window.adamAudioUtils.base64Pcm16ToFloat32) {
      return;
    }
    const ctx = ensurePlaybackContext();
    const float32 = window.adamAudioUtils.base64Pcm16ToFloat32(base64Pcm);
    if (!float32.length) return;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.03, nextPlaybackTime);
    source.start(startAt);
    nextPlaybackTime = startAt + buffer.duration;

    isAiSpeaking = true;
    setStatus("SPEAKING TRANSLATION...", "SPEAKING");
    activeAudioSources.push(source);

    source.onended = () => {
      activeAudioSources = activeAudioSources.filter((s) => s !== source);
      if (activeAudioSources.length === 0) {
        isAiSpeaking = false;
        if (isListening) {
          setStatus("LISTENING • SMART TURN-TAKING", "LIVE");
        }
      }
    };
  }

  function clearAudioQueue() {
    activeAudioSources.forEach((source) => {
      try {
        source.stop();
      } catch (_) {
        // ignore already stopped
      }
    });
    activeAudioSources = [];
    isAiSpeaking = false;
    if (playbackContext) {
      nextPlaybackTime = playbackContext.currentTime;
    }
  }

  // -------------------------------------------------------------------------
  // Live HUD Clock
  // -------------------------------------------------------------------------
  function updateClock() {
    if (!hudClock) return;
    const now = new Date();
    hudClock.textContent = now.toLocaleTimeString("en-GB", { hour12: false });
  }
  updateClock();
  setInterval(updateClock, 1000);

  // -------------------------------------------------------------------------
  // Settings Persistence
  // -------------------------------------------------------------------------
  function getSettings() {
    let model = (localStorage.getItem(STORAGE_KEY_MODEL) || DEFAULT_MODEL).trim();
    if (!model.startsWith("models/") || !VALID_MODELS.includes(model)) {
      model = DEFAULT_MODEL;
      localStorage.setItem(STORAGE_KEY_MODEL, model);
    }
    return {
      apiKey: (localStorage.getItem(STORAGE_KEY_API) || "").trim(),
      model,
      pauseMs: Number(localStorage.getItem(STORAGE_KEY_PAUSE) || 1300),
    };
  }

  function loadSettings() {
    const s = getSettings();
    if (apiKeyInput) apiKeyInput.value = s.apiKey;
    if (modelInput) modelInput.value = s.model;
    if (pauseSlider) pauseSlider.value = String(s.pauseMs);
    if (pauseValue) pauseValue.textContent = String(s.pauseMs);
  }

  function openSettings() {
    loadSettings();
    if (settingsModal) settingsModal.hidden = false;
  }

  function closeSettings() {
    if (settingsModal) settingsModal.hidden = true;
  }

  function saveSettings() {
    if (apiKeyInput) {
      localStorage.setItem(STORAGE_KEY_API, apiKeyInput.value.trim());
    }
    if (modelInput) {
      localStorage.setItem(
        STORAGE_KEY_MODEL,
        modelInput.value.trim() || DEFAULT_MODEL
      );
    }
    if (pauseSlider) {
      localStorage.setItem(STORAGE_KEY_PAUSE, pauseSlider.value);
    }
    closeSettings();
    showToast("Settings saved locally.");
  }

  if (openSettingsTop) openSettingsTop.addEventListener("click", openSettings);
  if (openSettingsBtn) openSettingsBtn.addEventListener("click", openSettings);
  if (closeSettingsBtn) closeSettingsBtn.addEventListener("click", closeSettings);
  if (saveSettingsBtn) saveSettingsBtn.addEventListener("click", saveSettings);
  if (pauseSlider && pauseValue) {
    pauseSlider.addEventListener("input", () => {
      pauseValue.textContent = pauseSlider.value;
    });
  }
  if (settingsModal) {
    settingsModal.addEventListener("click", (e) => {
      if (e.target === settingsModal) closeSettings();
    });
  }

  // -------------------------------------------------------------------------
  // Mobile Agents Drawer
  // -------------------------------------------------------------------------
  function openAgents() {
    if (agentsModal) agentsModal.hidden = false;
  }
  function closeAgents() {
    if (agentsModal) agentsModal.hidden = true;
  }

  if (openHubBtn) openHubBtn.addEventListener("click", openAgents);
  if (closeAgentsBtn) closeAgentsBtn.addEventListener("click", closeAgents);
  if (agentsModal) {
    agentsModal.addEventListener("click", (e) => {
      if (e.target === agentsModal) closeAgents();
    });
  }

  agentNodes.forEach((node) => {
    node.addEventListener("click", () => {
      const id = node.dataset.agent;
      showToast(AGENT_MESSAGES[id] || "Agent module coming soon.");
      if (id === "translator") closeAgents();
    });
  });

  // -------------------------------------------------------------------------
  // Sample Idiomatic Phrase Cycling (Preview)
  // -------------------------------------------------------------------------
  function renderSample(sample) {
    if (!sample) return;
    if (sourceLangLabel) sourceLangLabel.textContent = sample.srcLabel;
    if (sourceLangTag) sourceLangTag.textContent = sample.srcLang;
    if (sourceText) {
      sourceText.textContent = sample.srcText;
      sourceText.setAttribute("dir", sample.srcDir);
    }
    if (targetLangLabel) targetLangLabel.textContent = sample.tgtLabel;
    if (targetLangTag) targetLangTag.textContent = sample.tgtLang;
    if (targetText) {
      targetText.textContent = sample.tgtText;
      targetText.setAttribute("dir", sample.tgtDir);
    }
    updateDirectionChips(sample.group === "to_ru");
  }

  dirChips.forEach((chip, index) => {
    chip.addEventListener("click", () => {
      if (index === 0) {
        const toRu = SAMPLE_PHRASES.filter((p) => p.group === "to_ru");
        sampleIndex = (sampleIndex + 1) % toRu.length;
        renderSample(toRu[sampleIndex]);
      } else {
        const toEn = SAMPLE_PHRASES.find((p) => p.group === "to_en");
        renderSample(toEn);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Real Microphone Capture + Smart Turn-Taking (VAD) + Gemini Live Audio
  // -------------------------------------------------------------------------
  async function startSession() {
    if (isListening) return;

    const settings = getSettings();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("Microphone API requires HTTPS or localhost.");
      return;
    }

    // Unlock audio playback on user gesture (important on mobile browsers)
    ensurePlaybackContext();

    try {
      setStatus("REQUESTING MIC PERMISSION...", "MIC INIT");
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (_) {
      setStatus("MIC PERMISSION DENIED", "MIC ERROR");
      showToast("Could not access microphone. Check browser permissions.");
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioContext = new AudioCtx();
    const sourceNode = audioContext.createMediaStreamSource(micStream);

    analyserNode = audioContext.createAnalyser();
    analyserNode.fftSize = 256;
    analyserNode.smoothingTimeConstant = 0.78;
    freqData = new Uint8Array(analyserNode.frequencyBinCount);
    sourceNode.connect(analyserNode);

    if (settings.apiKey && window.GeminiLiveClient) {
      setStatus("CONNECTING TO GEMINI LIVE...", "CONNECTING");
      liveClient = new window.GeminiLiveClient({
        apiKey: settings.apiKey,
        model: settings.model,
        silenceDurationMs: settings.pauseMs,
        systemInstruction: IDIOMATIC_SYSTEM_INSTRUCTION,
        onSetupComplete: () => {
          setStatus("LISTENING • SMART TURN-TAKING", "LIVE");
          if (latencyValueEl) latencyValueEl.textContent = "// READY";
          showToast("Connected to Gemini Live — start speaking!");
        },
        onInputTranscript: (chunk) => {
          if (waitingFirstResponse && speechEndedAt) {
            const ms = Date.now() - speechEndedAt;
            if (latencyValueEl) latencyValueEl.textContent = `// ${ms}ms`;
            waitingFirstResponse = false;
          }
          if (!isAllowedTranscript(chunk)) {
            if (!currentInputBuffer.trim()) {
              if (sourceLangLabel) sourceLangLabel.textContent = "EN / RU ONLY";
              if (sourceText) {
                sourceText.textContent = "(Speech heard — filtering non-EN/RU script)";
                sourceText.setAttribute("dir", "ltr");
              }
            }
            return;
          }
          currentInputBuffer += chunk;
          const clean = currentInputBuffer.trim();
          const srcCode = detectLangCode(clean);
          if (sourceText) {
            sourceText.textContent = clean;
            sourceText.setAttribute("dir", detectTextDir(clean));
          }
          if (sourceLangTag) sourceLangTag.textContent = srcCode;
          if (sourceLangLabel) sourceLangLabel.textContent = `${srcCode} · DETECTED`;
          updateDirectionChips(srcCode !== "RU");
        },
        onOutputTranscript: (chunk) => {
          if (waitingFirstResponse && speechEndedAt) {
            const ms = Date.now() - speechEndedAt;
            if (latencyValueEl) latencyValueEl.textContent = `// ${ms}ms`;
            waitingFirstResponse = false;
          }
          currentOutputBuffer += chunk;
          const clean = stripThinkingNoise(currentOutputBuffer);
          if (!clean) return;
          const tgtCode = detectLangCode(clean);
          if (targetText) {
            targetText.textContent = clean;
            targetText.setAttribute("dir", detectTextDir(clean));
          }
          if (targetLangTag) targetLangTag.textContent = tgtCode;
          if (targetLangLabel) targetLangLabel.textContent = `${tgtCode} · IDIOMATIC`;
        },
        onAudioChunk: (base64Pcm) => {
          if (waitingFirstResponse && speechEndedAt) {
            const ms = Date.now() - speechEndedAt;
            if (latencyValueEl) latencyValueEl.textContent = `// ${ms}ms`;
            waitingFirstResponse = false;
          }
          enqueuePcmAudio(base64Pcm);
        },
        onInterrupted: () => {
          clearAudioQueue();
        },
        onTurnComplete: () => {
          currentInputBuffer = "";
          currentOutputBuffer = "";
          if (!isAiSpeaking && isListening) {
            setStatus("LISTENING • SMART TURN-TAKING", "LIVE");
          }
        },
        onError: (err) => {
          console.error("[ADAM] Error:", err);
          setStatus("API ERROR — CHECK MODEL / KEY", "ERROR");
          if (sourceLangLabel) sourceLangLabel.textContent = "CONNECTION ERROR";
          if (sourceText) {
            sourceText.textContent = err.message || "Gemini Live error.";
            sourceText.setAttribute("dir", "ltr");
          }
          showToast(err.message || "Gemini Live error.");
        },
        onClose: (info) => {
          if (!info.wasManual && isListening) {
            const detail = info.reason
              ? `Closed (${info.code}): ${info.reason}`
              : `Closed (${info.code}). Check model name or API key.`;
            setStatus(`DISCONNECTED (${info.code})`, "OFFLINE");
            if (sourceLangLabel) sourceLangLabel.textContent = "GEMINI LIVE DISCONNECTED";
            if (sourceText) {
              sourceText.textContent = detail;
              sourceText.setAttribute("dir", "ltr");
            }
            showToast(detail);
          }
        },
      });
      liveClient.connect();
    } else {
      setStatus("MIC LIVE • ADD API KEY IN SETTINGS", "LOCAL MIC");
      if (latencyValueEl) latencyValueEl.textContent = "// LOCAL";
      showToast("Mic is live! Add your Gemini API key in Settings to translate.");
    }

    // Stream 16kHz PCM chunks + local RMS VAD
    scriptNode = audioContext.createScriptProcessor(4096, 1, 1);
    const muteGain = audioContext.createGain();
    muteGain.gain.value = 0;

    scriptNode.onaudioprocess = (event) => {
      if (!isListening) return;
      const input = event.inputBuffer.getChannelData(0);

      // Avoid feedback loop while ADAM is speaking out loud
      if (isAiSpeaking) return;

      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.sqrt(sum / input.length);
      const now = Date.now();

      if (rms > 0.018) {
        if (!isUserSpeaking) {
          isUserSpeaking = true;
          currentInputBuffer = "";
          currentOutputBuffer = "";
          setStatus("LISTENING — SPEAK NATURALLY...", "HEARING");
        }
        lastSpeechAt = now;
      } else if (isUserSpeaking && now - lastSpeechAt > settings.pauseMs) {
        isUserSpeaking = false;
        speechEndedAt = now;
        waitingFirstResponse = true;
        if (liveClient && liveClient.isReady) {
          setStatus("TRANSLATING...", "PROCESSING");
        } else {
          setStatus("MIC LIVE • WAITING FOR YOU...", "LOCAL MIC");
        }
      }

      if (liveClient && liveClient.isReady && window.adamAudioUtils) {
        const base64Pcm = window.adamAudioUtils.float32ToPcm16Base64(
          input,
          audioContext.sampleRate
        );
        liveClient.sendAudioChunk(base64Pcm);
      }
    };

    sourceNode.connect(scriptNode);
    scriptNode.connect(muteGain);
    muteGain.connect(audioContext.destination);

    isListening = true;
    document.body.classList.add("is-listening");
  }

  function stopSession() {
    isListening = false;
    isUserSpeaking = false;
    waitingFirstResponse = false;
    document.body.classList.remove("is-listening");

    clearAudioQueue();

    if (liveClient) {
      liveClient.disconnect();
      liveClient = null;
    }
    if (scriptNode) {
      scriptNode.disconnect();
      scriptNode.onaudioprocess = null;
      scriptNode = null;
    }
    if (micStream) {
      micStream.getTracks().forEach((track) => track.stop());
      micStream = null;
    }
    if (audioContext) {
      audioContext.close().catch(() => {});
      audioContext = null;
    }
    analyserNode = null;
    freqData = null;

    setStatus("STANDBY • SMART TURN-TAKING", "STANDBY");
    if (latencyValueEl) latencyValueEl.textContent = "// --";
  }

  function toggleListening() {
    if (isListening) stopSession();
    else startSession();
  }

  if (micToggleBtn) micToggleBtn.addEventListener("click", toggleListening);
  if (brainOrbWrap) {
    brainOrbWrap.addEventListener("click", toggleListening);
    brainOrbWrap.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleListening();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Animated Holographic Waveform Canvas (Real Mic Reactive + Standby Idle)
  // -------------------------------------------------------------------------
  function resizeWaveform() {
    if (!waveformCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = waveformCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    waveformCanvas.width = Math.round(rect.width * dpr);
    waveformCanvas.height = Math.round(rect.height * dpr);
    waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getMicEnergy() {
    if (isAiSpeaking) return 0.42 + Math.abs(Math.sin(wavePhase * 1.6)) * 0.25;
    if (!analyserNode || !freqData || !isListening) return 0;
    analyserNode.getByteFrequencyData(freqData);
    let sum = 0;
    for (let i = 0; i < freqData.length; i++) sum += freqData[i];
    return sum / (freqData.length * 255);
  }

  function drawWaveLayer(width, height, color, amp, freq, phaseOffset, lineWidth) {
    const midY = height / 2;
    waveCtx.beginPath();
    waveCtx.strokeStyle = color;
    waveCtx.lineWidth = lineWidth;

    for (let x = 0; x <= width; x += 2) {
      const progress = x / width;
      const envelope = Math.sin(progress * Math.PI);
      const y =
        midY +
        Math.sin(x * freq + wavePhase + phaseOffset) *
          amp *
          Math.pow(envelope, 1.8) *
          (0.65 + 0.35 * Math.sin(wavePhase * 0.7 + x * 0.015));
      if (x === 0) waveCtx.moveTo(x, y);
      else waveCtx.lineTo(x, y);
    }
    waveCtx.stroke();
  }

  function animateWaveform() {
    if (!waveformCanvas || !waveCtx) return;
    const width = waveformCanvas.getBoundingClientRect().width;
    const height = waveformCanvas.getBoundingClientRect().height;

    if (width > 0 && height > 0) {
      const micEnergy = getMicEnergy();
      const targetAmp = isListening ? 14 + micEnergy * 115 : 7;
      waveAmplitude += (targetAmp - waveAmplitude) * 0.14;
      wavePhase += isListening ? 0.045 + micEnergy * 0.12 : 0.025;

      waveCtx.clearRect(0, 0, width, height);
      drawWaveLayer(width, height, "rgba(56, 189, 248, 0.25)", waveAmplitude * 1.15, 0.032, 0.9, 1.5);
      drawWaveLayer(width, height, "rgba(52, 211, 153, 0.75)", waveAmplitude * 0.92, 0.045, 0, 2);
      drawWaveLayer(width, height, "rgba(125, 211, 252, 0.9)", waveAmplitude * 0.62, 0.06, -1.1, 1.4);
    }

    requestAnimationFrame(animateWaveform);
  }

  window.addEventListener("resize", resizeWaveform);
  window.addEventListener("beforeunload", stopSession);
  loadSettings();
  resizeWaveform();
  animateWaveform();

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeSettings();
      closeAgents();
    }
  });

  // Register Service Worker for installable PWA (works over http/https only)
  if ("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Ignore registration errors in restricted environments
      });
    });
  }
})();
