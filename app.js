/* ==========================================================================
   ADAM — App Orchestrator (app.js)
   Wires mode switching, Gemini Live sessions, VAD, push-to-talk and modules.
   Feature logic lives in js/*.js — keep this file small.
   ========================================================================== */

(() => {
  "use strict";

  const brain = window.ADAMBrain;
  const cfg = window.ADAMTranslatorConfig;
  const settingsStore = window.ADAMSettings;
  const ui = window.ADAMUI;

  const $ = (id) => document.getElementById(id);
  const orbBlue = $("orbBlue");
  const brandNameText = $("brandNameText");
  const translatorCard = $("translatorCard");
  const backToBrainBtn = $("backToBrainBtn");
  const dirChips = document.querySelectorAll(".dir-chip");
  const sourceLangLabel = $("sourceLangLabel");
  const sourceLangTag = $("sourceLangTag");
  const sourceText = $("sourceText");
  const targetLangLabel = $("targetLangLabel");
  const targetLangTag = $("targetLangTag");
  const targetText = $("targetText");
  const brainUserText = $("brainUserText");
  const brainAiText = $("brainAiText");

  // Runtime state
  let currentMode = "brain"; // "brain" | "translator"
  let isListening = false;
  let awaitingUserUnlock = false;
  let activeDirection = "toRu"; // "toRu" (blue) | "toEn" (red)
  let translatorOrbs = null;
  let radial = null;
  let pressCandidate = false;
  let pressDir = null;
  let pressChunks = [];
  let holdActive = false;
  let holdAwaitingReply = false;
  let holdReplyTimer = null;
  let holdSendTimer = null;
  let sessionGeneration = 0;
  let sessionStarting = false;
  let liveSessionDirection = null;
  let audioContext = null;
  let micStream = null;
  let sourceNode = null;
  let muteGain = null;
  let analyserNode = null;
  let scriptNode = null;
  let liveClient = null;
  let freqData = null;
  let isUserSpeaking = false;
  let lastSpeechAt = 0;
  let speechEndedAt = 0;
  let waitingFirstResponse = false;
  let currentInputBuffer = "";
  let currentOutputBuffer = "";
  let currentTurnSourceState = "unknown";
  let assistantTurnActive = false;
  let micResumeAt = 0;

  const setStatus = (pill, hud) => ui.setStatus(pill, hud);
  const showToast = (message) => ui.showToast(message);

  function setBrainText(text, dir = "ltr") {
    if (!brainAiText) return;
    brainAiText.textContent = text;
    brainAiText.setAttribute("dir", dir);
  }

  // 24 kHz PCM playback queue
  const playback = window.ADAMAudioPlayback.create({
    onStartSpeaking() {
      document.body.classList.add("is-speaking");
      if (translatorOrbs && currentMode === "translator") translatorOrbs.setPhase("speaking");
      setStatus(
        currentMode === "brain" ? brain.getStatus("speaking") : "SPEAKING TRANSLATION...",
        "SPEAKING"
      );
    },
    onStopSpeaking() {
      micResumeAt = Date.now() + 220;
      document.body.classList.remove("is-speaking");
      if (isListening) {
        if (translatorOrbs && currentMode === "translator") translatorOrbs.setPhase("idle");
        setStatus(
          currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
          "LIVE"
        );
      }
    },
    onClear() {
      document.body.classList.remove("is-speaking");
      if (translatorOrbs && currentMode === "translator") translatorOrbs.setPhase("idle");
    },
  });

  const isAiSpeaking = () => playback.isSpeaking();

  const audioUnlock = window.ADAMAudioUnlock.create({
    getContexts: () => [audioContext, playback.getContext()],
    onResumed: () => {
      if (isListening && liveClient && liveClient.isReady && !isAiSpeaking()) {
        setStatus(
          currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
          "LIVE"
        );
      }
    },
  });

  // -------------------------------------------------------------------------
  // Translator Direction
  // -------------------------------------------------------------------------
  function getTranslatorListeningStatus() {
    return activeDirection === "toEn" ? "LISTENING • RU → EN" : "LISTENING • AR/EN → RU";
  }

  function updateTranslatorDirectionUI({ resetText = false } = {}) {
    const dir = cfg.DIRECTIONS[activeDirection];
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
    const next = cfg.DIRECTIONS[direction] ? direction : "toRu";
    const changed = next !== activeDirection;
    activeDirection = next;
    if (translatorOrbs) translatorOrbs.setDirection(activeDirection);
    updateTranslatorDirectionUI({ resetText: changed });
    if (changed) {
      currentInputBuffer = "";
      currentOutputBuffer = "";
      currentTurnSourceState = "unknown";
    }
  }

  function restartSessionForDirection() {
    brain.suppressGreeting();
    // Keep the mic capture pipeline alive across direction switches: only the
    // Live WebSocket/session is replaced. This avoids re-acquiring the mic and
    // recreating AudioContexts on every switch (which glitches mobile audio).
    stopSession(true, { keepMic: true });
    startSession({ isAutoBoot: false });
  }

  // -------------------------------------------------------------------------
  // Mode Switching (Brain Focus <-> Live Translator)
  // -------------------------------------------------------------------------
  function setMode(mode) {
    if (mode === currentMode) return;
    if (pressCandidate || holdActive) {
      resetHoldState();
      if (translatorOrbs) translatorOrbs.setPhase("idle");
    }
    currentMode = mode;
    document.body.classList.toggle("mode-brain", mode === "brain");
    document.body.classList.toggle("mode-translator", mode === "translator");

    document.querySelectorAll("[data-agent]").forEach((btn) => {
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

    if (radial) radial.resize();

    if (isListening || sessionStarting) {
      brain.suppressGreeting();
      stopSession(true, { keepMic: true });
      startSession({ isAutoBoot: false });
    }
  }

  if (backToBrainBtn) {
    backToBrainBtn.addEventListener("click", () => setMode("brain"));
  }

  // -------------------------------------------------------------------------
  // Microphone Capture Pipeline (persists across direction switches)
  // -------------------------------------------------------------------------
  function hasMicPipeline() {
    return !!(micStream && audioContext && audioContext.state !== "closed" && scriptNode);
  }

  function teardownMicPipeline() {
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
    if (!isListening) return;
    const input = event.inputBuffer.getChannelData(0);

    // Press candidate or confirmed hold: buffer locally and never stream to the
    // live session. Tap releases discard this buffer; hold releases replay it.
    if (pressCandidate || holdActive) {
      if (audioContext && window.adamAudioUtils) {
        let pressSum = 0;
        for (let i = 0; i < input.length; i++) pressSum += input[i] * input[i];
        pressChunks.push({
          b64: window.adamAudioUtils.float32ToPcm16Base64(input, audioContext.sampleRate),
          rms: Math.sqrt(pressSum / input.length),
        });
      }
      return;
    }

    if (assistantTurnActive || isAiSpeaking() || holdAwaitingReply || Date.now() < micResumeAt) {
      return;
    }

    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const rms = Math.sqrt(sum / input.length);
    const now = Date.now();

    if (rms > cfg.SPEECH_RMS_THRESHOLD) {
      if (!isUserSpeaking) {
        isUserSpeaking = true;
        currentInputBuffer = "";
        currentOutputBuffer = "";
        currentTurnSourceState = "unknown";
        setStatus(
          currentMode === "brain" ? brain.getStatus("hearing") : "HEARING YOU...",
          "HEARING"
        );
      }
      lastSpeechAt = now;
    } else if (isUserSpeaking && now - lastSpeechAt > settingsStore.getSettings().pauseMs) {
      isUserSpeaking = false;
      speechEndedAt = now;
      waitingFirstResponse = true;
      setStatus(
        currentMode === "brain" ? brain.getStatus("thinking") : "TRANSLATING...",
        "PROCESSING"
      );
    }

    if (liveClient && liveClient.isReady && window.adamAudioUtils) {
      const base64Pcm = window.adamAudioUtils.float32ToPcm16Base64(
        input,
        audioContext.sampleRate
      );
      liveClient.sendAudioChunk(base64Pcm);
    }
  }

  function createMicPipeline(stream) {
    micStream = stream;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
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

  // -------------------------------------------------------------------------
  // Start / Stop Live Session (Auto-Connect + Greeting)
  // -------------------------------------------------------------------------
  async function startSession({ isAutoBoot = false } = {}) {
    if (isListening || sessionStarting) return;

    const settings = settingsStore.getSettings();

    if (!settings.apiKey) {
      setStatus("TAP NAME TOP-LEFT FOR API KEY", "STANDBY");
      setBrainText("Tap ADAM BRAIN (top-left) to enter your Gemini API key.");
      return;
    }

    window.ADAMUsage.recordSessionStart();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("HTTPS REQUIRED FOR MIC", "OFFLINE");
      setBrainText("Open over HTTPS or localhost to enable live voice.");
      return;
    }

    sessionStarting = true;
    const generation = ++sessionGeneration;
    const sessionMode = currentMode;
    const sessionDir = sessionMode === "translator" ? activeDirection : null;
    liveSessionDirection = sessionDir;

    playback.ensureContext();

    let acquiredStream = null;
    try {
      if (!hasMicPipeline()) {
        teardownMicPipeline();
        if (!(sessionMode === "translator" && (pressCandidate || holdActive))) {
          setStatus("LISTENING INITIALIZATION...", "MIC INIT");
        }
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } catch (_) {
          if (generation !== sessionGeneration) return;
          sessionStarting = false;
          liveSessionDirection = null;
          awaitingUserUnlock = true;
          setStatus("TAP ANYWHERE TO WAKE ADAM", "STANDBY");
          setBrainText("Tap the orb once to activate microphone & greet ADAM.");
          if (!isAutoBoot) {
            showToast("Microphone permission denied. Check browser settings.");
          }
          return;
        }

        if (generation !== sessionGeneration) {
          acquiredStream.getTracks().forEach((track) => track.stop());
          return;
        }

        createMicPipeline(acquiredStream);
        acquiredStream = null;
      }

      if (generation !== sessionGeneration) return;
      awaitingUserUnlock = false;

      const isBrain = sessionMode === "brain";
      const systemInstruction = isBrain
        ? brain.getSystemInstruction()
        : cfg.buildSystemInstruction(sessionDir);
      const tools = isBrain ? brain.getTools() : cfg.TOOLS;
      let sessionError = null;

      if (!window.ADAMSessionGuard.isLiveClientAvailable()) {
        console.error("[ADAM] GeminiLiveClient failed to load. Check js/gemini-live.js for syntax errors.");
        setStatus("LIVE MODULE FAILED TO LOAD", "ERROR");
        setBrainText("Live audio module failed to load. Hard-refresh the page (Ctrl+F5).");
        stopSession(true);
        return;
      }

      if (!(sessionMode === "translator" && holdActive)) {
        setStatus("CONNECTING TO ADAM...", "CONNECTING");
      }
      if (isBrain) setBrainText("Connecting to primary AI brain...");

      liveClient = new window.GeminiLiveClient({
        apiKey: settings.apiKey,
        model: settings.model,
        silenceDurationMs: settings.pauseMs,
        systemInstruction,
        tools,
        thinkingBudget: isBrain ? null : 0,
        onSetupComplete: () => {
          if (generation !== sessionGeneration) return;
          audioUnlock.resumeAudioContexts();
          const view = window.ADAMSessionGuard.getSetupAudioView(
            audioUnlock.hasSuspendedContext(),
            isBrain ? brain.getStatus("listening") : getTranslatorListeningStatus()
          );
          setStatus(view.pill, view.hud);
          ui.setLatency(view.latency);
          if (view.toast) showToast(view.toast);

          if (!isBrain && translatorOrbs) translatorOrbs.setDirection(activeDirection);

          if (isBrain) {
            const greetingPrompt = brain.getGreetingPrompt();
            if (greetingPrompt) liveClient.sendText(greetingPrompt);
          }
        },
        onToolCall: (functionCalls) => {
          if (generation !== sessionGeneration) return;
          for (const call of functionCalls) {
            if (call.name === "activate_translator_mode") {
              if (liveClient) {
                liveClient.sendToolResponse([
                  { id: call.id, name: call.name, response: { ok: true } },
                ]);
              }
              if (currentMode === "brain") setMode("translator");
              return;
            }
            if (call.name === "terminate_translator_mode") {
              if (liveClient) {
                liveClient.sendToolResponse([
                  { id: call.id, name: call.name, response: { ok: true } },
                ]);
              }
              if (currentMode === "translator" && cfg.isTerminateCommand(currentInputBuffer)) {
                currentInputBuffer = "";
                currentOutputBuffer = "";
                setMode("brain");
              }
              return;
            }
          }
        },
        onInputTranscript: (chunk) => {
          if (generation !== sessionGeneration) return;
          if (currentMode === "translator" && holdActive) return;
          if (waitingFirstResponse && speechEndedAt) {
            ui.setLatency(`// ${Date.now() - speechEndedAt}ms`);
            waitingFirstResponse = false;
          }

          const combinedInput = `${currentInputBuffer}${chunk}`;
          if (currentMode === "brain" && brain.shouldActivateTranslator(combinedInput)) {
            currentInputBuffer = "";
            currentOutputBuffer = "";
            setMode("translator");
            return;
          }
          if (currentMode === "translator" && cfg.isTerminateCommand(combinedInput)) {
            currentInputBuffer = "";
            currentOutputBuffer = "";
            setMode("brain");
            return;
          }

          if (currentMode === "translator" && !cfg.isAllowedLanguageText(chunk)) {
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
              brainUserText.setAttribute("dir", cfg.detectTextDir(clean));
              brainUserText.hidden = !clean;
            }
          } else {
            const dir = cfg.DIRECTIONS[activeDirection];
            const srcState = cfg.classifySourceScript(clean, activeDirection);
            currentTurnSourceState = srcState;
            if (srcState === "wrong") {
              if (sourceText) {
                sourceText.textContent =
                  activeDirection === "toEn"
                    ? "(Ignored — RED mode captures Russian only)"
                    : "(Ignored — BLUE mode captures Arabic/English only)";
                sourceText.setAttribute("dir", "ltr");
              }
              if (sourceLangTag) sourceLangTag.textContent = dir.sourceLabel;
              if (sourceLangLabel) sourceLangLabel.textContent = `${dir.sourceLabel} · ONLY`;
              return;
            }
            const srcCode =
              activeDirection === "toRu" ? (/[\u0600-\u06FF]/.test(clean) ? "AR" : "EN") : "RU";
            if (sourceText) {
              sourceText.textContent = clean;
              sourceText.setAttribute("dir", cfg.detectTextDir(clean));
            }
            if (sourceLangTag) sourceLangTag.textContent = srcCode;
            if (sourceLangLabel) sourceLangLabel.textContent = `${dir.sourceLabel} · DETECTED`;
          }
        },
        onOutputTranscript: (chunk) => {
          if (generation !== sessionGeneration) return;
          if (currentMode === "translator" && holdActive) return;
          if (currentMode === "translator" && currentTurnSourceState === "wrong") return;
          holdAwaitingReply = false;
          clearTimeout(holdReplyTimer);
          assistantTurnActive = true;
          isUserSpeaking = false;
          if (waitingFirstResponse && speechEndedAt) {
            ui.setLatency(`// ${Date.now() - speechEndedAt}ms`);
            waitingFirstResponse = false;
          }
          currentOutputBuffer += chunk;
          const clean = cfg.stripThinkingNoise(currentOutputBuffer);
          if (!clean) return;

          if (currentMode === "brain") {
            setBrainText(clean, cfg.detectTextDir(clean));
          } else {
            const tgtCode = cfg.DIRECTIONS[activeDirection].targetTag;
            if (targetText) {
              targetText.textContent = clean;
              targetText.setAttribute("dir", cfg.detectTextDir(clean));
            }
            if (targetLangTag) targetLangTag.textContent = tgtCode;
            if (targetLangLabel) targetLangLabel.textContent = `${tgtCode} · IDIOMATIC`;
          }
        },
        onAudioChunk: (base64Pcm) => {
          if (generation !== sessionGeneration) return;
          if (currentMode === "translator" && holdActive) return;
          if (currentMode === "translator" && currentTurnSourceState === "wrong") return;
          holdAwaitingReply = false;
          clearTimeout(holdReplyTimer);
          assistantTurnActive = true;
          isUserSpeaking = false;
          if (waitingFirstResponse && speechEndedAt) {
            ui.setLatency(`// ${Date.now() - speechEndedAt}ms`);
            waitingFirstResponse = false;
          }
          playback.enqueue(base64Pcm);
        },
        onInterrupted: () => {
          if (generation !== sessionGeneration) return;
          assistantTurnActive = false;
          holdAwaitingReply = false;
          clearTimeout(holdReplyTimer);
          micResumeAt = Date.now() + 200;
          playback.clear();
        },
        onTurnComplete: () => {
          if (generation !== sessionGeneration) return;
          assistantTurnActive = false;
          holdAwaitingReply = false;
          clearTimeout(holdReplyTimer);
          isUserSpeaking = false;
          micResumeAt = Date.now() + 200;
          currentInputBuffer = "";
          currentOutputBuffer = "";
          currentTurnSourceState = "unknown";
          if (translatorOrbs && currentMode === "translator" && !holdActive && !isAiSpeaking()) {
            translatorOrbs.setPhase("idle");
          }
          if (!isAiSpeaking() && isListening) {
            setStatus(
              currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
              "LIVE"
            );
          }
        },
        onError: (err) => {
          if (generation !== sessionGeneration) return;
          console.error("[ADAM] Error:", err);
          sessionError = err.message || "Connection error.";
          setStatus("API ERROR — CHECK SETTINGS", "ERROR");
          setBrainText(sessionError);
        },
        onClose: (info) => {
          if (generation !== sessionGeneration) return;
          if (!info.wasManual && isListening) {
            const detail = window.ADAMSessionGuard.buildCloseDetail(info, sessionError);
            stopSession(true);
            setStatus(`DISCONNECTED (${info.code})`, "OFFLINE");
            setBrainText(detail);
          }
        },
      });

      const connectError = window.ADAMSessionGuard.safeConnect(liveClient);
      if (connectError) {
        console.error("[ADAM] Failed to connect:", connectError);
        setStatus("CONNECTION FAILED", "ERROR");
        setBrainText(connectError.message || "Connection error.");
        stopSession(true);
        return;
      }

      isListening = true;
      document.body.classList.add("is-listening");
    } finally {
      if (generation === sessionGeneration) sessionStarting = false;
    }
  }

  function stopSession(silent = false, options = {}) {
    const keepMic = options.keepMic === true;
    sessionGeneration += 1;
    sessionStarting = false;
    liveSessionDirection = null;
    window.ADAMUsage.recordSessionEnd();
    isListening = false;
    isUserSpeaking = false;
    waitingFirstResponse = false;
    assistantTurnActive = false;
    micResumeAt = 0;
    currentInputBuffer = "";
    currentOutputBuffer = "";
    currentTurnSourceState = "unknown";
    resetHoldState();
    document.body.classList.remove("is-listening");
    playback.clear();
    if (translatorOrbs) translatorOrbs.setPhase("idle");

    if (liveClient) {
      liveClient.disconnect();
      liveClient = null;
    }
    if (!keepMic) teardownMicPipeline();

    if (!silent) {
      setStatus("PAUSED — TAP ORB TO RESUME", "STANDBY");
      ui.setLatency("// --");
    }
  }

  function toggleListening() {
    if (isListening) {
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

  // Brain mode: blue orb toggles listening. Translator mode: translator-orbs.js.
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

  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!awaitingUserUnlock || isListening) return;
      if (e.target.closest("#settingsModal") || e.target.closest("#agentsModal")) return;
      if (e.target.closest("#brandSettingsBtn")) return;
      startSession({ isAutoBoot: false });
    },
    { passive: true }
  );

  // -------------------------------------------------------------------------
  // Translator Press & Hold (push-to-talk) hooks
  // -------------------------------------------------------------------------
  function clearHoldReplyTimer() {
    clearTimeout(holdReplyTimer);
    holdReplyTimer = null;
  }

  function clearHoldSendTimer() {
    if (holdSendTimer) {
      clearInterval(holdSendTimer);
      holdSendTimer = null;
    }
  }

  function resetPressCandidate() {
    pressCandidate = false;
    pressDir = null;
    pressChunks = [];
  }

  function resetHoldState() {
    resetPressCandidate();
    holdActive = false;
    holdAwaitingReply = false;
    clearHoldReplyTimer();
    clearHoldSendTimer();
  }

  function hasApiKey() {
    return !!settingsStore.getSettings().apiKey;
  }

  function beginTranslatorPress(dir) {
    if (currentMode !== "translator") return;
    resetPressCandidate();

    const targetDir = dir === "toEn" ? "toEn" : "toRu";
    // Paused: listening starts in this circle's direction so a hold can
    // capture speech from its first moment. When already live, do NOT switch
    // direction or touch the session yet — that happens atomically on release.
    if (!isListening && !sessionStarting) {
      setTranslatorDirection(targetDir);
      if (hasApiKey()) startSession({ isAutoBoot: false });
    }

    pressCandidate = true;
    pressDir = targetDir;
    pressChunks = [];
  }

  function holdTranslatorPress(dir) {
    if (currentMode !== "translator" || !pressCandidate || pressDir !== dir) return;
    holdActive = true;
    holdAwaitingReply = false;
    clearHoldReplyTimer();
    clearHoldSendTimer();
    currentInputBuffer = "";
    currentOutputBuffer = "";
    currentTurnSourceState = "unknown";
    isUserSpeaking = false;
    waitingFirstResponse = false;
    assistantTurnActive = false;
    playback.clear();
    setStatus(
      dir === "toEn"
        ? "HOLD • SPEAK RUSSIAN → ENGLISH"
        : "HOLD • SPEAK ARABIC/ENGLISH → RUSSIAN",
      "RECORDING"
    );
  }

  function finishTranslatorPress(dir, wasHold) {
    if (currentMode !== "translator") {
      resetHoldState();
      return;
    }
    const targetDir = dir === "toEn" ? "toEn" : "toRu";
    const chunks = pressChunks;
    resetPressCandidate();
    holdActive = false;

    const dirChanged = targetDir !== activeDirection;
    const sessionDirMismatch =
      (isListening || sessionStarting) && liveSessionDirection !== targetDir;
    const switching = dirChanged || sessionDirMismatch;

    if (!wasHold) {
      // Tap: keep exactly one circle live. Never stream the tap buffer.
      if (!switching && isListening) {
        if (!isAiSpeaking()) {
          setStatus(getTranslatorListeningStatus(), "LIVE");
          if (translatorOrbs) translatorOrbs.setPhase("idle");
        }
        return;
      }
      if (!switching && sessionStarting) {
        // Already connecting in this direction — leave it alone.
        return;
      }
      setTranslatorDirection(targetDir);
      if (!hasApiKey()) {
        setStatus("TAP NAME TOP-LEFT FOR API KEY", "STANDBY");
        return;
      }
      if (isListening || sessionStarting) {
        restartSessionForDirection();
      } else {
        startSession({ isAutoBoot: false });
      }
      if (translatorOrbs) translatorOrbs.setPhase("idle");
      setStatus("CONNECTING...", "CONNECTING");
      return;
    }

    // Hold release → replay the buffered utterance once, in targetDir.
    setTranslatorDirection(targetDir);
    const payload = cfg.buildHoldPayload(chunks);

    if (!payload.speechDetected) {
      if (switching) {
        if (isListening || sessionStarting) {
          restartSessionForDirection();
          setStatus("CONNECTING...", "CONNECTING");
        } else if (hasApiKey()) {
          startSession({ isAutoBoot: false });
          setStatus("CONNECTING...", "CONNECTING");
        }
      } else if (isListening && !isAiSpeaking()) {
        setStatus(getTranslatorListeningStatus(), "LIVE");
      } else if (!isListening && !sessionStarting) {
        setStatus("STANDBY", "STANDBY");
      }
      showToast("No speech detected — hold, speak, then release.");
      if (translatorOrbs) translatorOrbs.setPhase("idle");
      return;
    }

    if (!isListening && !sessionStarting && !hasApiKey()) {
      setStatus("TAP NAME TOP-LEFT FOR API KEY", "STANDBY");
      if (translatorOrbs) translatorOrbs.setPhase("idle");
      return;
    }

    if (switching || (!isListening && !sessionStarting)) {
      if (isListening || sessionStarting) {
        restartSessionForDirection();
      } else {
        startSession({ isAutoBoot: false });
      }
    }

    currentInputBuffer = "";
    currentOutputBuffer = "";
    currentTurnSourceState = "unknown";
    holdAwaitingReply = true;
    clearHoldReplyTimer();
    if (translatorOrbs) translatorOrbs.setPhase("translating");
    setStatus("TRANSLATING…", "PROCESSING");
    sendChunksWhenReady(payload.audio, true, targetDir);
  }

  function cancelTranslatorPress() {
    resetHoldState();
    if (translatorOrbs) translatorOrbs.setPhase("idle");
    if (currentMode === "translator") {
      if (isListening && !isAiSpeaking()) {
        setStatus(getTranslatorListeningStatus(), "LIVE");
      } else if (sessionStarting) {
        setStatus("CONNECTING...", "CONNECTING");
      }
    }
  }

  function sendChunksWhenReady(chunks, endTurn, expectedDir = activeDirection) {
    const targetDir = expectedDir === "toEn" ? "toEn" : "toRu";
    const trySend = () => {
      if (!liveClient || !liveClient.isReady) return false;
      if (pressCandidate || holdActive) return true; // new press: drop payload
      if (currentMode !== "translator" || activeDirection !== targetDir) return true;
      for (const b64 of chunks) liveClient.sendAudioChunk(b64);
      if (endTurn) {
        holdAwaitingReply = true;
        clearHoldReplyTimer();
        if (translatorOrbs) translatorOrbs.setPhase("translating");
        setStatus("TRANSLATING…", "PROCESSING");
        const waitMs = Math.max(12000, Math.min(120000, chunks.length * 25));
        holdReplyTimer = setTimeout(() => {
          holdAwaitingReply = false;
          if (
            translatorOrbs &&
            currentMode === "translator" &&
            activeDirection === targetDir &&
            !isAiSpeaking()
          ) {
            translatorOrbs.setPhase("idle");
          }
        }, waitMs);
        liveClient.sendAudioStreamEnd();
      }
      return true;
    };

    if (trySend()) return;
    const deadline = Date.now() + 8000;
    clearHoldSendTimer();
    holdSendTimer = setInterval(() => {
      if (trySend() || Date.now() > deadline) {
        clearHoldSendTimer();
        if (Date.now() > deadline) {
          holdAwaitingReply = false;
          clearHoldReplyTimer();
          if (translatorOrbs) translatorOrbs.setPhase("idle");
          setStatus(
            isListening ? getTranslatorListeningStatus() : "STANDBY",
            isListening ? "LIVE" : "STANDBY"
          );
        }
      }
    }, 150);
  }

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------
  window.ADAMSettings.init({
    onSaved() {
      if (!isListening && settingsStore.getSettings().apiKey) {
        brain.resetSession();
        startSession({ isAutoBoot: false });
      }
    },
  });

  ui.init({
    onAgentSelect(mode) {
      setMode(mode);
    },
  });

  radial = window.ADAMRadialWaves.create({
    getAnalyser: () => analyserNode,
    getFreqData: () => freqData,
    isListening: () => isListening,
    isSpeaking: () => playback.isSpeaking(),
    getActiveDir: () => (currentMode === "translator" ? activeDirection : "toRu"),
  });

  translatorOrbs = window.ADAMTranslatorOrbs || null;
  if (translatorOrbs) {
    translatorOrbs.init({
      onPressStart: beginTranslatorPress,
      onHoldStart: holdTranslatorPress,
      onRelease: finishTranslatorPress,
      onCancel: cancelTranslatorPress,
    });
    translatorOrbs.setDirection(activeDirection);
    translatorOrbs.setPhase("idle");
  }
  updateTranslatorDirectionUI({ resetText: false });

  window.addEventListener("resize", () => radial.resize());
  window.addEventListener("beforeunload", () => stopSession(true));

  settingsStore.loadSettings();
  radial.start();

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      settingsStore.closeSettings();
      ui.closeAgents();
    }
  });

  window.addEventListener("load", () => {
    startSession({ isAutoBoot: true });
  });
})();
