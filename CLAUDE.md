# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Fam Bam Dash** is a self-hosted, touch-friendly smart home dashboard (React 19 + TypeScript + Vite) optimized for portrait wall displays. It aggregates calendar, weather, photos, and to-do lists in a single-page app.

The app directory (`app/`) is the npm project root — all commands run from there.

## Commands

```bash
cd app

npm run dev          # Dev server on port 12000 (hot reload)
npm run build        # TypeScript check + Vite build → dist/
npm run preview      # Serve production build (port 12000)
npm run lint         # ESLint + TypeScript checks
npm run test         # Vitest (single run)
npm run test:watch   # Vitest watch mode
```

Run a single test file:
```bash
npm run test -- src/__tests__/gcal.test.ts
```

## Architecture

**No separate backend.** All API routes are implemented as Vite server plugins in `app/vite.config.ts`, running in the same Node.js process as Vite (both `npm run dev` and `vite preview`). This is the central architectural fact — when adding new server-side logic, it goes in `vite.config.ts`.

```
Browser (React SPA)
    ↓ REST + SSE
Vite Node.js process
    ├── /api/settings        → reads/writes data/settings.json
    ├── /api/todos           → reads/writes data/todos.json
    ├── /api/todos/add       → POST {list, text}: append one item to a list by name (Alexa skill; no PIN; broadcasts reload)
    ├── /api/photos/list     → list uploaded photos from public/uploads/
    ├── /api/photos/upload   → write file to public/uploads/ (PIN or phone upload token)
    ├── /api/upload-link     → phone upload URL + QR SVG (kiosk loopback or PIN); POST /reset (PIN gated)
    ├── /api/photos/delete   → delete file from public/uploads/ (PIN gated)
    ├── /api/photos/thumb    → generate/serve 400×300 JPEG thumbnail (cached in public/uploads/.thumbs/)
    ├── /uploads/*           → serve public/uploads/ directly (preview mode only; dev serves it natively)
    ├── /api/sse             → Server-Sent Events (multi-tab sync + display mode + photo changes)
    ├── /api/admin/verify    → check admin PIN status; returns { ok, pinConfigured }
    ├── /api/display-mode    → accepts POST from motion sensor; broadcasts via SSE
    ├── /api/ical            → server-side proxy for iCal feed (bypasses CORS)
    ├── /api/gcal/*          → server-side proxy for Google Calendar API
    ├── /api/auth/*          → OAuth PKCE token exchange & refresh
    ├── /api/calendar-cache  → read/write cached upcoming events (GET/POST; remote browser + offline fallback)
    ├── /api/countdowns      → read/write countdown timer list (GET/POST; no PIN gate; SSE-synced)
    └── /api/quit-kiosk      → kill Chromium kiosk process (POST, PIN gated)

scripts/motion_sensor.py (optional, Raspberry Pi only)
    → reads settings from /api/settings every 60s
    → POSTs to /api/display-mode on motion state change
    → controls screen power directly via wlopm (Wayland DPMS)
```

## State Management

No external state library. Two custom pub/sub modules handle all shared state:

- **`lib/settings.ts`** — `Settings` type (weather, calendar, slideshow, todo, idle, motionSensor, theme, autoTheme, webApps) and `WebApp` type (`{ name, url, icon }`), `subscribeSettings()` / `setSettings()`. Persists to `localStorage` + `/api/settings` (server backup). Restored from server on startup via `syncSettingsFromServer()`. `SettingsPanel` also calls `syncSettingsFromServer()` each time it opens to prevent a remote browser from overwriting data saved by another device.
- **`lib/todo.ts`** — `TodoState` type, `subscribeTodo()` / `saveState()`. Same dual-persistence pattern. Checked items auto-remove after a configurable delay via `autoRemoveExpired()`. `editItem(state, listId, itemId, text)` updates item text in place (pure, returns new state). `reorderItems(state, listId, fromIdx, toIdx)` moves an item within its list; `togglePin(state, listId, itemId)` flags an item `pinned` and moves it to the top — `addItem` inserts new items below the pinned block so pins never get buried.

Multi-tab sync: All tabs connect to `/api/sse`. The SSE stream carries five event types:
- `reload:<tabId>` — broadcast when settings/todos are saved; tabs with a different `tabId` reload
- `display-mode:dashboard` / `display-mode:screensaver` — broadcast when the motion sensor script POSTs to `/api/display-mode`; all tabs switch mode immediately
- `photos-changed` — broadcast when a photo is uploaded or deleted; all tabs reload the slideshow immediately
- `photo-added:<name>` — sent just before `photos-changed` after an upload; slideshows show that photo next with a "Just added" label, and the QR modal closes
- `countdowns-changed` — broadcast when the countdown list is saved; all tabs reload countdown state immediately

Server sync on startup: both `syncFromServer()` (todos) and `syncSettingsFromServer()` always apply the server state over any cached localStorage — the server is the authoritative source. Local state is only kept if it is byte-for-byte identical to the server copy.

## Code Structure

```
app/src/
├── App.tsx                # Root layout, theme, OAuth callback handler, idle screensaver, pointer-drag scroll
├── index.css              # All CSS: portrait grid, widget styles, CSS custom property themes
├── lib/
│   ├── settings.ts        # Settings pub/sub + server sync
│   ├── todo.ts            # Todo pub/sub + auto-remove logic
│   ├── admin.ts           # Admin PIN storage, adminHeaders(), verifyAdminAccess()
│   ├── gcal.ts            # Calendar fetch: OAuth → iCal → JSON API fallback chain
│   ├── gapi.ts            # Google Calendar REST API calls
│   ├── oauth.ts           # PKCE flow, token storage, auto-refresh
│   ├── ical.ts            # Custom iCal parser (no npm dependencies)
│   ├── photos.ts          # Photo loading: bundled assets + /uploads/ + Google Photos
│   ├── weather.ts         # Open-Meteo API, ZIP→coords lookup, icon mapping
│   ├── retry.ts           # withRetry() exponential backoff wrapper
│   └── utils.ts
└── widgets/               # React components (one per dashboard section)
```

## Key Patterns

- **Calendar priority chain** (`lib/gcal.ts`): OAuth accounts → iCal proxy → Google Calendar JSON API. Each step falls through to the next on failure.
- **OAuth** (`lib/oauth.ts`): PKCE flow — code verifier stays in browser, token exchange happens server-side via `/api/auth/token` (requires `GOOGLE_CLIENT_SECRET` env var, never exposed to browser).
- **External fetches** — All wrapped with `withRetry()` from `lib/retry.ts` for exponential backoff.
- **Glass design** — Dashboard cards (`.dash-left`, `.dash-middle`, `.todo-panel-col`) share a frosted `--glass` / `--glass-border` surface. Palettes are *Midnight teal* (dark) and *Daylight* (light). `--color-base/card/elevated` stay solid for admin panels and the keyboard. `settings.backdrop` (`'gradient'` | `'photo'`) picks the page background: `'photo'` renders a heavily blurred copy of the current slideshow photo (`.dash-backdrop`), fed by `PhotoSlideshow publishBackdrop` through `lib/backdrop.ts`. Tailwind v4 is loaded with `@import "tailwindcss"` (the old v3 `@tailwind` directives silently dropped every theme-based utility).
- **Theming** — Pure CSS custom properties toggled via `data-theme` on `.dash-root`. `effectiveTheme(settings)` resolves the displayed theme: the manual `theme` choice, or — when `autoTheme.enabled` — the theme scheduled by `themeForHour()` for the current hour. `App.tsx` re-evaluates it every 60 s so the display flips at the configured hours without a reload; the manual ☀/☾ FAB is hidden while `autoTheme` is on.
- **Photo sources** — `import.meta.glob` for bundled assets + runtime `/api/photos/list` + optional Google Photos album.
- **Photo thumbnails** — The admin panel (`PhotoUpload.tsx`) fetches `/api/photos/thumb?name=<file>` instead of full-size URLs. The server generates a 400×300 JPEG on first request using `sharp` and caches it in `public/uploads/.thumbs/`. The slideshow always uses full-size originals. Thumbnails are deleted alongside their originals.
- **HEIC upload conversion** — HEIC/HEIF files (iPhone default format) are accepted on upload and converted to JPEG server-side by `heif-convert` (from `libheif-examples`). `sharp`'s bundled libvips on ARM is compiled with AV1/AVIF support only — it cannot decode HEVC-encoded HEIC. `heif-convert` handles HEVC decoding, ICC color profiles, and HEIF rotation metadata correctly. iOS Safari converts HEIC to JPEG before uploading but keeps the `.heic` filename — the server detects this via magic bytes (`FF D8 FF`) and renames directly without conversion. `pi-setup.sh` installs `libheif-examples` automatically.
- **Phone upload** — The 📷 button opens `PhotoQrModal`, a QR code for `upload.html?t=<token>` (a second Vite entry: plain TypeScript in `src/upload/`, no React). The token lives in `data/upload-token.json`, is sent as `X-Upload-Token`, and only authorises uploads; resetting it in Settings → Photos revokes old links. `/api/upload-link` is readable only by the kiosk's own page (loopback and same-origin) or with the admin PIN — with no PIN configured it is open, like uploads themselves. The phone page stages picks as thumbnails (each removable) and sends nothing until Upload is tapped, downscaling to a 2560 px JPEG as it goes. Uploads stream to a `__tmp_*` file and are renamed only when complete.
- **Preview mode static files** — `vite preview` only serves `dist/` (a build snapshot), so the `photosPlugin` registers a middleware in `configurePreviewServer` that serves newly uploaded files from `public/uploads/` directly at `/uploads/*`. Dev mode is unaffected (Vite serves `public/` natively).
- **Countdown timers** — `widgets/Calendar.tsx` shows a ⏱ toggle on each future event. Active countdowns persist to `data/countdowns.json` via `/api/countdowns` (no PIN required — dashboard-facing state, not admin-gated). Changes broadcast `countdowns-changed` via SSE so all devices update instantly. Past-event countdowns auto-remove on each calendar refresh. The calendar fetches 90 days ahead so countdowns can be set on events beyond the default schedule window.
- **Touch-drag scroll (Pi/Wayland)** — Pi touch screens on Wayland report gestures as pointer events, not Web Touch Events, so `touch-action: pan-y` has no effect. `App.tsx` attaches a `pointerdown`/`pointermove` handler to `.dash-left` that manually updates `scrollTop`. An 8 px movement threshold distinguishes taps (pointer not captured; click fires normally) from scroll drags (pointer captured; subsequent clicks suppressed).
- **Kiosk "Back to Dashboard" button** — `kiosk-extension/` is a small unpacked Chromium extension loaded by the kiosk's `--load-extension` flag. Links that open a new tab (or navigate the kiosk away) would otherwise strand a touch-only display: every page outside the dashboard gets a floating button, and any such tab idle for 5 minutes (`IDLE_MS` in `background.js`) is closed, including error pages where content scripts can't run. The dashboard is recognised by the `fam-bam-dashboard` meta tag in `app/index.html` (default `http://localhost:12000`). Changes take effect when Chromium restarts. `deploy.sh` installs `config/labwc-autostart`; `kiosk-setup.sh` writes its own copy, so keep the flags in both.
- **Web app shortcuts** — `settings.webApps: WebApp[]` drives the `.dash-apps` tile strip (hidden when empty). `App.tsx` holds `activeApp: WebApp | null`; clicking a tile sets it, which renders the full-screen iframe overlay. The overlay is shared across all apps; `activeApp` going to `null` hides the keyboard via `/api/keyboard`. Public sites are blocked by `X-Frame-Options`/CSP — only local-network URLs work. Because the overlay covers the screensaver, `App.tsx` closes it after `settings.idle.appTimeoutMinutes` (default 10) without activity, or at once on `display-mode:screensaver`. The dashboard can't see events inside the cross-origin iframe, so the kiosk extension's content script runs in all frames and posts `{ source: 'fam-bam-kiosk', type: 'activity' }` to the top window; without the extension, only the first tap into the app and taps on the overlay bar count. `SettingsPanel` → 🔗 Apps tab handles add/inline-edit/remove with an emoji picker grid.

## Environment Variables

Defined in `app/.env.local` (gitignored). Use `app/.env.example` as a template.

| Variable | Where used | Purpose |
|---|---|---|
| `VITE_GOOGLE_CLIENT_ID` | Browser | OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Server only | OAuth token exchange (never sent to browser) |
| `VITE_LAT` / `VITE_LON` | Browser | Fallback weather coordinates |
| `VITE_GCAL_API_KEY` | Browser | Calendar JSON API fallback key |
| `VITE_GCAL_CALENDAR_ID` | Browser | Default calendar ID (e.g. `user@gmail.com`) |
| `VITE_TIMEZONE` | Browser | Calendar display timezone (e.g. `America/New_York`) |
| `GCAL_ICAL_URL` | Server only | iCal feed URL (proxied to avoid CORS) |
| `VITE_GOOGLE_PHOTOS_ALBUM_ID` | Browser | Google Photos album ID |
| `FAM_BAM_PUBLIC_URL` | Server only | Optional base address for the phone-upload QR code; defaults to `http://<LAN IP>:<port>` |
| `FAM_BAM_ADMIN_PIN` | Server only | If set, gates admin mutations (settings write, photo upload/delete, OAuth token exchange) behind an `X-Admin-Pin` header. Dashboard reads and todo writes stay open. Blank = disabled. |

## Adding Features

**New API route:** Add middleware in `vite.config.ts` using both `configureServer` and `configurePreviewServer` hooks (required for dev and production preview).

**New persistent data:** Add to `Settings` type in `lib/settings.ts` or `TodoState` in `lib/todo.ts`, then handle persistence in the corresponding `vite.config.ts` plugin. For dashboard-facing state that should not require admin PIN (e.g. user-toggled preferences), add a standalone plugin with its own data file — see `countdownsPlugin` as a reference pattern.

**New widget:** Create `src/widgets/MyWidget.tsx`, place it in `App.tsx` layout grid, style in `index.css`.

## Tests

Unit tests live in `app/src/__tests__/` covering `gcal`, `todo`, `settings`, `weather`, and `retry`. Tests mock external APIs and `localStorage`. The test setup is in `app/vitest.config.ts` (or inherited from `vite.config.ts`).

## Production (Raspberry Pi)

Run `npm run build` then `npm run preview` — `vite preview` serves `dist/` and runs the `vite.config.ts` API plugins, so the full API surface is available without a separate server process.

The systemd service is named **`fam-bam-dash`**. Run `deploy.sh` on the Pi to fetch the latest, rebuild, and reboot:

```bash
ssh fam-bam-pi "~/fam-bam-dash/deploy.sh"
```

The script: fetches + hard-resets to `origin/main` (discards any local changes), installs deps, builds, then reboots.

`npm install` is needed whenever `package.json` changes. Safe to include on every deploy.

Persistent data lives in `app/data/` (settings, todos, countdowns, calendar cache), `app/public/uploads/` (photos), and `app/public/uploads/.thumbs/` (auto-generated thumbnails) — back up `data/` and `uploads/` (`.thumbs/` is regenerated automatically).

`pi-setup.sh` is the single entry point for a full Pi install (9 steps): Node.js, `libheif-examples` (HEIC photo support), build, app service, kiosk mode, boot splash, session wallpaper, display rotation, optional motion sensor, and optional weekly reboot schedule — all in one script.

`kiosk-setup.sh` configures Chromium kiosk mode (called by `pi-setup.sh`, can also be run standalone). Launches Chromium with `--ozone-platform=wayland` and `--touch-events=enabled` — the latter is required on Pi/Wayland where touch input is reported as pointer events and native touch-scroll would otherwise not work.

`scripts/splash-setup.sh` installs the Plymouth boot splash (using `assets/splash-boot.png`) and sets the Wayland session wallpaper via `swaybg` (using `assets/splash.png`). Can be run standalone. `assets/splash-boot.png` should be pre-rotated to appear correctly during boot (before the OS applies display rotation); `assets/splash.png` is in normal orientation.

`scripts/motion-sensor-setup.sh` is optional — installs the `fam-bam-motion` systemd service. Only needed when a PIR sensor is wired to GPIO pin 17. It also installs `wlopm`, adds the run user to the `gpio` group, and appends `video=HDMI-A-1:1920x1080@60e` to `/boot/firmware/cmdline.txt` so the kernel ignores HPD-disconnect during DPMS sleep — without this kernel parameter, panels that drop HPD on power-off (e.g. Acer UT241Y) make wlroots hot-unplug the output and the screen can't be woken without a reboot. A reboot is required after first install.
