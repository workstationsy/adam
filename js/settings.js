/* ==========================================================================
   ADAM — Settings Store & Modal (js/settings.js)
   API key / model / VAD pause persistence (localStorage only) and the modal.
   ========================================================================== */

(function (global) {
  "use strict";

  const KEYS = {
    API: "adam_gemini_api_key",
    MODEL: "adam_gemini_model",
    PAUSE: "adam_vad_pause_ms",
  };
  const DEFAULT_MODEL = "models/gemini-2.5-flash-native-audio-preview-12-2025";
  const VALID_MODELS = [
    "models/gemini-2.5-flash-native-audio-preview-12-2025",
    "models/gemini-live-1",
    "models/gemini-live-duplex-1",
  ];

  let onSaved = () => {};

  function $(id) {
    return document.getElementById(id);
  }

  function getSettings() {
    let model = (localStorage.getItem(KEYS.MODEL) || DEFAULT_MODEL).trim();
    if (!model.startsWith("models/") || !VALID_MODELS.includes(model)) {
      model = DEFAULT_MODEL;
      localStorage.setItem(KEYS.MODEL, model);
    }
    return {
      apiKey: (localStorage.getItem(KEYS.API) || "").trim(),
      model,
      pauseMs: Number(localStorage.getItem(KEYS.PAUSE) || 550),
    };
  }

  function loadSettings() {
    const s = getSettings();
    const apiKeyInput = $("apiKeyInput");
    const modelInput = $("modelInput");
    const pauseSlider = $("pauseSlider");
    const pauseValue = $("pauseValue");
    if (apiKeyInput) apiKeyInput.value = s.apiKey;
    if (modelInput) modelInput.value = s.model;
    if (pauseSlider) pauseSlider.value = String(s.pauseMs);
    if (pauseValue) pauseValue.textContent = String(s.pauseMs);
  }

  function openSettings() {
    loadSettings();
    const modal = $("settingsModal");
    if (modal) modal.hidden = false;
  }

  function closeSettings() {
    const modal = $("settingsModal");
    if (modal) modal.hidden = true;
  }

  function saveSettings() {
    const apiKeyInput = $("apiKeyInput");
    const keyCheck = global.ADAMSessionGuard.validateApiKey(
      apiKeyInput ? apiKeyInput.value : ""
    );
    if (!keyCheck.ok) {
      global.ADAMUI.showToast("Enter your Google AI Studio API key first.");
      if (apiKeyInput) apiKeyInput.focus();
      return;
    }
    localStorage.setItem(KEYS.API, keyCheck.key);

    const modelInput = $("modelInput");
    if (modelInput) {
      localStorage.setItem(KEYS.MODEL, modelInput.value.trim() || DEFAULT_MODEL);
    }
    const pauseSlider = $("pauseSlider");
    if (pauseSlider) localStorage.setItem(KEYS.PAUSE, pauseSlider.value);

    closeSettings();
    global.ADAMUI.showToast("Settings saved locally.");
    if (typeof onSaved === "function") onSaved();
  }

  async function forceResetApp() {
    const confirmed = global.confirm(
      "Force reset ADAM?\n\nThis clears app caches, the service worker, usage/settings data and IndexedDB. Your API key is kept. The page will reload."
    );
    if (!confirmed) return;

    try {
      const kept = {};
      const apiKey = localStorage.getItem(KEYS.API);
      if (apiKey !== null) kept[KEYS.API] = apiKey;
      localStorage.clear();
      Object.keys(kept).forEach((key) => localStorage.setItem(key, kept[key]));
      sessionStorage.clear();
    } catch (_) {}

    try {
      if (global.caches && typeof global.caches.keys === "function") {
        const keys = await global.caches.keys();
        await Promise.all(keys.map((key) => global.caches.delete(key)));
      }
    } catch (_) {}

    try {
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((reg) => reg.unregister()));
      }
    } catch (_) {}

    try {
      if (global.indexedDB && typeof global.indexedDB.databases === "function") {
        const dbs = await global.indexedDB.databases();
        dbs.forEach((db) => {
          if (db && db.name) global.indexedDB.deleteDatabase(db.name);
        });
      }
    } catch (_) {}

    global.location.reload();
  }

  function init(options = {}) {
    onSaved = options.onSaved || (() => {});

    const brandBtn = $("brandSettingsBtn");
    if (brandBtn) brandBtn.addEventListener("click", openSettings);

    const closeBtn = $("closeSettingsBtn");
    if (closeBtn) closeBtn.addEventListener("click", closeSettings);

    const saveBtn = $("saveSettingsBtn");
    if (saveBtn) saveBtn.addEventListener("click", saveSettings);

    const forceResetBtn = $("forceResetBtn");
    if (forceResetBtn) forceResetBtn.addEventListener("click", forceResetApp);

    const pauseSlider = $("pauseSlider");
    const pauseValue = $("pauseValue");
    if (pauseSlider && pauseValue) {
      pauseSlider.addEventListener("input", () => {
        pauseValue.textContent = pauseSlider.value;
      });
    }

    const modal = $("settingsModal");
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeSettings();
      });
    }
  }

  global.ADAMSettings = {
    KEYS,
    DEFAULT_MODEL,
    VALID_MODELS,
    init,
    getSettings,
    loadSettings,
    openSettings,
    closeSettings,
    saveSettings,
  };
})(window);
