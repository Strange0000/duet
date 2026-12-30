# Duet — Deployment Guide

## Recommended Topology
- **Backend**: Render Web Service (`server/` root directory) using [render.yaml](render.yaml)
- **Frontend**: Netlify (`https://duet-music.netlify.app/`)
- **Room state**: In-memory only — rooms are lost on server restart. There is no Redis/Mongo adapter yet, so do not set `REDIS_URL` or `MONGODB_URI`.

## Backend Environment Variables
- `PORT=3001`
- `NODE_ENV=production`
- `CLIENT_ORIGIN=https://your-duet-frontend.example.com`
- `YOUTUBE_API_KEY=<optional YouTube Data API v3 key>`
- `ROOM_TTL_SECONDS=86400`
- `MAX_ROOM_PARTICIPANTS=2`
- `ENABLE_SPOTIFY=true`

## Frontend Environment Variables
- `VITE_API_URL=https://your-duet-backend.onrender.com`
- `VITE_SOCKET_URL=https://your-duet-backend.onrender.com`

## Health & Readiness Checks
- `GET /health` → returns `{ status: "ok", activeRooms, uptimeSec }`
- `GET /ready` → returns `{ ready: true, storage, providers }`

## Optional accounts and pictures

1. Create a Supabase project. In Authentication, enable Email with password and configure confirmation and password reset email delivery. Set the production site URL and allow the exact `/profile` callback URLs for your production and development frontends.
2. For Google sign-in, enable the Google provider in Supabase and enter your Google OAuth client details there. Register the callback URL shown by Supabase with Google.
3. Create a public Storage bucket named `avatars`. Profile pictures are visible to anyone who has the image URL. Keep ordinary client writes disabled. Duet's server checks the user's session, validates the image, and writes only to that user's folder.
4. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` on Render. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` on Cloudflare Pages and rebuild. The service role key belongs only on the backend. For scheduled and live rooms, point both `VITE_API_URL` and `VITE_SOCKET_URL` to the deployed backend.
5. Apply the Prisma migrations to the existing Neon database so Duet can save account profiles and room avatars. Run `npm run db:migrate` from `server/` if your deploy does not already run migrations.

Supabase's Free plan includes 50,000 monthly active users, 1 GB of file storage, and 5 GB each of uncached and cached egress. Duet keeps profile rows in Neon. [Supabase pricing](https://supabase.com/pricing)

## Hosting Caveats
- Free-tier web services spin down after inactivity, causing 30–50s cold starts and dropping active WebSocket connections.
- In-memory room storage is ephemeral across server restarts.

## Experimental JioSaavn-compatible room audio

Set ENABLE_JIOSAAVN=true on the server to show YouTube and JioSaavn in the host’s Add panel in ordinary rooms. YouTube stays selected until the host chooses JioSaavn. Guests can opt in to search with ?saavn=1 and opt out with ?saavn=0. A configured frontend catalog takes precedence. Use only a catalog and recordings for which you have permission to search and stream in shared rooms. This adapter follows the [unofficial API schema](https://github.com/sumitkolhe/jiosaavn-api). It does not grant rights to JioSaavn content. [JioSaavn terms](https://corporate.saavn.com/terms/) restrict unofficial access.

For a local test catalog set VITE_JIOSAAVN_API_URL=http://127.0.0.1:4490/api in the frontend environment and ENABLE_JIOSAAVN=true in the server environment. Restart both. Use a separate port for Duet. The URL is public in the client build, so never include credentials. Guests can join normally. A shared JioSaavn track uses the configured catalog or the fixed trial endpoint for playback, without enabling guest search.

Under Room → Add, select JioSaavn. The catalog must allow browser CORS and return data.results for GET /search/songs?query=...&limit=10 and a data array for GET /songs/:id. Song objects contain id, name, artists.primary, duration in seconds and downloadUrl entries with url. Only catalog-origin or HTTPS saavncdn.com media is accepted. Supply seekable audio with byte-range support. Each browser resolves its own URL when a queued song becomes current.

JioSaavn search/playback goes through the backend proxy (`GET /api/jiosaavn/search/songs`, `/api/jiosaavn/songs/:id` on duet-backend); clients never call the third-party catalog directly. The proxy caches for 10 minutes, dedupes identical requests, and pauses upstream calls for 5 minutes after an upstream 429 (answering an honest 429 meanwhile). If it fails for everyone, check the proxy first: `curl 'https://duet-backend-x9tm.onrender.com/api/jiosaavn/search/songs?query=test&limit=1'`. A 429 means the upstream catalog is rate-limited — set `JIOSAAVN_API_URL` on Render to a healthy/self-hosted catalog `/api` base and redeploy the backend only (no frontend change). `ENABLE_JIOSAAVN=false` on Render is the kill switch.

Before enabling any live catalog, test on physical iPhones with two listeners, including lock/unlock, background track changes and reconnection. Safari can suspend the room connection. No live catalog or device validation is implied by the automated tests.

## Room music search and temporary uploads

The Add panel searches YouTube, enabled JioSaavn catalogs and public Audius tracks. A single-provider filter limits where typed queries are sent. Audius streams resolve from an ID on each device. No audio from these catalogs is proxied through the room server. Background playback depends on browser and device policy.

Hosts can share MP3s they have permission to distribute. Files are held in the room server process, limited to 10 MiB per file, three per room and six per instance including in-flight uploads. Only connected room participants with a matching bearer session can fetch them. Room closure cuts off access immediately. A minute sweep frees closed-room buffers and removes unqueued files after a two-minute grace period. Server restarts drop all uploaded audio and remove its queue entries during restoration. Participants may keep copies of media they receive. Use invite-only rooms to restrict who can join.
