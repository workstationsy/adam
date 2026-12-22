# PROJECT_MAP.md

## Tech Stack & Goal
- Static PWA (HTML/CSS/vanilla JS, no build step) hosted on GitHub Pages.
- Goal: ADAM — J.A.R.V.I.S.-style voice hub with Gemini Live API: ADAM BRAIN assistant (AR/EN/RU only) and LIVE TRANSLATOR (AR/EN → RU, RU → EN idiomatic speech).

## File Index
- `index.html` — App shell/UI: top HUD, orbs, translation card, agent & settings modals; loads scripts with `?v=22`.
- `styles.css` — Dark visual design, orb animations, modal styling.
- `app.js` — Thin bootstrap (<5 KB): wires playback, audio unlock, VAD, orchestrator, radial, settings/UI.
- `js/vad-controller.js` — Mic capture pipeline + VAD lifecycle; barge-in detection while AI audio plays (`onBargeIn`).
- `js/session-orchestrator.js` — Mode switching, Live session state machine, transcripts, press/hold & UI wiring, `handleBargeIn`, per-mode voices (brain Charon / blue Orus / red Kore); reuses active WS via silent context updates with fast-reconnect fallback.
- `js/fresh-boot.js` — Non-destructive boot marker only (sets `ADAM_FRESH_BOOT_AT`); no cache/SW/storage wipe.
- `js/brain.js` — J.A.R.V.I.S.-style Brain persona (English opening greeting), tools, welcome flow (`window.ADAMBrain`).
- `js/gemini-live.js` — Gemini Live WebSocket client & PCM audio utils; `isConnected()`, `sendContext()`/`updateContext()`, `START_OF_ACTIVITY_INTERRUPTS` + `sendInterrupt()`.
- `js/translator-config.js` — Directions, system prompts, tools, language rules, press-hold config.
- `js/translator-orbs.js` — Translator orb gestures: tap = live, hold = record until release (420ms threshold, 90s cap).
- `js/audio-playback.js` — 24kHz PCM playback queue, speaking states, instant `bargeIn()`/`clear()` flush.
- `js/radial-waves.js` — Circular waveform canvas rendering per orb; `bargeIn()` snaps back to listening.
- `js/ui-shell.js` — Toast, status/latency bar, clock, agent drawer.
- `js/settings.js` — Settings persistence/modal + manual "Force Reset App" (clears caches/SW/storage/IDB, keeps API key).
- `js/audio-unlock.js` — Resumes AudioContext on first user interaction.
- `js/session-guard.js` — API key check, connection guard, close messages.
- `js/usage-tracker.js` — Daily usage tracking (minutes/tokens/sessions) + settings panel.
- `js/history-log.js` — Capped localStorage history (60 recent translations + Brain transcripts), per-entry/tap copy, Markdown export, settings panel (`window.ADAMHistoryLog`).
- `sw.js` — Network-first service worker (`CACHE_NAME = adam-pwa-v22`).
- `manifest.json`, `assets/icon.svg` — PWA metadata & icon.
- `PROJECT_PLAN.md`, `README.md` — Planning and docs.
- `design/` — Desktop/mobile mockup images.
- Config: `.gitignore`, `.geminiignore`.
- `AGENTS.md`, `PROJECT_MAP.md` — AI workflow rules and project context map.

## Core Decisions
- No build tooling; all features live in separate `js/` modules, not `app.js`; add new files to `index.html` and `APP_SHELL` in `sw.js` with bumped `CACHE_NAME`.
- Allowed languages only: Arabic, English, Russian; others rejected.
- API key stored only in `localStorage`, never committed to Git.
- Microphone requires HTTPS or localhost.
- Mode switch reuses the active Live WebSocket and swaps persona/direction instructions via a silent `clientContent` context update (`updateContext`); fast reconnect with mic kept alive only when session not ready/settings changed. `terminate` / "Back to Brain" exits Translator.
- Barge-in: local VAD detects user speech over AI audio → `handleBargeIn` flushes playback queue, sends `sendInterrupt()` to Live session, resets radial visualizer to listening.
- Voices: brain = `Charon` (closest to J.A.R.V.I.S.), translator blue orb (AR/EN→RU) = `Orus` (male), red orb (RU→EN) = `Kore` (female); voices are configured on session setup; brain speaks English first on launch.
- Boot never wipes cache/SW; reset is manual via Settings → Force Reset App. Transcript/model output rendered with `textContent` only.
- History log is localStorage-only (zero backend), capped at 60 entries, recorded on completed turns; UI uses `textContent`-only rendering, one-tap copy, and Markdown export.

## Current Status & Next Step
- Status: Phase 5 complete (v22): localStorage history log for translations/Brain transcripts with copy + Markdown export wired into Settings; version synced at v22 in `index.html` and `sw.js`.
- Next step: Browser smoke-test at `index.html` (history entries appear after turns, copy/export work, Settings modal layout, no console errors).
