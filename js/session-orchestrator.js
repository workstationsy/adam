/* ==========================================================================
   ADAM — Session Orchestrator (js/session-orchestrator.js)
   Owns mode switching, the Gemini Live session state machine, transcript
   routing, translator press/hold state and UI wiring for the active session.
   Mic/VAD lifecycle is delegated to js/vad-controller.js.
   ========================================================================== */

(function (global) {
  "use strict";

  // Gemini Live prebuilt voices. Charon (deep, composed male) is the closest
  // available voice to J.A.R.V.I.S. Blue translator orb = male, red = female.
  const VOICES = {
    brain: "Charon",
    translatorBlue: "Orus",
    translatorRed: "Kore",
  };

  function create(deps) {
    const brain = deps.brain;
    const cfg = deps.cfg;
    const settingsStore = deps.settingsStore;
    const ui = deps.ui;
    const playback = deps.playback;
    const audioUnlock = deps.audioUnlock;
    const vad = deps.vad;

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
    let holdActive = false;
    let holdAwaitingReply = false;
    let holdReplyTimer = null;
    let holdSendTimer = null;
    let sessionGeneration = 0;
    let sessionStarting = false;
    let liveSessionMode = null;
    let liveSessionDirection = null;
    let liveSessionSettingsKey = null;
    let liveClient = null;
    let currentInputBuffer = "";
    let currentOutputBuffer = "";
    let currentTurnSourceState = "unknown";
    let assistantTurnActive = false;

    const setStatus = (pill, hud) => ui.setStatus(pill, hud);
    const showToast = (message) => ui.showToast(message);
    const isAiSpeaking = () => playback.isSpeaking();

    function setBrainText(text, dir = "ltr") {
      if (!brainAiText) return;
      brainAiText.textContent = text;
      brainAiText.setAttribute("dir", dir);
    }

    function recordHistory(data) {
      const log = global.ADAMHistoryLog;
      if (log && typeof log.record === "function") log.record(data);
    }

    // -----------------------------------------------------------------------
    // Playback / audio unlock hooks (wired by app.js)
    // -----------------------------------------------------------------------
    function handlePlaybackStart() {
      document.body.classList.add("is-speaking");
      if (translatorOrbs && currentMode === "translator") {
        translatorOrbs.setPhase("speaking");
      }
      setStatus(
        currentMode === "brain" ? brain.getStatus("speaking") : "SPEAKING TRANSLATION...",
        "SPEAKING"
      );
    }

    function handlePlaybackStop() {
      vad.delayMicResume(220);
      document.body.classList.remove("is-speaking");
      if (isListening) {
        if (translatorOrbs && currentMode === "translator") {
          translatorOrbs.setPhase("idle");
        }
        setStatus(
          currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
          "LIVE"
        );
      }
    }

    function handlePlaybackClear() {
      document.body.classList.remove("is-speaking");
      if (translatorOrbs && currentMode === "translator") {
        translatorOrbs.setPhase("idle");
      }
    }

    // Barge-in: user started speaking while AI audio was playing. Flush the
    // 24 kHz PCM queue, tell the Live session to stop generating, and snap the
    // radial visualizer back to the live-listening state immediately.
    function handleBargeIn() {
      if (!isListening) return;
      assistantTurnActive = false;
      holdAwaitingReply = false;
      clearHoldReplyTimer();
      currentOutputBuffer = "";
      currentTurnSourceState = "unknown";
      playback.bargeIn();
      if (liveClient && liveClient.isReady) liveClient.sendInterrupt();
      document.body.classList.remove("is-speaking");
      if (radial) radial.bargeIn();
      setStatus(
        currentMode === "brain" ? brain.getStatus("hearing") : "HEARING YOU...",
        "HEARING"
      );
    }

    function handleAudioResumed() {
      if (isListening && liveClient && liveClient.isReady && !isAiSpeaking()) {
        setStatus(
          currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
          "LIVE"
        );
      }
    }

    // -----------------------------------------------------------------------
    // Translator Direction
    // -----------------------------------------------------------------------
    function getTranslatorListeningStatus() {
      return activeDirection === "toEn"
        ? "LISTENING • RU → EN"
        : "LISTENING • AR/EN → RU";
    }

    function updateTranslatorDirectionUI({ resetText = false } = {}) {
      const dir = cfg.DIRECTIONS[activeDirection];
      dirChips.forEach((chip) => {
        chip.classList.toggle("active", chip.dataset.dir === activeDirection);
      });
      if (translatorCard) {
        translatorCard.classList.toggle("dir-to-en", activeDirection === "toEn");
      }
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
      // Fast reconnect fallback: keep the mic capture pipeline alive and only
      // replace the Live WebSocket when context reuse is not possible.
      brain.suppressGreeting();
      stopSession(true, { keepMic: true });
      startSession({ isAutoBoot: false });
    }

    function getSessionSettingsKey() {
      const settings = settingsStore.getSettings();
      return `${settings.apiKey || ""}|${settings.model || ""}|${settings.pauseMs || ""}`;
    }

    function getUnifiedSessionTools() {
      const seen = new Set();
      const declarations = [];
      const groups = [];
      if (typeof brain.getTools === "function") groups.push(...brain.getTools());
      if (cfg.TOOLS) groups.push(...cfg.TOOLS);
      for (const group of groups) {
        const list = group && Array.isArray(group.functionDeclarations)
          ? group.functionDeclarations
          : [];
        for (const decl of list) {
          if (!decl || !decl.name || seen.has(decl.name)) continue;
          seen.add(decl.name);
          declarations.push(decl);
        }
      }
      return declarations.length ? [{ functionDeclarations: declarations }] : null;
    }

    function buildSessionContextUpdate() {
      const isBrain = currentMode === "brain";
      const label = isBrain
        ? "ADAM BRAIN"
        : `LIVE TRANSLATOR ${cfg.DIRECTIONS[activeDirection].name}`;
      const instruction = isBrain
        ? brain.getSystemInstruction()
        : cfg.buildSystemInstruction(activeDirection);
      return [
        `[ADAM INTERNAL SESSION UPDATE — switch to ${label}]`,
        "The active persona and instructions have changed. Discard all previous persona, direction, language-lock and response rules. For every future turn follow ONLY the updated instructions below. Do not reply or acknowledge this update; stay silent until the next user input.",
        "",
        instruction,
      ].join("\n");
    }

    // Reuses the ready WebSocket and swaps persona/direction instructions via
    // a lightweight silent context update. Returns false when the active
    // session cannot be updated and a fast reconnect is required.
    function tryUpdateLiveSessionContext() {
      if (!isListening || sessionStarting || !liveClient) return false;
      if (typeof liveClient.isConnected === "function" && !liveClient.isConnected()) {
        return false;
      }
      if (typeof liveClient.updateContext !== "function") return false;
      if (liveSessionSettingsKey !== getSessionSettingsKey()) return false;
      if (!liveClient.updateContext(buildSessionContextUpdate())) return false;

      liveSessionMode = currentMode;
      liveSessionDirection = currentMode === "translator" ? activeDirection : null;
      assistantTurnActive = false;
      holdAwaitingReply = false;
      clearHoldReplyTimer();
      clearHoldSendTimer();
      currentInputBuffer = "";
      currentOutputBuffer = "";
      currentTurnSourceState = "unknown";

      if (isAiSpeaking()) liveClient.sendInterrupt();
      playback.bargeIn();
      vad.interruptTurn();
      document.body.classList.remove("is-speaking");
      if (translatorOrbs) {
        if (currentMode === "translator") translatorOrbs.setDirection(activeDirection);
        translatorOrbs.setPhase("idle");
      }
      setStatus(
        currentMode === "brain" ? brain.getStatus("listening") : getTranslatorListeningStatus(),
        "LIVE"
      );
      return true;
    }

    function syncLiveSessionContext() {
      if (tryUpdateLiveSessionContext()) return true;
      restartSessionForDirection();
      return false;
    }

    // -----------------------------------------------------------------------
    // Mode Switching (Brain Focus <-> Live Translator)
    // -----------------------------------------------------------------------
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
        const lightText = mode === "translator" ? "TRANSLATOR" : "BRAIN";
        brandNameText.textContent = mode === "translator" ? "LIVE " : "ADAM ";
        const light = document.createElement("span");
        light.className = "brand-light";
        light.textContent = lightText;
        brandNameText.appendChild(light);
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
        syncLiveSessionContext();
      }
    }

    // -----------------------------------------------------------------------
    // Start / Stop Live Session (Auto-Connect + Greeting)
    // -----------------------------------------------------------------------
    async function startSession({ isAutoBoot = false } = {}) {
      if (isListening || sessionStarting) return;

      const settings = settingsStore.getSettings();

      if (!settings.apiKey) {
        setStatus("TAP NAME TOP-LEFT FOR API KEY", "STANDBY");
        setBrainText("Tap ADAM BRAIN (top-left) to enter your Gemini API key.");
        return;
      }

      global.ADAMUsage.recordSessionStart();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus("HTTPS REQUIRED FOR MIC", "OFFLINE");
        setBrainText("Open over HTTPS or localhost to enable live voice.");
        return;
      }

      sessionStarting = true;
      const generation = ++sessionGeneration;
      const sessionMode = currentMode;
      const sessionDir = sessionMode === "translator" ? activeDirection : null;
      liveSessionMode = sessionMode;
      liveSessionDirection = sessionDir;

      playback.ensureContext();

      try {
        if (!vad.hasPipeline()) {
          if (!(sessionMode === "translator" && (pressCandidate || holdActive))) {
            setStatus("LISTENING INITIALIZATION...", "MIC INIT");
          }
          try {
            const created = await vad.ensurePipeline({
              isCancelled: () => generation !== sessionGeneration,
            });
            if (!created) return;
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
        }

        if (generation !== sessionGeneration) return;
        awaitingUserUnlock = false;

        const isBrain = sessionMode === "brain";
        const systemInstruction = isBrain
          ? brain.getSystemInstruction()
          : cfg.buildSystemInstruction(sessionDir);
        const tools = getUnifiedSessionTools();
        let sessionError = null;

        if (!global.ADAMSessionGuard.isLiveClientAvailable()) {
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

        const voiceName =
          sessionMode === "brain"
            ? VOICES.brain
            : sessionDir === "toEn"
              ? VOICES.translatorRed
              : VOICES.translatorBlue;

        liveClient = new global.GeminiLiveClient({
          apiKey: settings.apiKey,
          model: settings.model,
          voiceName,
          silenceDurationMs: settings.pauseMs,
          systemInstruction,
          tools,
          thinkingBudget: isBrain ? null : 0,
          onSetupComplete: () => {
            if (generation !== sessionGeneration) return;
            audioUnlock.resumeAudioContexts();
            const view = global.ADAMSessionGuard.getSetupAudioView(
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
            const latencyMs = vad.consumeResponseLatency();
            if (latencyMs !== null) ui.setLatency(`// ${latencyMs}ms`);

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
                activeDirection === "toRu"
                  ? /[\u0600-\u06FF]/.test(clean)
                    ? "AR"
                    : "EN"
                  : "RU";
              if (sourceText) {
                sourceText.textContent = clean;
                sourceText.setAttribute("dir", cfg.detectTextDir(clean));
              }
              if (sourceLangTag) sourceLangTag.textContent = srcCode;
              if (sourceLangLabel) {
                sourceLangLabel.textContent = `${dir.sourceLabel} · DETECTED`;
              }
            }
          },
          onOutputTranscript: (chunk) => {
            if (generation !== sessionGeneration) return;
            if (currentMode === "translator" && holdActive) return;
            if (currentMode === "translator" && currentTurnSourceState === "wrong") return;
            holdAwaitingReply = false;
            clearTimeout(holdReplyTimer);
            assistantTurnActive = true;
            vad.noteAssistantResponse();
            const latencyMs = vad.consumeResponseLatency();
            if (latencyMs !== null) ui.setLatency(`// ${latencyMs}ms`);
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
            vad.noteAssistantResponse();
            const latencyMs = vad.consumeResponseLatency();
            if (latencyMs !== null) ui.setLatency(`// ${latencyMs}ms`);
            playback.enqueue(base64Pcm);
          },
          onInterrupted: () => {
            if (generation !== sessionGeneration) return;
            assistantTurnActive = false;
            holdAwaitingReply = false;
            clearTimeout(holdReplyTimer);
            vad.interruptTurn();
            playback.clear();
          },
          onTurnComplete: () => {
            if (generation !== sessionGeneration) return;
            const turnSource = currentInputBuffer.trim();
            const turnOutput = cfg.stripThinkingNoise(currentOutputBuffer);
            if (
              turnSource &&
              turnOutput &&
              !(currentMode === "translator" && currentTurnSourceState === "wrong")
            ) {
              recordHistory({
                kind: currentMode === "brain" ? "brain" : "translation",
                direction: currentMode === "translator" ? activeDirection : null,
                source: turnSource,
                target: turnOutput,
              });
            }
            assistantTurnActive = false;
            holdAwaitingReply = false;
            clearTimeout(holdReplyTimer);
            vad.endTurn();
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
              const detail = global.ADAMSessionGuard.buildCloseDetail(info, sessionError);
              stopSession(true);
              setStatus(`DISCONNECTED (${info.code})`, "OFFLINE");
              setBrainText(detail);
            }
          },
        });

        const connectError = global.ADAMSessionGuard.safeConnect(liveClient);
        if (connectError) {
          console.error("[ADAM] Failed to connect:", connectError);
          setStatus("CONNECTION FAILED", "ERROR");
          setBrainText(connectError.message || "Connection error.");
          stopSession(true);
          return;
        }

        isListening = true;
        liveSessionMode = sessionMode;
        liveSessionSettingsKey = getSessionSettingsKey();
        document.body.classList.add("is-listening");
      } finally {
        if (generation === sessionGeneration) sessionStarting = false;
      }
    }

    function stopSession(silent = false, options = {}) {
      const keepMic = options.keepMic === true;
      sessionGeneration += 1;
      sessionStarting = false;
      liveSessionMode = null;
      liveSessionDirection = null;
      liveSessionSettingsKey = null;
      global.ADAMUsage.recordSessionEnd();
      isListening = false;
      vad.resetForStop();
      assistantTurnActive = false;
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
      if (!keepMic) vad.teardown();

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

    // -----------------------------------------------------------------------
    // VAD callbacks
    // -----------------------------------------------------------------------
    function handleSpeechStart() {
      currentInputBuffer = "";
      currentOutputBuffer = "";
      currentTurnSourceState = "unknown";
      setStatus(
        currentMode === "brain" ? brain.getStatus("hearing") : "HEARING YOU...",
        "HEARING"
      );
    }

    function handleSpeechEnd() {
      setStatus(
        currentMode === "brain" ? brain.getStatus("thinking") : "TRANSLATING...",
        "PROCESSING"
      );
    }

    // -----------------------------------------------------------------------
    // Translator Press & Hold (push-to-talk)
    // -----------------------------------------------------------------------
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
      vad.clearPressBuffer();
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
      // capture speech from its first moment. When already live, do NOT
      // switch direction or touch the session yet — that happens atomically
      // on release.
      if (!isListening && !sessionStarting) {
        setTranslatorDirection(targetDir);
        if (hasApiKey()) startSession({ isAutoBoot: false });
      }

      pressCandidate = true;
      pressDir = targetDir;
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
      vad.resetForHold();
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
      const chunks = vad.getPressChunks();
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
          const reused = syncLiveSessionContext();
          if (translatorOrbs) translatorOrbs.setPhase("idle");
          if (!reused) setStatus("CONNECTING...", "CONNECTING");
        } else {
          startSession({ isAutoBoot: false });
          if (translatorOrbs) translatorOrbs.setPhase("idle");
          setStatus("CONNECTING...", "CONNECTING");
        }
        return;
      }

      // Hold release → replay the buffered utterance once, in targetDir.
      setTranslatorDirection(targetDir);
      const payload = cfg.buildHoldPayload(chunks);

      if (!payload.speechDetected) {
        if (switching) {
          if (isListening || sessionStarting) {
            if (!syncLiveSessionContext()) {
              setStatus("CONNECTING...", "CONNECTING");
            }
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
          syncLiveSessionContext();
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

    // -----------------------------------------------------------------------
    // Init / Public hooks
    // -----------------------------------------------------------------------
    function init() {
      if (backToBrainBtn) {
        backToBrainBtn.addEventListener("click", () => setMode("brain"));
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

      translatorOrbs = global.ADAMTranslatorOrbs || null;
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

      global.addEventListener("resize", () => {
        if (radial) radial.resize();
      });
      global.addEventListener("beforeunload", () => stopSession(true));

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          settingsStore.closeSettings();
          ui.closeAgents();
        }
      });
    }

    function setRadial(value) {
      radial = value;
    }

    function handleSettingsSaved() {
      if (!isListening && settingsStore.getSettings().apiKey) {
        brain.resetSession();
        startSession({ isAutoBoot: false });
      }
    }

    return {
      init,
      setRadial,
      startSession,
      setMode,
      handleSettingsSaved,
      handlePlaybackStart,
      handlePlaybackStop,
      handlePlaybackClear,
      handleBargeIn,
      handleAudioResumed,
      handleSpeechStart,
      handleSpeechEnd,
      isListening: () => isListening,
      isPressBuffering: () => pressCandidate || holdActive,
      isAssistantTurnActive: () => assistantTurnActive,
      isHoldAwaitingReply: () => holdAwaitingReply,
      getLiveClient: () => liveClient,
      getActiveRadialDirection: () => (currentMode === "translator" ? activeDirection : "toRu"),
    };
  }

  global.ADAMSessionOrchestrator = { create };
})(window);
