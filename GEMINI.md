# ADAM — Project Instructions & Context

## Overview
**ADAM** is a zero-build static Progressive Web App (PWA) built with plain HTML, CSS, and JavaScript (`index.html`, `styles.css`, `app.js`, `gemini-live.js`, `sw.js`, `manifest.json`). No Node/Python build step is required.

- **Central Mode (`brain`):** `ADAM BRAIN` — personal AI voice assistant using Google Gemini Live API (`BidiGenerateContent` WebSocket).
- **Sub-Agent Mode (`translator`):** `LIVE TRANSLATOR` — real-time idiomatic voice interpreter locked strictly to **English (`EN`) ↔ Russian (`RU`)**.
- **Planned Sub-Agents:** `Research`, `Coding`, `Browser`, `Automations`.

## Critical UI & Interaction Rules
- **NO action buttons on the main screen** (no mic button, no settings gear button, no sub-agents dock button, no back button).
- **Orb toggles listening** (`#brainOrbWrap`): tapping/clicking the central luminous orb (or pressing `Enter`/`Space` on it) starts or stops listening in `ADAM BRAIN` and **all sub-agents**.
- **Top-left name opens Settings** (`#brandSettingsBtn`): tapping/clicking the top-left brand/agent name (`ADAM BRAIN`, `LIVE TRANSLATOR`, etc.) opens the Settings modal, which also provides mode/sub-agent switching.
- Keep the visual style dark futuristic cyan/emerald holographic (`#040911` background, glowing luminous nucleus sphere with radial radio-wave equalizer canvas).

## Persona & Voice Commands
- **ADAM Brain persona:** Serious, concise, direct, strictly factual, zero filler/small talk/flattery. Replies in the user's language (default Arabic).
- **Startup greeting:** On initial Brain connection, says ONLY: `جاهز للعمل`.
- **Voice mode switching (both Gemini `functionDeclarations` tools and local regex fallback):**
  - Enter Translator: say `"الوضع الروسي"` or `"Russian mode"` → calls `activate_translator_mode`.
  - Exit Translator: say `"terminate"` → calls `terminate_translator_mode`.

## Live Translator Rules
- Strict language allowlist: **English (`EN`) ↔ Russian (`RU`) only** for detection accuracy.
- **Idiomatic / semantic translation only** — never literal word-for-word.
- Speaks only the translated output with no explanations or notes.

## Technical & Deployment Notes
- **Service Worker (`sw.js`):** Network-first caching so mobile refreshes pull the latest deployed updates immediately. Bump `CACHE_NAME` (currently `adam-pwa-v6`) whenever shipping UI/JS changes.
- **API Key & Settings:** Stored locally in `localStorage` (`adam_gemini_api_key`, `adam_gemini_model`, `adam_vad_pause_ms`). Never commit API keys.
- **Default Model:** `models/gemini-2.5-flash-native-audio-preview-12-2025`.
- **HTTPS Requirement:** Mobile microphone access requires HTTPS (e.g., GitHub Pages or Cloudflare Pages) or `localhost`.
- **Environment:** Windows PC; prefer zero-build static web files.
