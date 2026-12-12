# Duet — Listen Together

**Two phones. One song. Same second.**

Duet is a private, mobile-first synchronized music listening room built for two people. Create a room, share a 6-character code or `/room/<code>` invite link, and listen together in real time.

## Technology Stack
- **Frontend**: React 18, Vite 6, Tailwind CSS v4, Lucide Icons, HTML5 Canvas, Socket.IO Client
- **Backend**: Node.js, Express 4, Socket.IO 4, Zod, Helmet, `express-rate-limit`, CORS
- **Playback**: Official YouTube IFrame Player API + built-in Web Audio `LocalAudioPlayer` test fixture
- **Testing**: Vitest, Supertest, Socket.IO Client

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
```

## Creating & Testing a Room
1. Open `http://localhost:5173` in Browser 1 and click **Create a Room**.
2. Copy the 6-character code or `/room/<code>` invite link.
3. Open the invite link in an Incognito window or second device.
4. On the guest browser, tap **Tap to Join Audio** to satisfy mobile autoplay policies.
5. Use **Audio Only** for full tracks from Spotify Premium, or **YouTube** for video playback.

## Known Limitations
- **Spotify** is enabled by default (`ENABLE_SPOTIFY=true`). Each listener connects their own Spotify Premium account via OAuth PKCE; see [PROVIDER_LIMITATIONS.md](PROVIDER_LIMITATIONS.md). Set `ENABLE_SPOTIFY=false` to disable it.
- **Free Hosting**: Render free-tier instances sleep after inactivity (cold starts) and in-memory room state resets on restart (there is no Redis adapter yet).

### Offline notification emails

For Gmail, enable the Gmail API in a Google Cloud project and create a web OAuth client with `https://developers.google.com/oauthplayground` as an authorized redirect URI. In [OAuth Playground](https://developers.google.com/oauthplayground/), use your own OAuth credentials, select offline access, and authorize only `https://www.googleapis.com/auth/gmail.send` with the dedicated sender mailbox. Exchange the authorization code for a refresh token. For ongoing delivery, use a production OAuth configuration. External apps in testing can issue refresh tokens that expire after seven days.

Set the API server secrets `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and `GMAIL_REFRESH_TOKEN`. Set `DUET_EMAIL_PROVIDER=gmail` and `DUET_EMAIL_FROM` to the authorized mailbox address. Gmail may deliver a duplicate after an ambiguous network timeout.

For Resend, set `DUET_EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `DUET_EMAIL_FROM` (a verified sender). Both providers require `SUPABASE_SERVICE_ROLE_KEY`. Set the first URL in `CLIENT_ORIGIN` to the public Duet frontend. Run `npm run db:migrate` from `server` before starting the new release.

Signed-in listeners can turn email alerts off in Settings. A visible Duet tab reports presence every 45 seconds. After 90 seconds without a heartbeat, new account notifications qualify for email. The server checks eligibility again before sending. Messages and comments stay inside Duet. The email includes a link back to the app. The worker checks every minute while the API is running and retries eligible alerts for up to 23 hours.
