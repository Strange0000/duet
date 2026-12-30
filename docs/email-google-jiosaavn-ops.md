# Email, Google sign-in and JioSaavn — dashboard ops checklist

Code fixes alone cannot finish these three. Each item below is a dashboard
step only the account owner can do. No secret values belong in git or chat.

## 1. JioSaavn catalog returns HTTP 429 (Cloudflare error 1027)

Clients no longer call `https://saavn.sumit.co/api` (a third-party
deployment, not Sumit's domain) directly. The backend proxy
`/api/jiosaavn` on duet-backend caches (10 min), dedupes and circuit-breaks
on upstream 429 for all clients at once, so one rate-limit window no longer
gets multiplied by every phone. To move off the third-party upstream
entirely, self-host the catalog API and set `JIOSAAVN_API_URL` on Render
(duet-backend → Environment) to its `/api` base, then redeploy the backend;
no frontend change or redeploy is needed. Also confirm
`ENABLE_JIOSAAVN=true` on Render, otherwise rooms do not offer JioSaavn
search and `ENABLE_JIOSAAVN=false` disables the proxy too. Auto-DJ needs
no key and no payment (Last.fm was skipped 2026-12-30 — its API is
Pro-only): picks come free from JioSaavn/Audius same-artist songs plus
iTunes artist/genre discovery resolved to YouTube, so `/api/providers`
reports `autoDj.available: true` and the room toggle works. A
`LASTFM_API_KEY` on Render is only an optional enhancement if one is ever
added; nothing is pending on it.

## 2. Email landing in Spam / not arriving

Duet sends two kinds of mail: Supabase Auth mail (confirm, reset) and
backend notification mail (Resend or Gmail worker). Fix both.

### Preferred: Resend with a verified domain

1. Resend dashboard → Domains → add your sending domain (e.g. `sumit.co`
   or a subdomain like `mail.sumit.co`).
2. Add every DNS record Resend shows (DKIM TXT/CNAMEs and the SPF TXT) at
   your DNS host exactly as shown; wait until Resend marks the domain
   Verified. Do not invent record values.
3. Add a DMARC TXT record at `_dmarc.<domain>` starting with
   `v=DMARC1; p=none; rua=mailto:<your inbox>`; move to `p=quarantine`
   after a week of clean reports.
4. Render → duet-backend → Environment: `DUET_EMAIL_PROVIDER=resend`,
   `RESEND_API_KEY` (from Resend), `DUET_EMAIL_FROM` on the verified
   domain (e.g. `Duet <no-reply@mail.sumit.co>` format is also accepted by
   Resend; the Gmail path needs a bare address). Redeploy/restart.
5. Supabase dashboard → Authentication → Emails → SMTP Settings: enable
   custom SMTP using Resend (`smtp.resend.com`, port 465, username
   `resend`, password = the Resend API key, sender on the verified
   domain). Without this, Supabase's shared sender keeps landing in Spam
   and is rate-limited. Also set the sender name to `Duet`.
6. Test: sign up with a fresh Gmail address, confirm the mail lands in
   Inbox, then use Admin → Emails test send for a notification mail.
   Check "Show original" in Gmail: SPF, DKIM and DMARC should all PASS.

### If staying on the Gmail worker

- Google Cloud Console → APIs & Services → OAuth consent screen: while the
  app is in **Testing**, refresh tokens expire after **7 days**, so mail
  silently stops every week. Publish to **In production** (the
  `gmail.send` scope is sensitive; Google may ask for verification, or use
  a Google Workspace internal app). Then regenerate `GMAIL_REFRESH_TOKEN`
  once and update Render.
- `DUET_EMAIL_FROM` must be the exact mailbox that authorized the token.

### Code-side (this PR)

- Queued alerts are no longer deleted while email is unconfigured, and
  expiry moved from 23 hours to 7 days (revalidated before late sends).
- `List-Unsubscribe` header points at `/settings` on both providers.
- Provider HTTP status is logged on failure (401/403 key/domain,
  429 rate limit, 422 invalid from/to) — check Render logs first.

## 3. Google sign-in blocked for the public

1. Google Cloud Console → OAuth consent screen: User type **External**,
   Publishing status must be **In production**, not Testing. In Testing,
   only listed test users can sign in and everyone else is blocked.
   Basic scopes (email/profile/openid) need no Google verification review.
2. Google Cloud → Credentials → the Web OAuth client: Authorized redirect
   URI must include the Supabase callback
   `https://<project-ref>.supabase.co/auth/v1/callback` exactly.
3. Supabase dashboard → Authentication → Providers → Google: enabled, with
   that client's ID/secret. Authentication → URL Configuration:
   - Site URL: `https://duet-music-app.pages.dev`
   - Redirect URLs (add all):
     - `https://duet-music-app.pages.dev/profile`
     - `https://duet-music-app.pages.dev/studio`
     - `in.sumitjaiswal.duet://auth-callback` (Android app)
     - `duet://auth-callback` (Windows desktop app)
   Missing entries make Supabase fall back to the Site URL, so the session
   never reaches the app.
4. Test in order: web Google sign-in, Android APK Google sign-in (Custom
   Tab should return into the app on /profile), desktop Google sign-in,
   and a Google account that is **not** a listed test user.

## 4. Render environment declarations

`render.yaml` now declares every backend env name the code reads
(`RESEND_API_KEY`, `GMAIL_*`, `SPOTIFY_*`, `LIVEKIT_*`, `VAPID_*`,
`ADMIN_*`, `LASTFM_API_KEY`, `ENABLE_JIOSAAVN`) with `sync: false`, so a
Blueprint sync prompts for values instead of silently dropping them.
Existing dashboard values are kept; fill any blanks after syncing.
