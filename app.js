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
  /*
   * TRANSLATOR DIRECTIONS (blue / red circles):
   * BLUE circle = English/Arabic → Russian ONLY.
   * RED circle  = Russian → English ONLY.
   * The direction is enforced twice:
   *   1) baked into the system instruction when a translator session starts;
   *   2) re-sent as a silent [SYSTEM CONTROL] message (clientContent with
   *      turnComplete:false) whenever the user presses the other circle, so
   *      switching direction never needs a reconnect.
   */
  const TRANSLATOR_DIRECTIONS = {
    toRu: {
      id: "toRu",
      name: "BLUE (English/Arabic → Russian)",
      sourceLabel: "AR / EN",
      targetTag: "RU",
      rule: "Translate English (EN) or Arabic (AR) speech into spoken Russian (RU) ONLY. If the speech is Russian, ignore it completely and stay silent.",
      controlMessage:
        "[SYSTEM CONTROL] Active translation direction is now BLUE: ENGLISH or ARABIC → RUSSIAN. Translate EN/AR speech into spoken Russian only. Ignore all Russian speech and stay silent. Never reply to this control message.",
      placeholder: "Tap the blue circle to go live, or hold it while you speak Arabic or English…",
    },
    toEn: {
      id: "toEn",
      name: "RED (Russian → English)",
      sourceLabel: "RU",
      targetTag: "EN",
      rule: "Translate Russian (RU) speech into spoken English (EN) ONLY. If the speech is English or Arabic, ignore it completely and stay silent.",
      controlMessage:
        "[SYSTEM CONTROL] Active translation direction is now RED: RUSSIAN → ENGLISH. Translate Russian speech into spoken English only. Ignore all English and Arabic speech and stay silent. Never reply to this control message.",
      placeholder: "Tap the red circle to go live, or hold it while you speak Russian…",
    },
  };

  function buildTranslatorSystemInstruction(direction) {
    const dir = TRANSLATOR_DIRECTIONS[direction] || TRANSLATOR_DIRECTIONS.toRu;
    return `
You are ADAM, a real-time voice idiomatic interpreter.

EXIT COMMAND (HIGHEST PRIORITY):
- If the user says "terminate", IMMEDIATELY call the tool terminate_translator_mode. Do NOT translate the word "terminate".

ACTIVE DIRECTION — CONTROLLED BY THE BLUE / RED CIRCLES ON SCREEN:
- The client sends silent control messages starting with [SYSTEM CONTROL] that set the ACTIVE DIRECTION. Always obey the most recent one.
- NEVER speak in response to a [SYSTEM CONTROL] message and NEVER translate it.
- BLUE direction: English (EN) or Arabic (AR) → spoken Russian (RU) ONLY. Ignore Russian speech completely and stay silent.
- RED direction: Russian (RU) → spoken English (EN) ONLY. Ignore English and Arabic speech completely and stay silent.
- Direction at session start: ${dir.name}.

ALLOWED LANGUAGES ONLY (STRICT ALLOWLIST):
- The user ONLY speaks English (EN), Arabic (AR), and Russian (RU).
- NEVER assume, transcribe, or interpret the user's speech as German, Korean, Chinese, Japanese, French, Spanish, or ANY other language outside {EN, AR, RU}.
- If the audio is unclear or sounds like a language outside {EN, AR, RU}, do not guess or switch languages; stay silent or briefly ask in English to repeat in English, Arabic, or Russian.

CURRENT DIRECTION RULE (${dir.name}):
- ${dir.rule}

CRITICAL TRANSLATION RULES:
- NEVER translate literally word-for-word.
- Capture true meaning, tone, and equivalent idioms (e.g. "Break a leg!" -> "Ни пуха, ни пера!").
- Speak ONLY the final natural translation. No explanations, notes, or fillers.
- Respond instantly without delay: this is real-time voice interpretation (low latency).
`.trim();
  }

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
  const orbBlue = document.getElementById("orbBlue");
  const orbBlueLabel = document.getElementById("orbBlueLabel");
  const translatorCard = document.getElementById("translatorCard");
  const micToggleBtn = document.getElementById("micToggleBtn");

  const brainUserText = document.getElementById("brainUserText");
  const brainAiText = document.getElementById("brainAiText");

  // Translator orbs (blue = AR/EN → RU, red = RU → EN) drawn on two canvases
  const BAR_COUNT = 72;
  function buildRadialOrb(canvasId, dir, palette) {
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
  const radialOrbs = [
    buildRadialOrb("radialWaveCanvas", "toRu", {
      speakA: [125, 211, 252],
      speakB: [52, 211, 153],
      liveA: [52, 211, 153],
      liveB: [56, 189, 248],
      idle: [56, 189, 248],
    }),
    buildRadialOrb("radialWaveCanvasRed", "toEn", {
      speakA: [254, 202, 202],
      speakB: [248, 113, 113],
      liveA: [252, 165, 165],
      liveB: [239, 68, 68],
      idle: [248, 113, 113],
    }),
  ];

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

  // Translator state: active direction + press-and-hold (push-to-talk) buffer.
  // While holdActive is true, mic chunks are stored in holdChunks and NOTHING
  // is streamed; on release they are replayed as one turn (+ audioStreamEnd).
  let activeDirection = "toRu"; // "toRu" (blue) | "toEn" (red)
  let translatorOrbs = null;
  let holdActive = false;
  let holdDir = null;
  let holdChunks = [];
  let holdAwaitingReply = false;
  let holdReplyTimer = null;

  const SPEECH_RMS_THRESHOLD = 0.018;
  const MAX_GAP_CHUNKS = 10; // ≈210 ms of silence kept between phrases

  // Visualizer state (bar count + per-orb bars/phase live in radialOrbs)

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

  // -------------------------------------------------------------------------
  // Translator Direction (blue = AR/EN → RU, red = RU → EN)
  // -------------------------------------------------------------------------
  function getTranslatorListeningStatus() {
    return activeDirection === "toEn" ? "LISTENING • RU → EN" : "LISTENING • AR/EN → RU";
  }

  function updateTranslatorDirectionUI({ resetText = false } = {}) {
    const dir = TRANSLATOR_DIRECTIONS[activeDirection];
    dirChips.forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.dir === activeDirection);
    });
    if (translatorCard) translatorCard.classList.toggle("dir-to-en", activeDirection === "toEn");
    if (sourceLangLabel) sourceLangLabel.textContent = `${dir.sourceLabel} · DETECTED`;
    if (sourceLangTag) sourceLangTag.textContent = dir.sourceLabel;
    if (targetLangLabel) targetLangLabel.textContent = `${dir.targetTag} · IDIOMATIC`;
    if (targetLangTag) targetLangTag.textContent = dir.targetTag;
    if (resetText) {
      if (sourceText) {
        sourceText.textContent = dir.placeholder;
        sourceText.setAttribute("dir", "ltr");
      }
      if (targetText) targetText.textContent = "—";
    }
  }

  function setTranslatorDirection(direction) {
    const next = TRANSLATOR_DIRECTIONS[direction] ? direction : "toRu";
    const changed = next !== activeDirection;
    activeDirection = next;
    if (translatorOrbs) translatorOrbs.setDirection(activeDirection);
    updateTranslatorDirectionUI({ resetText: changed });

    // Silent control message: the model switches direction with NO reconnect.
    if (changed && currentMode === "translator" && isListening && liveClient && liveClient.isReady) {
      liveClient.sendContext(TRANSLATOR_DIRECTIONS[activeDirection].controlMessage);
    }
  }

  // -------------------------------------------------------------------------
  // Mode Switching (Brain Focus <-> Live Translator)
  // -------------------------------------------------------------------------
  function setMode(mode) {
    if (mode === currentMode) return;
    if (holdActive) cancelTranslatorPress();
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
      if (translatorOrbs) {
        translatorOrbs.setDirection(activeDirection);
        translatorOrbs.setPhase("idle");
      }
      updateTranslatorDirectionUI({ resetText: true });
      showToast("Live Translator — BLUE: AR/EN → RU • RED: RU → EN");
    } else if (translatorOrbs) {
      translatorOrbs.setPhase("idle");
    }

    // The red canvas only becomes displayable now; size both after the flip.
    resizeRadialCanvases();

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
            : getTranslatorListeningStatus(),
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
    if (translatorOrbs && currentMode === "translator") translatorOrbs.setPhase("speaking");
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
          if (translatorOrbs && currentMode === "translator") translatorOrbs.setPhase("idle");
          setStatus(
            currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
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
    if (translatorOrbs && currentMode === "translator") translatorOrbs.setPhase("idle");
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
      : buildTranslatorSystemInstruction(activeDirection);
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
          isBrain ? brain.getStatus("listening") : getTranslatorListeningStatus()
        );
        setStatus(view.pill, view.hud);
        if (latencyValueEl) latencyValueEl.textContent = view.latency;
        if (view.toast) showToast(view.toast);

        // Translator: sync the active direction silently. Covers the case
        // where the user pressed the other circle while the session connected.
        if (!isBrain && liveClient && liveClient.isReady) {
          liveClient.sendContext(TRANSLATOR_DIRECTIONS[activeDirection].controlMessage);
          if (translatorOrbs) translatorOrbs.setDirection(activeDirection);
        }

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
        // Push-to-talk: nothing was sent while holding, ignore stray captions.
        if (currentMode === "translator" && holdActive) return;
        if (waitingFirstResponse && speechEndedAt) {
          const ms = Date.now() - speechEndedAt;
          if (latencyValueEl) latencyValueEl.textContent = `// ${ms}ms`;
          waitingFirstResponse = false;
        }

        // Voice command triggers (instant local fallback alongside Gemini toolCall)
        const combinedInput = `${currentInputBuffer}${chunk}`;
        if (combinedInput.includes("[SYSTEM CONTROL]")) {
          currentInputBuffer = "";
          return;
        }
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
          // Labels follow the active circle, never an auto-switched direction.
          const dir = TRANSLATOR_DIRECTIONS[activeDirection];
          const srcCode =
            activeDirection === "toRu" ? (/[\u0600-\u06FF]/.test(clean) ? "AR" : "EN") : "RU";
          if (sourceText) {
            sourceText.textContent = clean;
            sourceText.setAttribute("dir", detectTextDir(clean));
          }
          if (sourceLangTag) sourceLangTag.textContent = srcCode;
          if (sourceLangLabel) sourceLangLabel.textContent = `${dir.sourceLabel} · DETECTED`;
        }
      },
      onOutputTranscript: (chunk) => {
        // Push-to-talk: keep the recording undisturbed until the user releases.
        if (currentMode === "translator" && holdActive) return;
        // Model has started responding: stop uploading mic audio until the
        // turn finishes so speaker echo cannot trigger barge-in.
        holdAwaitingReply = false;
        clearTimeout(holdReplyTimer);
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
          const tgtCode = TRANSLATOR_DIRECTIONS[activeDirection].targetTag;
          if (targetText) {
            targetText.textContent = clean;
            targetText.setAttribute("dir", detectTextDir(clean));
          }
          if (targetLangTag) targetLangTag.textContent = tgtCode;
          if (targetLangLabel) targetLangLabel.textContent = `${tgtCode} · IDIOMATIC`;
        }
      },
      onAudioChunk: (base64Pcm) => {
        if (currentMode === "translator" && holdActive) return;
        holdAwaitingReply = false;
        clearTimeout(holdReplyTimer);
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
        holdAwaitingReply = false;
        clearTimeout(holdReplyTimer);
        micResumeAt = Date.now() + 200;
        clearAudioQueue();
      },
      onTurnComplete: () => {
        assistantTurnActive = false;
        holdAwaitingReply = false;
        clearTimeout(holdReplyTimer);
        isUserSpeaking = false;
        micResumeAt = Date.now() + 200;
        currentInputBuffer = "";
        currentOutputBuffer = "";
        if (translatorOrbs && currentMode === "translator" && !holdActive && !isAiSpeaking) {
          translatorOrbs.setPhase("idle");
        }
        if (!isAiSpeaking && isListening) {
          setStatus(
            currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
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

      // Push-to-talk (press & hold on a circle): capture locally only.
      // Nothing is streamed and the model stays silent until the user
      // releases; finishTranslatorPress() then replays everything as one turn.
      if (holdActive) {
        if (audioContext && window.adamAudioUtils) {
          let holdSum = 0;
          for (let i = 0; i < input.length; i++) holdSum += input[i] * input[i];
          holdChunks.push({
            b64: window.adamAudioUtils.float32ToPcm16Base64(input, audioContext.sampleRate),
            rms: Math.sqrt(holdSum / input.length),
          });
        }
        return;
      }

      // Do not stream microphone audio while ADAM is responding or still
      // playing queued audio. Mobile speaker echo would otherwise be detected
      // as user speech (VAD barge-in) and cut the reply off after a few letters.
      // holdAwaitingReply keeps the mic closed while a long hold recording is
      // being processed by the server.
      if (assistantTurnActive || isAiSpeaking || holdAwaitingReply || Date.now() < micResumeAt) return;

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
    resetHoldState();
    document.body.classList.remove("is-listening");
    clearAudioQueue();
    if (translatorOrbs) translatorOrbs.setPhase("idle");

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
  // Brain mode: the blue orb toggles listening. Translator mode: both circles
  // are direction / push-to-talk buttons owned by translator-orbs.js.
  if (orbBlue) {
    orbBlue.addEventListener("click", () => {
      if (currentMode !== "brain") return;
      toggleListening();
    });
    orbBlue.addEventListener("keydown", (e) => {
      if (currentMode !== "brain") return;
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
  // Translator Press & Hold (push-to-talk) hooks
  // Called by translator-orbs.js on pointerdown / release / cancel.
  // -------------------------------------------------------------------------
  function clearHoldReplyTimer() {
    clearTimeout(holdReplyTimer);
    holdReplyTimer = null;
  }

  function resetHoldState() {
    holdActive = false;
    holdDir = null;
    holdChunks = [];
    holdAwaitingReply = false;
    clearHoldReplyTimer();
  }

  function beginTranslatorPress(dir) {
    if (currentMode !== "translator") return;
    setTranslatorDirection(dir);
    resetHoldState();
    holdActive = true;
    holdDir = activeDirection;
    holdChunks = [];
    isUserSpeaking = false;
    assistantTurnActive = false;
    clearAudioQueue();
    if (!isListening) startSession({ isAutoBoot: false });
    setStatus(
      activeDirection === "toEn" ? "HOLD • SPEAK RUSSIAN → ENGLISH" : "HOLD • SPEAK ARABIC/ENGLISH → RUSSIAN",
      "RECORDING"
    );
  }

  function finishTranslatorPress(dir, wasHold) {
    const chunks = holdChunks;
    holdActive = false;
    holdChunks = [];
    holdDir = null;

    if (!wasHold) {
      // Single click → continuous live translation in this circle's direction.
      setTranslatorDirection(dir);
      if (isListening) {
        setStatus(getTranslatorListeningStatus(), "LIVE");
      } else if (!getSettings().apiKey) {
        setStatus("TAP NAME TOP-LEFT FOR API KEY", "STANDBY");
      } else {
        setStatus("CONNECTING...", "CONNECTING");
      }
      // Keep the few milliseconds captured during click detection.
      if (chunks.length >= 2) {
        sendChunksWhenReady(
          chunks.map((c) => c.b64),
          false
        );
      }
      return;
    }

    // Press & hold → the whole buffered utterance is translated in ONE turn.
    const payload = buildHoldPayload(chunks);
    if (!payload.speechDetected && payload.audio.length < 30) {
      showToast("No speech detected — hold, speak, then release.");
      if (translatorOrbs) translatorOrbs.setPhase("idle");
      setStatus(isListening ? getTranslatorListeningStatus() : "STANDBY", isListening ? "LIVE" : "STANDBY");
      return;
    }
    if (translatorOrbs) translatorOrbs.setPhase("translating");
    setStatus("TRANSLATING…", "PROCESSING");
    sendChunksWhenReady(payload.audio, true);
  }

  function cancelTranslatorPress() {
    resetHoldState();
    if (translatorOrbs) translatorOrbs.setPhase("idle");
    if (currentMode === "translator" && isListening) {
      setStatus(getTranslatorListeningStatus(), "LIVE");
    }
  }

  // Drops leading silence and caps every silent gap between phrases at
  // MAX_GAP_CHUNKS (~210 ms) so server VAD never splits a long hold recording
  // into several turns. Falls back to the full buffer if no speech was detected.
  function buildHoldPayload(chunks) {
    const out = [];
    let silentRun = 0;
    let speechDetected = false;
    for (const chunk of chunks) {
      if (chunk.rms >= SPEECH_RMS_THRESHOLD) {
        speechDetected = true;
        silentRun = 0;
        out.push(chunk.b64);
      } else if (speechDetected) {
        silentRun += 1;
        if (silentRun <= MAX_GAP_CHUNKS) out.push(chunk.b64);
      }
    }
    if (!speechDetected) return { audio: chunks.map((c) => c.b64), speechDetected: false };
    return { audio: out, speechDetected: true };
  }

  // Replays buffered PCM chunks. If the Live session is still connecting,
  // waits briefly for setupComplete so the first hold right after a mode
  // switch is not lost. endTurn=true appends audioStreamEnd to force the
  // server to finalize the turn and translate everything at once.
  function sendChunksWhenReady(chunks, endTurn) {
    const trySend = () => {
      if (!liveClient || !liveClient.isReady) return false;
      if (holdActive) return true; // a new hold started meanwhile: drop payload
      for (const b64 of chunks) liveClient.sendAudioChunk(b64);
      if (endTurn) {
        holdAwaitingReply = true;
        clearHoldReplyTimer();
        const waitMs = Math.max(12000, Math.min(120000, chunks.length * 25));
        holdReplyTimer = setTimeout(() => {
          holdAwaitingReply = false;
          if (translatorOrbs && currentMode === "translator" && !isAiSpeaking) {
            translatorOrbs.setPhase("idle");
          }
        }, waitMs);
        liveClient.sendAudioStreamEnd();
      }
      return true;
    };

    if (trySend()) return;
    const deadline = Date.now() + 8000;
    const timer = setInterval(() => {
      if (trySend() || Date.now() > deadline) {
        clearInterval(timer);
        if (Date.now() > deadline) {
          holdAwaitingReply = false;
          clearHoldReplyTimer();
          if (translatorOrbs) translatorOrbs.setPhase("idle");
          setStatus(isListening ? getTranslatorListeningStatus() : "STANDBY", "STANDBY");
        }
      }
    }, 150);
  }

  // -------------------------------------------------------------------------
  // Music-Player Style Circular Radio-Wave Equalizers around Both Spheres
  // Only the active circle reacts to the mic; the idle one keeps a calm ripple.
  // -------------------------------------------------------------------------
  function resizeRadialCanvases() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    radialOrbs.forEach((orb) => {
      if (!orb.canvas || !orb.ctx) return;
      const rect = orb.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      orb.canvas.width = Math.round(rect.width * dpr);
      orb.canvas.height = Math.round(rect.height * dpr);
      orb.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    });
  }

  function rgba(rgb, alpha) {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
  }

  function drawOrbWaves(orb, isActive) {
    if (!orb.canvas || !orb.ctx) return;
    const width = orb.canvas.getBoundingClientRect().width;
    const height = orb.canvas.getBoundingClientRect().height;
    if (!width || !height) return; // hidden canvas (e.g. red orb in Brain mode)

    const ctx = orb.ctx;
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height / 2;
    const baseRadius = Math.min(width, height) * 0.235;
    const maxBarLen = Math.min(width, height) * 0.215;

    let hasLiveMic = false;
    if (isActive && analyserNode && freqData && isListening && !isAiSpeaking) {
      analyserNode.getByteFrequencyData(freqData);
      hasLiveMic = true;
    }
    const speaking = isActive && isAiSpeaking;

    orb.phase += speaking ? 0.14 : hasLiveMic ? 0.055 : 0.022;

    for (let i = 0; i < BAR_COUNT; i++) {
      const angle = (i / BAR_COUNT) * Math.PI * 2 - Math.PI / 2;

      let target = 0.08 + 0.05 * Math.sin(orb.phase + i * 0.45);
      if (speaking) {
        // Smooth vibrant music-player spectrum ripple when ADAM speaks
        const harmonic =
          Math.abs(Math.sin(orb.phase * 1.4 + i * 0.28)) * 0.55 +
          Math.abs(Math.cos(orb.phase * 0.9 - i * 0.42)) * 0.35;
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

  function renderRadialWaves() {
    const activeDirNow = currentMode === "translator" ? activeDirection : "toRu";
    radialOrbs.forEach((orb) => drawOrbWaves(orb, orb.dir === activeDirNow));
    requestAnimationFrame(renderRadialWaves);
  }

  // Wire the blue/red circles to the hooks above (translator-orbs.js).
  translatorOrbs = window.ADAMTranslatorOrbs || null;
  if (translatorOrbs) {
    translatorOrbs.init({
      onPressStart: beginTranslatorPress,
      onRelease: finishTranslatorPress,
      onCancel: cancelTranslatorPress,
    });
    translatorOrbs.setDirection(activeDirection);
    translatorOrbs.setPhase("idle");
  }
  updateTranslatorDirectionUI({ resetText: false });

  window.addEventListener("resize", resizeRadialCanvases);
  window.addEventListener("beforeunload", () => stopSession(true));
  loadSettings();
  resizeRadialCanvases();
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
