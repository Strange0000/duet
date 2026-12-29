# Email, Google sign-in and JioSaavn — dashboard ops checklist

Code fixes alone cannot finish these three. Each item below is a dashboard
step only the account owner can do. No secret values belong in git or chat.

## 1. JioSaavn catalog returns HTTP 429 (Cloudflare error 1027)

`https://saavn.sumit.co/api` is rate-limited/quota-exhausted at Cloudflare,
so every search/playback request fails before it reaches the catalog.
PR #114 (shared cached client, dedupe, 429 circuit breaker,
`VITE_JIOSAAVN_API_URL`) reduces request volume but cannot un-limit the
deployment. Pick one:

- Cloudflare dashboard → the `saavn.sumit.co` zone/Worker → raise or remove
  the rate-limiting rule / Workers quota that returns error 1027, then
  re-test `GET /api/search/songs?query=test&limit=1` expecting HTTP 200.
- Or deploy the catalog API somewhere else, set `VITE_JIOSAAVN_API_URL` to
  its `/api` base in Cloudflare Pages (frontend) env, and redeploy Pages.
- Also confirm `ENABLE_JIOSAAVN=true` on the Render backend (now declared
  in `render.yaml`), otherwise hosts/guests do not see JioSaavn search.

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
   domain (bare address or `Duet <team@mail.sumit.co>`; both providers
   parse either form, and a monitored mailbox beats no-reply).
   Redeploy/restart.
5. Supabase dashboard → Authentication → Emails → SMTP Settings: enable
   custom SMTP using Resend (`smtp.resend.com`, port 465, username
   `resend`, password = the Resend API key, sender on the verified
   domain). Without this, Supabase's shared sender keeps landing in Spam
   and is rate-limited. Also set the sender name to `Duet`.
6. Test: sign up with a fresh Gmail address, confirm the mail lands in
   Inbox, then use Admin → Emails test send for a notification mail.
   Check "Show original" in Gmail: SPF, DKIM and DMARC should all PASS.

### If staying on the Gmail worker (current setup, no domain owned)

This is the live configuration: `DUET_EMAIL_PROVIDER=gmail`,
`DUET_EMAIL_FROM=team.duetmusic@gmail.com`, and the three `GMAIL_*` secrets
on Render. Sending from a real gmail.com mailbox through the Gmail API is
authenticated by Google itself (SPF/DKIM/DMARC for gmail.com pass), so the
remaining spam risk is reputation and identity consistency, not DNS. Code
cannot fix reputation; these owner steps are what move it:

1. Google Cloud Console → APIs & Services → OAuth consent screen: while the
   app is in **Testing**, refresh tokens expire after **7 days**, so mail
   silently stops every week. Publish to **In production** (the
   `gmail.send` scope is sensitive; Google may ask for verification, or use
   a Google Workspace internal app). Then regenerate `GMAIL_REFRESH_TOKEN`
   once and update Render. Render logs now say `invalid_grant` when this
   bites, instead of a bare HTTP status.
2. `DUET_EMAIL_FROM` must be the exact mailbox that authorized the token
   (`team.duetmusic@gmail.com`). A different From is rewritten or rejected
   by Gmail and looks spoofed. Admin → Emails now shows the configured
   From/Reply-To so this can be checked without opening Render.
3. In that Google account, set the account name to **Duet** (Google
   Account → Personal info) and add a profile photo. Gmail may show the
   account name over the header display name, and a named, pictured sender
   is trusted more than a bare address.
4. Keep the mailbox real: read and answer replies (Reply-To points at the
   same mailbox), clear bounces, and never send to unverified addresses.
   Consumer Gmail also caps sending at roughly 500 recipients/day; a
   `dailyLimitExceeded` or `rateLimitExceeded` code in Render logs means
   that cap, not a code bug.
5. Warm up gently: ask the first recipients to move the mail out of Spam
   ("Not spam") and add the address to contacts. Do not blast
   announcements to everyone at once from a young mailbox.
6. Supabase Auth mail (confirm/reset) is a separate sender and is usually
   the worse spam offender. Without a domain it cannot use custom SMTP
   with aligned SPF/DKIM, so expect some of it in Spam until a domain
   exists; the Resend path above is the long-term fix for both senders.
7. Test after every change: Admin → Emails → send test to your own inbox,
   open it, and check Gmail "Show original": SPF, DKIM and DMARC PASS,
   From/Reply-To both `team.duetmusic@gmail.com`.

### Code-side

- Queued alerts are no longer deleted while email is unconfigured, and
  expiry moved from 23 hours to 7 days (revalidated before late sends).
- `List-Unsubscribe` header points at `/settings` on both providers.
- Provider HTTP status is logged on failure (401/403 key/domain,
  429 rate limit, 422 invalid from/to) — check Render logs first.
- Gmail messages now carry a named From (bare or `Duet <address>` values
  both parse), a monitored Reply-To (`DUET_EMAIL_REPLY_TO`, defaulting to
  the From mailbox), Date, a stable Message-ID on the sending domain,
  `Auto-Submitted: auto-generated`, and matching plain-text + HTML parts
  whose footer says why the mail arrived and how to turn alerts off.
- Subjects name the app and event plainly (e.g. "New direct message on
  Duet") instead of vague "You have a new ..." sentences.
- Access tokens are reused until shortly before Google expires them, a
  mid-batch 401 refreshes and resends once, and Google's error code
  (`invalid_grant`, `invalid_client`, `dailyLimitExceeded`, ...) is logged
  without ever logging the token or recipient.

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
