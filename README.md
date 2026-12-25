# Duet — Listen Together

**One song. Same second.**

Duet is a synchronized listen-together music app. Create a room, share the 6-character code or `/room/<code>` invite link, and up to 6 people listen to the same song at the same second — on the web, on Android, and now in a native Windows desktop app.

- 🌐 **Live app:** https://duet-music-app.pages.dev
- ⬇️ **Install page:** https://duet-music-app.pages.dev/install
- 🖥️ **Windows desktop:** download from the Install page (served from the Duet website itself)
- 📦 **Releases:** https://github.com/Strange0000/duet/releases

> **Current version: v0.4.0** (code merged on `main`). Check the [latest release](https://github.com/Strange0000/duet/releases/latest) for the published desktop build.

## Highlights

### 🎧 Rooms & playback
- Same-song, same-second sync for up to **6 listeners** per room
- YouTube playback (free route) + Spotify Premium gating for Audio Only
- Shared queue with voting, **drag-to-reorder**, vote-to-skip, and queue looping
- DJ mode: while a DJ is assigned, only the DJ can play/pause/seek; the host can skip or take DJ back at any time
- **Live rooms**: new rooms are listed automatically until the host turns off *Show in Live rooms* (invite-only rooms stay unlisted)
- YouTube **playlist import** (up to 50 tracks), album-art room tint, together streak, and local listening stats
- Voice/video with **voice ducking**, screen sharing (two screens side-by-side on desktop), speaker/mic test

### 🎤 Karaoke
- Synced lyrics with romanisation (Devanagari / Hangul / Cyrillic)
- **Mini / Expand** toggle: keep the room visible in mini mode, or go fullscreen; `Esc` collapses, preference is remembered

### 🖥️ Windows desktop app (Tauri 2)
- Custom titlebar with theme switcher (light/dark), notification bell with unread badge, and settings — on every page, including rooms and karaoke
- **Discord-style auto-update**: a small splash window checks, downloads, installs, and restarts Duet automatically
- System tray (Open / End room / Quit), close-to-tray, autostart, single instance
- Picture-in-picture mini-player on minimize, draggable *Return to room* dock, media keys
- Fixed sidebar, invisible scrollbars (Lobby keeps a thin plum scrollbar), maximized start, signed-in users go straight to the Studio
- Google sign-in returns into the app via the `duet://auth-callback` deep link
- Desktop Settings: autostart, notifications, notification sound, test notification, update check, version

### 🔔 Notifications
- **Rich Windows notifications**: sender photo, name, message preview, type label (DM, room chat, invite, follower, joined, join request, dedication, like, comment, announcement), and room/handle context — grouped in the Windows Notification Centre
- Clicking a notification opens the right place without leaving a live room
- Notifications keep arriving while Duet is minimized or in the tray
- **Duet chime**: a soft themed notification sound (toggle + test button in Settings)
- Bell opens a notification **popup**, not a separate page
- Offline email alerts for signed-in listeners (see below)

### 👥 Community
- Profiles, follow, feed, friends, messages, dedications, scheduled rooms
- Mood filter chips and load-more pagination across messages, inbox, comments, posts, and friends

### 🐞 Report a problem
- Settings → **Report a problem**: describe what happened, optionally attach a crash screenshot (PNG/JPG/WebP, auto-compressed), and **Send** — no copy-paste needed
- Reports go to `POST /api/error-reports` (rate-limited, validated)

## Technology Stack
- **Frontend**: React 18, Vite 6, Tailwind CSS v4, Lucide Icons, Socket.IO Client
- **Backend**: Node.js, Express 4, Socket.IO 4, Prisma, Zod, Helmet, `express-rate-limit`, CORS
- **Desktop**: Tauri 2 (`src-tauri/`), NSIS/MSI installers, signed auto-updater
- **Android**: Capacitor
- **Auth / storage**: Supabase
- **Voice/video**: LiveKit
- **Playback**: Official YouTube IFrame Player API; Spotify Premium for Audio Only
- **Testing**: Vitest, Supertest, Socket.IO Client
- **Hosting**: Cloudflare Pages (frontend), Render (backend)

## Local Setup & Startup

### 1. Install Dependencies
```bash
# from the repo root
npm install
cd server
npm install
```

### 2. Configure Environment (Optional for Local Dev)
```bash
cd server
cp .env.example .env
```
Add `YOUTUBE_API_KEY` in `server/.env` if you want live YouTube Data API v3 search on the backend. Basic rooms and YouTube playback of preloaded tracks work without any API keys. Audio Only uses Spotify Premium and requires Spotify setup.

### 3. Start Backend & Frontend (Two Terminals)
**Terminal 1 — Backend (`http://localhost:3001`)**
```bash
cd server
npm run dev
```

**Terminal 2 — Frontend (`http://localhost:5173`)**
```bash
# from the repo root
npm run dev
```

### 4. Run Tests & Production Build
```bash
# from the repo root
npm test
npm run build
npm run desktop:build-web   # desktop web bundle
```

### 5. Desktop app (Windows)
```bash
npm run desktop:dev     # run the Tauri app in dev mode
npm run desktop:build   # build installers
```
See [DESKTOP.md](DESKTOP.md) for desktop details, signing, and release notes.

## Creating & Testing a Room
1. Open the app and click **Create a Room**.
2. Copy the 6-character code or `/room/<code>` invite link.
3. Open the invite link in an Incognito window or second device.
4. On the guest browser, tap **Tap to Join Audio** to satisfy mobile autoplay policies.
5. Use **Audio Only** for full tracks from Spotify Premium, or **YouTube** for video playback.

## Install page & downloads
- The [Install page](https://duet-music-app.pages.dev/install) serves the Windows installer directly from the Duet website (`/downloads/Duet-Setup.exe`) — users never need to visit GitHub.
- At website build time, `scripts/fetch-downloads.mjs` fetches the latest installer (and APK, when published) from the latest GitHub release into `public/downloads/` (gitignored; binaries are not committed).
- After each desktop release, redeploy the website so the Install page serves the new installer, then verify the download size matches the release asset.
- ⚠️ **Android**: the APK download is pending — no APK asset is published on the latest release yet, so the Android button will not work until one is uploaded.

## Security
- A full security audit (2026-12-25) found **no critical or confirmed-high issues** and no private secrets in the repo.
- Hardening in place: exact-origin CORS with credentials, Helmet headers, strict Tauri CSP, opener scoped to HTTPS, per-endpoint and socket rate limits, join-request caps/TTL, Android `allowBackup=false`, hashed guest tokens, admin MFA.
- The Supabase anon key in the frontend is public by design; safety depends on Row Level Security.
- The desktop updater is signature-verified; the signing private key lives only as a GitHub Actions secret. Installers are not code-signed yet, so Windows SmartScreen may warn on first install.

## Release process (desktop)
1. Work on a branch, open a PR, verify `npm run build` + `npm run desktop:build-web` and relevant tests.
2. Merge to `main` after review. Keep `package-lock.json` synced with `package.json`, or Cloudflare's `npm ci` fails and the website goes stale.
3. Run the **Duet Windows desktop** GitHub Actions workflow on `main` with `release=true`.
4. Verify the release assets (setup `.exe`, `.sig`, `latest.json`) and the `latest.json` version.
5. Redeploy the website and verify `/downloads/Duet-Setup.exe` matches the new installer.
6. Users quit Duet from the tray and reopen — the splash auto-updates. Install over the old app; no uninstall needed.

## Known Limitations
- **Spotify** is enabled by default (`ENABLE_SPOTIFY=true`). Each listener connects their own Spotify Premium account via OAuth PKCE; see [PROVIDER_LIMITATIONS.md](PROVIDER_LIMITATIONS.md). Set `ENABLE_SPOTIFY=false` to disable it. Real Spotify Premium playback is still being tested.
- **Free Hosting**: Render free-tier instances sleep after inactivity (cold starts), so the first profile/friends/community load can be slow.
- **Android APK** download is pending a published APK release asset (see above).
- **Code signing** is skipped for now (SmartScreen warning remains); Mac desktop build is also skipped for now.

### Offline notification emails

For Gmail, enable the Gmail API in a Google Cloud project and create a web OAuth client with `https://developers.google.com/oauthplayground` as an authorized redirect URI. In [OAuth Playground](https://developers.google.com/oauthplayground/), use your own OAuth credentials, select offline access, and authorize only `https://www.googleapis.com/auth/gmail.send` with the dedicated sender mailbox. Exchange the authorization code for a refresh token. For ongoing delivery, use a production OAuth configuration. External apps in testing can issue refresh tokens that expire after seven days.

Set the API server secrets `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and `GMAIL_REFRESH_TOKEN`. Set `DUET_EMAIL_PROVIDER=gmail` and `DUET_EMAIL_FROM` to the authorized mailbox address. Gmail may deliver a duplicate after an ambiguous network timeout.

For Resend, set `DUET_EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `DUET_EMAIL_FROM` (a verified sender). Both providers require `SUPABASE_SERVICE_ROLE_KEY`. Set the first URL in `CLIENT_ORIGIN` to the public Duet frontend. Run `npm run db:migrate` from `server` before starting the new release.

Signed-in listeners can turn email alerts off in Settings. A visible Duet tab reports presence every 45 seconds. After 90 seconds without a heartbeat, new account notifications qualify for email. The server checks eligibility again before sending. Messages and comments stay inside Duet. The email includes a link back to the app. The worker checks every minute while the API is running and retries eligible alerts for up to 23 hours.
