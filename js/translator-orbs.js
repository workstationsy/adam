/* ==========================================================================
   ADAM — Translator Orbs (translator-orbs.js)
   Turns the two Translator-mode circles into real buttons:
   • BLUE (AR / EN → RU)  • RED (RU → EN)
   - Single click  → continuous live translation in that circle's direction.
   - Press & hold  → push-to-talk: app.js buffers the microphone locally and
                     translates the whole utterance once on release.
   This module only owns gestures + button visuals. Audio capture and Gemini
   streaming stay in app.js and are reached through the init() hooks:
     onPressStart(dir) / onHoldStart(dir) / onRelease(dir, wasHold) / onCancel(dir)
   ========================================================================== */

(function (global) {
  "use strict";

  // Long enough that a normal mobile tap is never mistaken for push-to-talk.
  const HOLD_THRESHOLD_MS = 420; // release before this = single click
  const MAX_HOLD_MS = 90000; // auto-release safety cap for very long holds

  const state = {
    hooks: {},
    direction: "toRu",
    phase: "idle",
    pressed: null, // active pointer/key press on one circle
    units: [], // [{ unit, dir, badge }]
  };

  function isTranslatorMode() {
    return document.body.classList.contains("mode-translator");
  }

  function callHook(name, ...args) {
    const fn = state.hooks[name];
    if (typeof fn === "function") fn(...args);
  }

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function updateHoldBadge(pressed) {
    const elapsed = Date.now() - pressed.startedAt;
    const left = Math.max(0, MAX_HOLD_MS - elapsed);
    pressed.unit.style.setProperty("--hold-left", String(left / MAX_HOLD_MS));
    pressed.badge.textContent = `● REC ${formatTime(elapsed)}`;
    pressed.badge.classList.toggle("is-ending", left <= 10000);
  }

  function clearPressTimers(pressed) {
    clearTimeout(pressed.holdTimer);
    clearInterval(pressed.tick);
  }

  function releasePointer(pressed) {
    try {
      pressed.unit.releasePointerCapture(pressed.pointerId);
    } catch (_) {
      // Pointer capture may already be gone (keyboard press, lost capture…)
    }
  }

  function resetPressVisuals(pressed) {
    pressed.unit.classList.remove("is-pressed", "is-holding");
    pressed.unit.style.removeProperty("--hold-left");
    pressed.badge.hidden = true;
    pressed.badge.classList.remove("is-ending");
  }

  function startPress(unit, dir, badge, pointerId) {
    if (state.pressed) return;
    const pressed = {
      unit,
      dir,
      badge,
      pointerId,
      startedAt: Date.now(),
      isHold: false,
      holdTimer: null,
      tick: null,
    };
    state.pressed = pressed;
    unit.classList.add("is-pressed");

    // Tell the app to start buffering this press locally. Direction and the
    // live session are NOT switched yet: a tap on the active circle must keep
    // it running, and a hold only becomes push-to-talk after the threshold.
    callHook("onPressStart", dir);

    pressed.holdTimer = setTimeout(() => {
      if (state.pressed !== pressed) return;
      pressed.isHold = true;
      unit.classList.add("is-holding");
      unit.style.setProperty("--hold-left", "1");
      updateHoldBadge(pressed);
      badge.hidden = false;
      callHook("onHoldStart", dir);
      pressed.tick = setInterval(() => {
        if (state.pressed !== pressed) return;
        if (Date.now() - pressed.startedAt >= MAX_HOLD_MS) {
          endPress();
          return;
        }
        updateHoldBadge(pressed);
      }, 100);
    }, HOLD_THRESHOLD_MS);
  }

  function endPress() {
    const pressed = state.pressed;
    if (!pressed) return;
    state.pressed = null;
    clearPressTimers(pressed);
    releasePointer(pressed);
    resetPressVisuals(pressed);
    callHook("onRelease", pressed.dir, pressed.isHold);
  }

  function cancelPress() {
    const pressed = state.pressed;
    if (!pressed) return;
    state.pressed = null;
    clearPressTimers(pressed);
    releasePointer(pressed);
    resetPressVisuals(pressed);
    callHook("onCancel", pressed.dir, pressed.isHold);
  }

  function bindUnit(entry) {
    const { unit, dir, badge } = entry;

    unit.addEventListener("pointerdown", (event) => {
      if (!isTranslatorMode()) return;
      if (state.pressed) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      try {
        unit.setPointerCapture(event.pointerId);
      } catch (_) {
        // ignore
      }
      startPress(unit, dir, badge, event.pointerId);
    });

    unit.addEventListener("pointerup", (event) => {
      if (!state.pressed || state.pressed.unit !== unit) return;
      event.preventDefault();
      endPress();
    });

    unit.addEventListener("pointercancel", () => {
      if (!state.pressed || state.pressed.unit !== unit) return;
      cancelPress();
    });

    // Capture can be lost without pointerup (system gesture, call, etc.).
    unit.addEventListener("lostpointercapture", () => {
      if (!state.pressed || state.pressed.unit !== unit) return;
      endPress();
    });

    // Long-press on touch devices must never open the context menu.
    unit.addEventListener("contextmenu", (event) => event.preventDefault());

    // Keyboard: Enter/Space = click, holding the key = push-to-talk.
    unit.addEventListener("keydown", (event) => {
      if (!isTranslatorMode()) return;
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (event.repeat || state.pressed) return;
      startPress(unit, dir, badge, "keyboard");
    });

    unit.addEventListener("keyup", (event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      if (!state.pressed || state.pressed.unit !== unit) return;
      if (state.pressed.pointerId !== "keyboard") return;
      event.preventDefault();
      endPress();
    });

    unit.addEventListener("blur", () => {
      if (state.pressed && state.pressed.unit === unit && state.pressed.pointerId === "keyboard") {
        cancelPress();
      }
    });
  }

  function init(hooks = {}) {
    state.hooks = hooks || {};
    state.units = [];

    const entries = [
      { unit: document.getElementById("orbBlue"), dir: "toRu", badge: document.getElementById("orbBlueBadge") },
      { unit: document.getElementById("orbRed"), dir: "toEn", badge: document.getElementById("orbRedBadge") },
    ];

    entries.forEach((entry) => {
      if (!entry.unit || !entry.badge) return;
      state.units.push(entry);
      bindUnit(entry);
    });

    setDirection(state.direction);
    window.addEventListener("blur", () => cancelPress());
  }

  // Highlights the active circle (also updates aria-pressed for accessibility).
  function setDirection(dir) {
    state.direction = dir === "toEn" ? "toEn" : "toRu";
    state.units.forEach((entry) => {
      const active = entry.dir === state.direction;
      entry.unit.classList.toggle("is-active", active);
      entry.unit.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  // "idle" | "translating" (after a hold release) | "speaking" (audio playing)
  function setPhase(phase) {
    const next = phase === "translating" || phase === "speaking" ? phase : "idle";
    state.phase = next;
    state.units.forEach((entry) => {
      const active = entry.dir === state.direction;
      entry.unit.classList.toggle("is-translating", next === "translating" && active);
      entry.unit.classList.toggle("is-speaking", next === "speaking" && active);
      if (state.pressed && state.pressed.unit === entry.unit) return; // REC badge owns the slot
      if (next === "translating" && active) {
        entry.badge.textContent = "TRANSLATING…";
        entry.badge.hidden = false;
      } else {
        entry.badge.hidden = true;
      }
    });
  }

  function isHolding() {
    return !!(state.pressed && state.pressed.isHold);
  }

  global.ADAMTranslatorOrbs = { init, setDirection, setPhase, isHolding };
})(window);
