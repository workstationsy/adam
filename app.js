/* ==========================================================================
   ADAM — App Bootstrap (app.js)
   Thin wiring layer: creates playback, audio unlock, VAD controller and
   session orchestrator, then connects settings/UI/radial modules.
   Feature logic lives in js/*.js — keep this file small.
   ========================================================================== */

(() => {
  "use strict";

  const brain = window.ADAMBrain;
  const cfg = window.ADAMTranslatorConfig;
  const settingsStore = window.ADAMSettings;
  const ui = window.ADAMUI;

  let orchestrator = null;
  let vad = null;
  let radial = null;

  // 24 kHz PCM playback queue
  const playback = window.ADAMAudioPlayback.create({
    onStartSpeaking() {
      if (orchestrator) orchestrator.handlePlaybackStart();
    },
    onStopSpeaking() {
      if (orchestrator) orchestrator.handlePlaybackStop();
    },
    onClear() {
      if (orchestrator) orchestrator.handlePlaybackClear();
    },
  });

  const audioUnlock = window.ADAMAudioUnlock.create({
    getContexts: () => [vad ? vad.getContext() : null, playback.getContext()],
    onResumed: () => {
      if (orchestrator) orchestrator.handleAudioResumed();
    },
  });

  vad = window.ADAMVadController.create({
    cfg,
    audioUnlock,
    getPauseMs: () => settingsStore.getSettings().pauseMs,
    isListening: () => !!(orchestrator && orchestrator.isListening()),
    isPressBuffering: () => !!(orchestrator && orchestrator.isPressBuffering()),
    isAssistantTurnActive: () => !!(orchestrator && orchestrator.isAssistantTurnActive()),
    isAiSpeaking: () => playback.isSpeaking(),
    isHoldAwaitingReply: () => !!(orchestrator && orchestrator.isHoldAwaitingReply()),
    getLiveClient: () => (orchestrator ? orchestrator.getLiveClient() : null),
    onSpeechStart: () => {
      if (orchestrator) orchestrator.handleSpeechStart();
    },
    onSpeechEnd: () => {
      if (orchestrator) orchestrator.handleSpeechEnd();
    },
    onBargeIn: () => {
      if (orchestrator) orchestrator.handleBargeIn();
    },
  });

  orchestrator = window.ADAMSessionOrchestrator.create({
    brain,
    cfg,
    settingsStore,
    ui,
    playback,
    audioUnlock,
    vad,
  });

  radial = window.ADAMRadialWaves.create({
    getAnalyser: () => vad.getAnalyser(),
    getFreqData: () => vad.getFreqData(),
    isListening: () => orchestrator.isListening(),
    isSpeaking: () => playback.isSpeaking(),
    getActiveDir: () => orchestrator.getActiveRadialDirection(),
  });
  orchestrator.setRadial(radial);

  window.ADAMSettings.init({
    onSaved() {
      orchestrator.handleSettingsSaved();
    },
  });

  ui.init({
    onAgentSelect(mode) {
      orchestrator.setMode(mode);
    },
  });

  orchestrator.init();

  settingsStore.loadSettings();
  radial.start();

  window.addEventListener("load", () => {
    orchestrator.startSession({ isAutoBoot: true });
  });
})();
