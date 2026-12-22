# ADAM — Hub & Live Voice Idiomatic Translator (PWA)

Zero-build static Progressive Web App (PWA) for desktop and mobile.

## Current Active Languages
- **Allowed speech in all modes:** Arabic (`AR`), English (`EN`), Russian (`RU`) only.
- **Live Translator:** strict `EN → RU` (blue circle) and `RU → EN` (red circle) — silent translation engine, never a conversational assistant.
  - **Blue circle:** click once = continuous live translation English → Russian; press & hold = speak, then release to translate everything you said. Arabic is ignored.
  - **Red circle:** click once = continuous live translation Russian → English; press & hold = speak, then release to translate everything you said.
- Other languages (German, Korean, etc.) are explicitly rejected.
- **Fresh Boot:** each open clears caches, app state, and old service workers (API key is preserved).

## Files
- `index.html` — Responsive Hub-and-Spoke (Desktop) & Translator (Mobile) UI
- `styles.css` — Dark futuristic cyan/emerald holographic design
- `app.js` — Orchestrator: Live session lifecycle, VAD, mode switching, module wiring
- `js/` — Feature modules (each isolated):
  - `brain.js`, `gemini-live.js`, `translator-config.js`, `translator-orbs.js`
  - `audio-playback.js`, `audio-unlock.js`, `radial-waves.js`, `ui-shell.js`
  - `settings.js`, `session-guard.js`, `usage-tracker.js`, `fresh-boot.js`
- `sw.js` — Service Worker for app-shell caching
- `manifest.json` & `assets/icon.svg` — Installable PWA metadata & icon
- `AGENTS.md` — Compact project map and rules for AI agents

## Quick Start (Desktop)
1. Open `index.html` in Chrome or Edge.
2. Tap the **ADAM BRAIN** name (top-left) to open Settings.
3. Paste your free API key from [Google AI Studio](https://aistudio.google.com/apikey) (stored locally in `localStorage` only) and click **Save Settings**.
4. Tap the blue orb and speak in Arabic, English, or Russian. Say «الوضع الروسي» to open the Translator: blue circle translates English → Russian only, red circle translates Russian → English only (click = live, hold = translate on release).

## Deploy Over HTTPS for Mobile Phone
Mobile browsers require **HTTPS** for live microphone access and PWA installation.

### Option A — Cloudflare Pages (Fastest, Free)
1. Go to [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Upload assets**.
2. Drag and drop the `ADAM` folder (excluding `PROJECT_PLAN.md` if desired).
3. Deploy and open the generated `https://...pages.dev` URL on your phone.
4. In Chrome/Safari, tap **Add to Home Screen** to install ADAM as an app.

### Option B — GitHub Pages (Free)
1. Create a public or private repo and upload the project files.
2. Go to **Settings → Pages → Branch: `main` → Save**.
3. Open the `https://<user>.github.io/<repo>/` URL on your phone.
