/* ==========================================================================
   ADAM — Luminous Nucleus Brain, Radial Radio-Wave Equalizer & Auto Greeting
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

  // Main Brain persona, tools, greeting and state live in brain.js
  const brain = window.ADAMBrain;

  /*
   * LANGUAGE ALLOWLIST NOTE:
   * Speech is strictly limited to English (EN), Arabic (AR), and Russian (RU).
   * German, Korean, and every other language are explicitly rejected by the
   * system instructions and by the script allowlist in Translator Mode.
   */
  const TRANSLATOR_SYSTEM_INSTRUCTION = `
You are ADAM, a real-time voice idiomatic interpreter.

EXIT COMMAND (HIGHEST PRIORITY):
- If the user says "terminate", IMMEDIATELY call the tool terminate_translator_mode. Do NOT translate the word "terminate".

ALLOWED LANGUAGES ONLY (STRICT ALLOWLIST):
- The user ONLY speaks English (EN), Arabic (AR), and Russian (RU).
- NEVER assume, transcribe, or interpret the user's speech as German, Korean, Chinese, Japanese, French, Spanish, or ANY other language outside {EN, AR, RU}.
- If the audio is unclear or sounds like a language outside {EN, AR, RU}, do not guess or switch languages; stay silent or briefly ask in English to repeat in English, Arabic, or Russian.

STRICT LANGUAGE DIRECTION RULES:
1. English (EN) -> translate and speak OUT LOUD in natural Russian (RU).
2. Arabic (AR) -> translate and speak OUT LOUD in natural Russian (RU).
3. Russian (RU) -> translate and speak OUT LOUD in natural Arabic (AR).

CRITICAL TRANSLATION RULES:
- NEVER translate literally word-for-word.
- Capture true meaning, tone, and equivalent idioms (e.g. "Break a leg!" -> "Ни пуха, ни пера!").
- Speak ONLY the final natural translation. No explanations, notes, or fillers.
- Respond instantly without delay: this is real-time voice interpretation (low latency).
`.trim();

  // Gemini Live Function Calling tools for voice-controlled mode switching
  const TRANSLATOR_TOOLS = [
    {
      functionDeclarations: [
        {
          name: "terminate_translator_mode",
          description:
            "Stop the Live Translator and return to the central ADAM Brain when the user says 'terminate'.",
          parameters: { type: "OBJECT", properties: {} },
        },
      ],
    },
  ];

  // Backup instant transcript trigger for leaving Translator Mode
  const TERMINATE_TRANSLATOR_RE = /terminat|tirminat|terminet|تيرمين|ترمين|إنهاء|انهاء/i;

  const AGENT_MESSAGES = {
    research: "Research Agent (Knowledge Graph) is planned for a future phase.",
    coding: "Coding Agent (Synthesis) is planned for a future phase.",
    browser: "Browser Agent (Web Agent) is planned for a future phase.",
    automations: "Automations Agent (Workflows) is planned for a future phase.",
  };

  // DOM References
  const hudClock = document.getElementById("hudClock");
  const systemStatusEl = document.querySelector(".telemetry strong.ok");
  const latencyValueEl = document.getElementById("latencyValue");
  const statusTextEl = document.getElementById("statusText");
  const brandSettingsBtn = document.getElementById("brandSettingsBtn");
  const brandNameText = document.getElementById("brandNameText");
  const brainOrbWrap = document.getElementById("brainOrbWrap");
  const micToggleBtn = document.getElementById("micToggleBtn");

  const brainUserText = document.getElementById("brainUserText");
  const brainAiText = document.getElementById("brainAiText");

  const radialCanvas = document.getElementById("radialWaveCanvas");
  const radialCtx = radialCanvas ? radialCanvas.getContext("2d") : null;

  const dirChips = document.querySelectorAll(".dir-chip");
  const backToBrainBtn = document.getElementById("backToBrainBtn");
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
  const agentButtons = document.querySelectorAll("[data-agent]");
  const toastEl = document.getElementById("toast");

  // App Mode & Runtime State
  let currentMode = "brain"; // "brain" | "translator"
  let isListening = false;
  let awaitingUserUnlock = false;
  let toastTimer = null;

  // Visualizer State
  const BAR_COUNT = 72;
  const smoothedBars = new Float32Array(BAR_COUNT);
  let wavePhase = 0;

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

  // VAD State
  let isUserSpeaking = false;
  let lastSpeechAt = 0;
  let speechEndedAt = 0;
  let waitingFirstResponse = false;
  let currentInputBuffer = "";
  let currentOutputBuffer = "";

  // True from the start of ADAM's response until turnComplete/interrupted.
  // While true, mic audio is NOT uploaded to Gemini: on mobile, speaker echo
  // would otherwise trigger VAD barge-in and cut the reply off mid-sentence.
  let assistantTurnActive = false;
  // Short cooldown after playback ends so speaker echo tail is not captured
  // as a new user turn.
  let micResumeAt = 0;

  // Strictly allow ONLY English (Latin), Arabic (Arabic script), and Russian
  // (Cyrillic) in speech recognition/translation. Other scripts are rejected.
  const DISALLOWED_SCRIPTS_RE = /[\u0590-\u05FF\u0900-\u097F\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3130-\u318F\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;
  const ALLOWED_LANG_TEXT_RE = /[A-Za-z\u0400-\u04FF\u0600-\u06FF]/;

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
    }, 3400);
  }

  function setStatus(pillText, hudText) {
    if (statusTextEl) statusTextEl.textContent = pillText;
    if (systemStatusEl && hudText) systemStatusEl.textContent = `// ${hudText}`;
  }

  function detectTextDir(text) {
    return /[\u0600-\u06FF]/.test(text) ? "rtl" : "ltr";
  }

  function detectLangCode(text) {
    if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text)) return "AR";
    if (/[\u0400-\u04FF]/.test(text)) return "RU";
    return "EN";
  }

  function stripThinkingNoise(text) {
    return String(text || "")
      .replace(/\*\*[^*]+\*\*/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function isAllowedLanguageText(text) {
    const clean = String(text || "").trim();
    if (!clean) return false;
    if (DISALLOWED_SCRIPTS_RE.test(clean)) return false;
    return ALLOWED_LANG_TEXT_RE.test(clean);
  }

  function updateDirectionChips(isToRu) {
    dirChips.forEach((chip, i) => {
      chip.classList.toggle("active", (i === 0 && isToRu) || (i === 1 && !isToRu));
    });
  }

  // -------------------------------------------------------------------------
  // Mode Switching (Brain Focus <-> Live Translator)
  // -------------------------------------------------------------------------
  function setMode(mode) {
    if (mode === currentMode) return;
    currentMode = mode;
    document.body.classList.toggle("mode-brain", mode === "brain");
    document.body.classList.toggle("mode-translator", mode === "translator");

    agentButtons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.agent === mode);
    });

    if (brandNameText) {
      brandNameText.innerHTML =
        mode === "translator"
          ? 'LIVE <span class="brand-light">TRANSLATOR</span>'
          : 'ADAM <span class="brand-light">BRAIN</span>';
    }

    if (mode === "translator") {
      showToast("Live Translator Mode (AR/EN → RU | RU → AR)");
    }

    // Reconnect with the right system instruction if already live
    if (isListening) {
      brain.suppressGreeting();
      stopSession(true);
      startSession({ isAutoBoot: false });
    }
  }

  if (backToBrainBtn) {
    backToBrainBtn.addEventListener("click", () => setMode("brain"));
  }

  // -------------------------------------------------------------------------
  // 24 kHz PCM Streaming Audio Playback Queue
  // -------------------------------------------------------------------------
  function ensurePlaybackContext() {
    if (!playbackContext) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      try {
        playbackContext = new AudioCtx({ sampleRate: 24000, latencyHint: "interactive" });
      } catch (_) {
        playbackContext = new AudioCtx({ latencyHint: "interactive" });
      }
      nextPlaybackTime = playbackContext.currentTime;
    }
    if (playbackContext.state !== "running") {
      playbackContext.resume().catch(() => {});
    }
    return playbackContext;
  }

  // Resumes suspended mic/playback AudioContexts on the first user gesture
  // (logic lives in audio-unlock.js to keep app.js focused on orchestration).
  const audioUnlock = window.ADAMAudioUnlock.create({
    getContexts: () => [audioContext, playbackContext],
    onResumed: () => {
      if (isListening && liveClient && liveClient.isReady && !isAiSpeaking) {
        setStatus(
          currentMode === "brain"
            ? brain.getStatus("listening")
            : "LISTENING • AR/EN → RU | RU → AR",
          "LIVE"
        );
      }
    },
  });

  function enqueuePcmAudio(base64Pcm) {
    if (!window.adamAudioUtils || !window.adamAudioUtils.base64Pcm16ToFloat32) return;
    const ctx = ensurePlaybackContext();
    const float32 = window.adamAudioUtils.base64Pcm16ToFloat32(base64Pcm);
    if (!float32.length) return;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.015, nextPlaybackTime);
    source.start(startAt);
    nextPlaybackTime = startAt + buffer.duration;

    isAiSpeaking = true;
    document.body.classList.add("is-speaking");
    setStatus(
      currentMode === "brain" ? brain.getStatus("speaking") : "SPEAKING TRANSLATION...",
      "SPEAKING"
    );
    activeAudioSources.push(source);

    source.onended = () => {
      activeAudioSources = activeAudioSources.filter((s) => s !== source);
      if (activeAudioSources.length === 0) {
        isAiSpeaking = false;
        micResumeAt = Date.now() + 220;
        document.body.classList.remove("is-speaking");
        if (isListening) {
          setStatus(
            currentMode === "brain" ? brain.getStatus("listening") : "LISTENING • AR/EN → RU | RU → AR",
            "LIVE"
          );
        }
      }
    };
  }

  function clearAudioQueue() {
    activeAudioSources.forEach((source) => {
      source.onended = null;
      try {
        source.stop();
      } catch (_) {
        // ignore
      }
    });
    activeAudioSources = [];
    isAiSpeaking = false;
    document.body.classList.remove("is-speaking");
    if (playbackContext) {
      nextPlaybackTime = playbackContext.currentTime;
    }
  }

  // -------------------------------------------------------------------------
  // Live HUD Clock
  // -------------------------------------------------------------------------
  function updateClock() {
    if (!hudClock) return;
    hudClock.textContent = new Date().toLocaleTimeString("en-GB", { hour12: false });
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
      pauseMs: Number(localStorage.getItem(STORAGE_KEY_PAUSE) || 550),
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
    const keyCheck = window.ADAMSessionGuard.validateApiKey(
      apiKeyInput ? apiKeyInput.value : ""
    );
    if (!keyCheck.ok) {
      showToast("Enter your Google AI Studio API key first.");
      if (apiKeyInput) apiKeyInput.focus();
      return;
    }
    localStorage.setItem(STORAGE_KEY_API, keyCheck.key);
    if (modelInput) {
      localStorage.setItem(STORAGE_KEY_MODEL, modelInput.value.trim() || DEFAULT_MODEL);
    }
    if (pauseSlider) localStorage.setItem(STORAGE_KEY_PAUSE, pauseSlider.value);
    closeSettings();
    showToast("Settings saved locally.");

    // Connect immediately if user just added their API key
    if (!isListening && getSettings().apiKey) {
      brain.resetSession();
      startSession({ isAutoBoot: false });
    }
  }

  if (brandSettingsBtn) brandSettingsBtn.addEventListener("click", openSettings);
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
  // Sub-Agents Drawer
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

  agentButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.agent;
      if (id === "brain" || id === "translator") {
        setMode(id);
        closeAgents();
        closeSettings();
      } else {
        showToast(AGENT_MESSAGES[id] || "Agent module coming soon.");
      }
    });
  });

  // -------------------------------------------------------------------------
  // Start / Stop Live Session (Auto-Connect + Greeting)
  // -------------------------------------------------------------------------
  async function startSession({ isAutoBoot = false } = {}) {
    if (isListening) return;

    const settings = getSettings();

    if (!settings.apiKey) {
      setStatus("TAP NAME TOP-LEFT FOR API KEY", "STANDBY");
      if (brainAiText) {
        brainAiText.textContent = "Tap ADAM BRAIN (top-left) to enter your Gemini API key.";
        brainAiText.setAttribute("dir", "ltr");
      }
      return;
    }

    window.ADAMUsage.recordSessionStart();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("HTTPS REQUIRED FOR MIC", "OFFLINE");
      if (brainAiText) {
        brainAiText.textContent = "Open over HTTPS or localhost to enable live voice.";
      }
      return;
    }

    ensurePlaybackContext();

    try {
      setStatus("LISTENING INITIALIZATION...", "MIC INIT");
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (_) {
      awaitingUserUnlock = true;
      setStatus("TAP ANYWHERE TO WAKE ADAM", "STANDBY");
      if (brainAiText) {
        brainAiText.textContent = "Tap the orb once to activate microphone & greet ADAM.";
        brainAiText.setAttribute("dir", "ltr");
      }
      if (!isAutoBoot) {
        showToast("Microphone permission denied. Check browser settings.");
      }
      return;
    }

    awaitingUserUnlock = false;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioContext = new AudioCtx({ latencyHint: "interactive" });
    audioUnlock.resumeAudioContexts();
    const sourceNode = audioContext.createMediaStreamSource(micStream);

    analyserNode = audioContext.createAnalyser();
    analyserNode.fftSize = 256;
    analyserNode.smoothingTimeConstant = 0.72;
    freqData = new Uint8Array(analyserNode.frequencyBinCount);
    sourceNode.connect(analyserNode);

    const isBrain = currentMode === "brain";
    const systemInstruction = isBrain
      ? brain.getSystemInstruction()
      : TRANSLATOR_SYSTEM_INSTRUCTION;
    const tools = isBrain ? brain.getTools() : TRANSLATOR_TOOLS;
    let sessionError = null;

    if (!window.ADAMSessionGuard.isLiveClientAvailable()) {
      console.error("[ADAM] GeminiLiveClient failed to load. Check gemini-live.js for syntax errors.");
      setStatus("LIVE MODULE FAILED TO LOAD", "ERROR");
      if (brainAiText) {
        brainAiText.textContent = "Live audio module failed to load. Hard-refresh the page (Ctrl+F5).";
        brainAiText.setAttribute("dir", "ltr");
      }
      stopSession(true);
      return;
    }

    setStatus("CONNECTING TO ADAM...", "CONNECTING");
    if (isBrain && brainAiText) {
      brainAiText.textContent = "Connecting to primary AI brain...";
      brainAiText.setAttribute("dir", "ltr");
    }

    liveClient = new window.GeminiLiveClient({
      apiKey: settings.apiKey,
      model: settings.model,
      silenceDurationMs: settings.pauseMs,
      systemInstruction,
      tools,
      thinkingBudget: currentMode === "translator" ? 0 : null,
      onSetupComplete: () => {
        audioUnlock.resumeAudioContexts();
        const view = window.ADAMSessionGuard.getSetupAudioView(
          audioUnlock.hasSuspendedContext(),
          isBrain ? brain.getStatus("listening") : "LISTENING • AR/EN → RU | RU → AR"
        );
        setStatus(view.pill, view.hud);
        if (latencyValueEl) latencyValueEl.textContent = view.latency;
        if (view.toast) showToast(view.toast);

        // Ultra-short natural greeting once per session; mic keeps streaming
        // immediately so the user can barge in without waiting.
        if (isBrain) {
          const greetingPrompt = brain.getGreetingPrompt();
          if (greetingPrompt) liveClient.sendText(greetingPrompt);
        }
      },
      onToolCall: (functionCalls) => {
        for (const call of functionCalls) {
          if (call.name === "activate_translator_mode") {
            if (liveClient) {
              liveClient.sendToolResponse([
                { id: call.id, name: call.name, response: { ok: true } },
              ]);
            }
            setMode("translator");
            return;
          }
          if (call.name === "terminate_translator_mode") {
            if (liveClient) {
              liveClient.sendToolResponse([
                { id: call.id, name: call.name, response: { ok: true } },
              ]);
            }
            setMode("brain");
            return;
          }
        }
      },
      onInputTranscript: (chunk) => {
        if (waitingFirstResponse && speechEndedAt) {
          const ms = Date.now() - speechEndedAt;
          if (latencyValueEl) latencyValueEl.textContent = `// ${ms}ms`;
          waitingFirstResponse = false;
        }

        // Voice command triggers (instant local fallback alongside Gemini toolCall)
        const combinedInput = `${currentInputBuffer}${chunk}`;
        if (currentMode === "brain" && brain.shouldActivateTranslator(combinedInput)) {
          currentInputBuffer = "";
          currentOutputBuffer = "";
          setMode("translator");
          return;
        }
        if (currentMode === "translator" && TERMINATE_TRANSLATOR_RE.test(combinedInput)) {
          currentInputBuffer = "";
          currentOutputBuffer = "";
          setMode("brain");
          return;
        }

        if (currentMode === "translator" && !isAllowedLanguageText(chunk)) {
          if (!currentInputBuffer.trim() && sourceText) {
            sourceLangLabel.textContent = "AR / EN / RU ONLY";
            sourceText.textContent = "(Listening for AR / EN / RU...)";
            sourceText.setAttribute("dir", "ltr");
          }
          return;
        }
        currentInputBuffer += chunk;
        const clean = currentInputBuffer.trim();

        if (currentMode === "brain") {
          if (brainUserText) {
            brainUserText.textContent = clean;
            brainUserText.setAttribute("dir", detectTextDir(clean));
            brainUserText.hidden = !clean;
          }
        } else {
          const srcCode = detectLangCode(clean);
          if (sourceText) {
            sourceText.textContent = clean;
            sourceText.setAttribute("dir", detectTextDir(clean));
          }
          if (sourceLangTag) sourceLangTag.textContent = srcCode;
          if (sourceLangLabel) sourceLangLabel.textContent = `${srcCode} · DETECTED`;
          updateDirectionChips(srcCode !== "RU");
        }
      },
      onOutputTranscript: (chunk) => {
        // Model has started responding: stop uploading mic audio until the
        // turn finishes so speaker echo cannot trigger barge-in.
        assistantTurnActive = true;
        isUserSpeaking = false;
        if (waitingFirstResponse && speechEndedAt) {
          const ms = Date.now() - speechEndedAt;
          if (latencyValueEl) latencyValueEl.textContent = `// ${ms}ms`;
          waitingFirstResponse = false;
        }
        currentOutputBuffer += chunk;
        const clean = stripThinkingNoise(currentOutputBuffer);
        if (!clean) return;

        if (currentMode === "brain") {
          if (brainAiText) {
            brainAiText.textContent = clean;
            brainAiText.setAttribute("dir", detectTextDir(clean));
          }
        } else {
          const tgtCode = detectLangCode(clean);
          if (targetText) {
            targetText.textContent = clean;
            targetText.setAttribute("dir", detectTextDir(clean));
          }
          if (targetLangTag) targetLangTag.textContent = tgtCode;
          if (targetLangLabel) targetLangLabel.textContent = `${tgtCode} · IDIOMATIC`;
        }
      },
      onAudioChunk: (base64Pcm) => {
        assistantTurnActive = true;
        isUserSpeaking = false;
        if (waitingFirstResponse && speechEndedAt) {
          const ms = Date.now() - speechEndedAt;
          if (latencyValueEl) latencyValueEl.textContent = `// ${ms}ms`;
          waitingFirstResponse = false;
        }
        enqueuePcmAudio(base64Pcm);
      },
      onInterrupted: () => {
        assistantTurnActive = false;
        micResumeAt = Date.now() + 200;
        clearAudioQueue();
      },
      onTurnComplete: () => {
        assistantTurnActive = false;
        isUserSpeaking = false;
        micResumeAt = Date.now() + 200;
        currentInputBuffer = "";
        currentOutputBuffer = "";
        if (!isAiSpeaking && isListening) {
          setStatus(
            currentMode === "brain" ? brain.getStatus("listening") : "LISTENING • AR/EN → RU | RU → AR",
            "LIVE"
          );
        }
      },
      onError: (err) => {
        console.error("[ADAM] Error:", err);
        sessionError = err.message || "Connection error.";
        setStatus("API ERROR — CHECK SETTINGS", "ERROR");
        if (brainAiText) {
          brainAiText.textContent = sessionError;
          brainAiText.setAttribute("dir", "ltr");
        }
      },
      onClose: (info) => {
        if (!info.wasManual && isListening) {
          const detail = window.ADAMSessionGuard.buildCloseDetail(info, sessionError);
          stopSession(true);
          setStatus(`DISCONNECTED (${info.code})`, "OFFLINE");
          if (brainAiText) {
            brainAiText.textContent = detail;
            brainAiText.setAttribute("dir", "ltr");
          }
        }
      },
    });
    const connectError = window.ADAMSessionGuard.safeConnect(liveClient);
    if (connectError) {
      console.error("[ADAM] Failed to connect:", connectError);
      setStatus("CONNECTION FAILED", "ERROR");
      if (brainAiText) {
        brainAiText.textContent = connectError.message || "Connection error.";
        brainAiText.setAttribute("dir", "ltr");
      }
      stopSession(true);
      return;
    }

    // Stream 16kHz PCM audio chunks + local VAD (small buffer = low latency)
    scriptNode = audioContext.createScriptProcessor(1024, 1, 1);
    const muteGain = audioContext.createGain();
    muteGain.gain.value = 0;

    scriptNode.onaudioprocess = (event) => {
      if (!isListening) return;
      const input = event.inputBuffer.getChannelData(0);

      // Do not stream microphone audio while ADAM is responding or still
      // playing queued audio. Mobile speaker echo would otherwise be detected
      // as user speech (VAD barge-in) and cut the reply off after a few letters.
      if (assistantTurnActive || isAiSpeaking || Date.now() < micResumeAt) return;

      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.sqrt(sum / input.length);
      const now = Date.now();

      if (rms > 0.018) {
        if (!isUserSpeaking) {
          isUserSpeaking = true;
          currentInputBuffer = "";
          currentOutputBuffer = "";
          setStatus(
            currentMode === "brain" ? brain.getStatus("hearing") : "HEARING YOU...",
            "HEARING"
          );
        }
        lastSpeechAt = now;
      } else if (isUserSpeaking && now - lastSpeechAt > settings.pauseMs) {
        isUserSpeaking = false;
        speechEndedAt = now;
        waitingFirstResponse = true;
        setStatus(
          currentMode === "brain" ? brain.getStatus("thinking") : "TRANSLATING...",
          "PROCESSING"
        );
      }

      // Stream mic audio while waiting for the user's turn to be finalized.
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

  function stopSession(silent = false) {
    window.ADAMUsage.recordSessionEnd();
    isListening = false;
    isUserSpeaking = false;
    waitingFirstResponse = false;
    assistantTurnActive = false;
    micResumeAt = 0;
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

    if (!silent) {
      setStatus("PAUSED — TAP ORB TO RESUME", "STANDBY");
      if (latencyValueEl) latencyValueEl.textContent = "// --";
    }
  }

  function toggleListening() {
    if (isListening) {
      // The first tap may have just been consumed by the audio-unlock handler
      // (capture phase). Do not stop the session on that same tap.
      if (audioUnlock.isRecentlyUnlocked(600)) return;
      if (audioUnlock.hasSuspendedContext()) {
        audioUnlock.resumeAudioContexts();
        showToast("Audio activated. Tap the orb again to pause.");
        return;
      }
      stopSession();
    } else {
      startSession({ isAutoBoot: false });
    }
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

  // First-gesture wake fallback when browser blocks auto-mic on load
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!awaitingUserUnlock || isListening) return;
      if (e.target.closest("#settingsModal") || e.target.closest("#agentsModal")) return;
      if (e.target.closest("#brandSettingsBtn") || e.target.closest("#openSettingsBtn") || e.target.closest("#openSettingsTop")) return;
      startSession({ isAutoBoot: false });
    },
    { passive: true }
  );

  // -------------------------------------------------------------------------
  // Music-Player Style Circular Radio-Wave Equalizer around Luminous Sphere
  // -------------------------------------------------------------------------
  function resizeRadialCanvas() {
    if (!radialCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = radialCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    radialCanvas.width = Math.round(rect.width * dpr);
    radialCanvas.height = Math.round(rect.height * dpr);
    radialCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function renderRadialWaves() {
    if (!radialCanvas || !radialCtx) return;
    const width = radialCanvas.getBoundingClientRect().width;
    const height = radialCanvas.getBoundingClientRect().height;

    if (width > 0 && height > 0) {
      radialCtx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const baseRadius = Math.min(width, height) * 0.235;
      const maxBarLen = Math.min(width, height) * 0.215;

      let hasLiveMic = false;
      if (analyserNode && freqData && isListening && !isAiSpeaking) {
        analyserNode.getByteFrequencyData(freqData);
        hasLiveMic = true;
      }

      wavePhase += isAiSpeaking ? 0.14 : isListening ? 0.055 : 0.022;

      for (let i = 0; i < BAR_COUNT; i++) {
        const angle = (i / BAR_COUNT) * Math.PI * 2 - Math.PI / 2;

        let target = 0.08 + 0.05 * Math.sin(wavePhase + i * 0.45);
        if (isAiSpeaking) {
          // Smooth vibrant music-player spectrum ripple when ADAM speaks
          const harmonic =
            Math.abs(Math.sin(wavePhase * 1.4 + i * 0.28)) * 0.55 +
            Math.abs(Math.cos(wavePhase * 0.9 - i * 0.42)) * 0.35;
          target = 0.18 + harmonic * 0.72;
        } else if (hasLiveMic) {
          // Mirror real mic frequency bins symmetrically around the orb
          const half = BAR_COUNT / 2;
          const mirrorIdx = i < half ? i : BAR_COUNT - 1 - i;
          const bin = Math.min(
            freqData.length - 1,
            Math.floor((mirrorIdx / half) * (freqData.length * 0.65))
          );
          const norm = freqData[bin] / 255;
          target = 0.09 + Math.pow(norm, 1.15) * 0.92;
        }

        smoothedBars[i] += (target - smoothedBars[i]) * (isAiSpeaking || hasLiveMic ? 0.28 : 0.1);
        const barLen = 6 + smoothedBars[i] * maxBarLen;

        const innerX = cx + Math.cos(angle) * baseRadius;
        const innerY = cy + Math.sin(angle) * baseRadius;
        const outerX = cx + Math.cos(angle) * (baseRadius + barLen);
        const outerY = cy + Math.sin(angle) * (baseRadius + barLen);

        radialCtx.beginPath();
        radialCtx.moveTo(innerX, innerY);
        radialCtx.lineTo(outerX, outerY);
        radialCtx.lineWidth = Math.max(2, width * 0.0068);
        radialCtx.lineCap = "round";

        const alpha = 0.38 + smoothedBars[i] * 0.62;
        if (isAiSpeaking) {
          radialCtx.strokeStyle =
            i % 2 === 0
              ? `rgba(125, 211, 252, ${alpha})`
              : `rgba(52, 211, 153, ${alpha})`;
        } else if (isListening) {
          radialCtx.strokeStyle =
            i % 3 === 0
              ? `rgba(52, 211, 153, ${alpha})`
              : `rgba(56, 189, 248, ${alpha})`;
        } else {
          radialCtx.strokeStyle = `rgba(56, 189, 248, ${alpha * 0.7})`;
        }

        radialCtx.stroke();
      }
    }

    requestAnimationFrame(renderRadialWaves);
  }

  window.addEventListener("resize", resizeRadialCanvas);
  window.addEventListener("beforeunload", () => stopSession(true));
  loadSettings();
  resizeRadialCanvas();
  renderRadialWaves();

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeSettings();
      closeAgents();
    }
  });

  // Auto-start ADAM Brain on load in Listening Mode + Spoken Greeting
  window.addEventListener("load", () => {
    startSession({ isAutoBoot: true });
  });
})();
