# Caddie — personal yardage book & swing lab

Offline-capable PWA. Live on GitHub Pages; installed to iPhone via Safari → Share → **Add to Home Screen**.
Works fully offline (stats, tips, videos). When online, it silently picks up any updates pushed here.

**iOS install rule** (storage containers are isolated per iOS 16.4+): after adding to the Home Screen,
open the app **from the Home Screen icon once while online** and wait for the green **Offline ✓** pill
in the header — that confirms every video/still is cached inside the installed app's own container.
Caching done in the Safari tab does NOT carry over, and Safari-tab-only storage gets purged after
7 days of disuse; the installed app is exempt.

## How it's built
- `index.html` — the whole app (no build step, no dependencies)
- `data.json` — **all content lives here**: per-club stats, swing analyses, annotated-still overlay geometry, coaching tips
- `sw.js` — service worker: cache-first shell + media (with iOS byte-range video support), network-first for `data.json`
- `assets/` — videos (v1–v4), annotated key frames, icons

## Updating after a new sim session (the workflow)
1. Drop new SkyTrak screenshots / swing videos into the `YARD` folder on the PC.
2. Ask Claude Code: *"update the caddie site with the new session data"* — it will:
   - extract & verify the new session stats (multi-agent pass)
   - re-weight the per-club aggregates in `data.json`
   - extract/annotate key frames for any new videos and append to the Swing tab
   - bump `VERSION` in `sw.js` (this is what triggers phones to re-download)
   - commit & push → Pages redeploys → installed phones update next time they're online
3. Nothing else. The passcode and Home-Screen install survive updates.

## Rules for future edits
- `VERSION` in `sw.js` MUST be bumped on every content change, or installed phones keep the old cache.
- New videos: add the mp4 under `assets/video/`, list it in `MEDIA` in `sw.js`, and add a `swings[]` entry in `data.json`.
- Keep yardages as **session-weighted averages** (weighted by shot count), not best-shot numbers.
