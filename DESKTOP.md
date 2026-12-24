# Duet desktop app (Tauri)

This is a separate desktop build. The live Duet website is not changed by
this branch: desktop layout, maximum playful animations, split screen-share
stage and native notifications activate only when `VITE_DUET_DESKTOP=1`
(the Tauri build) or inside the Tauri runtime.

## Run locally

```bash
npm install
npm run desktop:dev
```

The desktop frontend talks to the production Duet backend configured in
`.env.desktop`. Account features also need the public Supabase frontend
variables in your shell or CI variables:

```bash
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
```

Never put server secrets in the desktop app.

## Build the Windows installer

On Windows, or through the `Duet Windows desktop` GitHub Actions workflow:

```bash
npm run desktop:build
```

The NSIS `.exe` and MSI are written under
`src-tauri/target/release/bundle/`.

## Still required before public release

- Allow the Tauri origin (`http://tauri.localhost` on Windows) in the
  backend CORS/Socket.IO configuration, then deploy the backend separately.
- Add the desktop Google sign-in deep-link flow and Supabase redirect.
- Test microphone, screen sharing, YouTube/Spotify playback, notifications,
  tray behaviour and installer SmartScreen on a real Windows PC.
- Code-sign the installer for public distribution.

## v0.3.0 notes
- Google sign-in uses system browser + `duet://auth-callback` deep link.
  REQUIRED: add `duet://auth-callback` to Supabase Dashboard ->
  Authentication -> URL Configuration -> Redirect URLs, else Supabase
  falls back to the website and the session never reaches the app.
- Screen-share picker name: WebView2 shows the app origin
  (`http://tauri.localhost`) in "Choose what to share with ...".
  This is a WebView2/Tauri platform label; there is no supported Tauri
  API to rename it. Sharing itself is unaffected. Documented limitation.
- Code signing skipped (paid certificate); SmartScreen may warn.

## Website downloads (Install page)

Users download from the Duet website itself, never GitHub:
`/downloads/Duet-Setup.exe` and `/downloads/Duet.apk` (same-origin).

- `scripts/fetch-downloads.mjs` runs at the start of `npm run build` and
  fetches the latest Windows installer (via the updater `latest.json`) and
  the latest APK release asset into `public/downloads/` (gitignored — the
  binary is never committed).
- Cloudflare Pages serves files up to 25 MiB; the installer (~15 MB) and
  APK (~9 MB) fit. If the installer ever exceeds 25 MiB, move downloads to
  Cloudflare R2 and point the Install page there instead.
- Fail-soft locally (offline builds still work); strict in CI/Pages
  (`CF_PAGES`/`CI`/`DUET_DOWNLOADS_STRICT=1`) so a missing installer fails
  the deploy loudly instead of shipping a dead download button.
- Each new release: publish the GitHub release as usual, then redeploy the
  website — the build picks up the new installer automatically. The desktop
  auto-updater still uses GitHub `latest.json` internally; users never see it.
- Android: publish the APK as a release asset and the next website build
  serves it at `/downloads/Duet.apk` automatically.

## Install page photography
Real photos from Pexels (free license, attribution appreciated):
- Friends listening: https://www.pexels.com/photo/7283531/ and https://www.pexels.com/photo/7283528/
- Karaoke: https://www.pexels.com/photo/9008830/
- In your pocket (phone + earbuds): https://www.pexels.com/photo/9653903/
- On your desktop (headphones at computer): https://www.pexels.com/photo/6892892/
- Laptop + headphones: https://www.pexels.com/photo/3846434/
- Windows download card (smiling at laptop, headphones): https://www.pexels.com/photo/5908770/
- Android download card (outdoors, phone + earbuds): https://www.pexels.com/photo/7129210/
