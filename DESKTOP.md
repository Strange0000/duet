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
