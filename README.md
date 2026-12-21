# ADAM — Hub & Live Voice Idiomatic Translator (PWA)

Zero-build static Progressive Web App (PWA) for desktop and mobile.

## Current Active Languages
- **Allowed speech in all modes:** Arabic (`AR`), English (`EN`), Russian (`RU`) only.
- **Live Translator:** `AR / EN → RU` and `RU → AR` (idiomatic, never literal).
- Other languages (German, Korean, etc.) are explicitly rejected.
- **Fresh Boot:** each open clears caches, app state, and old service workers (API key is preserved).

## Files
- `index.html` — Responsive Hub-and-Spoke (Desktop) & Translator (Mobile) UI
- `styles.css` — Dark futuristic cyan/emerald holographic design
- `app.js` — Audio capture, Smart Turn-Taking (VAD), 24 kHz PCM playback, waveform, UI state
- `gemini-live.js` — Gemini Live API WebSocket client (`BidiGenerateContent`)
- `manifest.json` & `assets/icon.svg` — Installable PWA metadata & icon
- `sw.js` — Service Worker for app-shell caching

## Quick Start (Desktop)
1. Open `index.html` in Chrome or Edge.
2. Click the **Settings (⚙️)** icon.
3. Paste your free API key from [Google AI Studio](https://aistudio.google.com/apikey) (stored locally in `localStorage` only).
4. Click the **Mic** button and speak in Arabic, English, or Russian. Arabic/English translates to Russian, and Russian translates to Arabic.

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
