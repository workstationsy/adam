# PROJECT_MAP.md

## Tech Stack & Goal
- Static PWA (HTML/CSS/vanilla JS, no build step) hosted on GitHub Pages.
- Goal: ADAM — J.A.R.V.I.S.-style voice hub with Gemini Live API: ADAM BRAIN assistant (AR/EN/RU only) and LIVE TRANSLATOR (AR/EN → RU, RU → EN idiomatic speech).

## File Index
- `index.html` — App shell/UI: top HUD, orbs, translation card, agent & settings modals; loads scripts with `?v=17`.
- `styles.css` — Dark visual design, orb animations, modal styling.
- `app.js` — Orchestrator: Live session, VAD, mode switching, module wiring (32 KB).
- `js/fresh-boot.js` — Resets state/cache/SW on every open; preserves API key.
- `js/brain.js` — Brain persona, tools, welcome flow (`window.ADAMBrain`).
- `js/gemini-live.js` — Gemini Live WebSocket client & PCM audio utils.
- `js/translator-config.js` — Directions, system prompts, tools, language rules, press-hold config.
- `js/translator-orbs.js` — Translator orb gestures: tap = live, hold = record until release (420ms threshold, 90s cap).
- `js/audio-playback.js` — 24kHz PCM playback queue & speaking states.
- `js/radial-waves.js` — Circular waveform canvas rendering per orb.
- `js/ui-shell.js` — Toast, status/latency bar, clock, agent drawer.
- `js/settings.js` — Settings persistence/modal.
- `js/audio-unlock.js` — Resumes AudioContext on first user interaction.
- `js/session-guard.js` — API key check, connection guard, close messages.
- `js/usage-tracker.js` — Daily usage tracking (minutes/tokens/sessions) + settings panel.
- `sw.js` — Network-first service worker (`CACHE_NAME = adam-pwa-v17`).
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
- Mode switch reconnects Live session to apply direction-specific instructions; `terminate` / "Back to Brain" exits Translator.

## Current Status & Next Step
- Status: Existing working PWA at v17; token-saving workflow initialized (`AGENTS.md`, `PROJECT_MAP.md`); source code unchanged.
- Next step: Pick next task from `PROJECT_PLAN.md`; test in browser via `index.html` for console errors after edits.
