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

Duet sends two kinds of mail, from two different senders. Both need the
owner steps; fixing one does not fix the other:

1. **Notification mail** (messages, invites, follows…) — the backend Gmail
   worker below.
2. **Auth mail** (email confirmation, password reset) — Supabase Auth,
   covered under "Supabase Auth mail" below.

### Notification mail: Gmail worker (current setup, no domain owned)

This is the live configuration: `DUET_EMAIL_PROVIDER=gmail`,
`DUET_EMAIL_FROM=team.duetmusic@gmail.com`, and the three `GMAIL_*` secrets
on Render. Sending from a real gmail.com mailbox through the Gmail API is
authenticated by Google itself (SPF/DKIM/DMARC for gmail.com pass), so the
remaining spam risk is reputation and identity consistency, not DNS. Code
cannot fix reputation; these owner steps are what move it:

1. **Pending owner step (deferred, do when ready): publish the OAuth
   consent screen.** Google Cloud Console → Google Auth Platform →
   Audience: User type **External**, then **Publish app** so the status is
   **In production** instead of **Testing**. While it is in Testing,
   refresh tokens expire after **7 days** and mail silently stops every
   week (Render logs now show `invalid_grant` when that happens).
   Publishing is instant and is not the same as Google verification: the
   `gmail.send` scope is sensitive, so the app can stay unverified —
   only the team mailbox ever authorizes it, and an "unverified app"
   warning during that one re-authorization is expected. **After**
   publishing, regenerate `GMAIL_REFRESH_TOKEN` once (a token issued
   while in Testing keeps its 7-day expiry even after publishing) and
   update it in Render → duet-backend → Environment. If this consent
   screen is the same Google Cloud project as Google sign-in (section 3),
   this one publish covers both; check the project name in both places.
2. `DUET_EMAIL_FROM` must be the exact mailbox that authorized the token
   (`team.duetmusic@gmail.com`). A different From is rewritten or rejected
   by Gmail and looks spoofed. Admin → Emails shows the configured
   From/Reply-To so this can be checked without opening Render.
   `DUET_EMAIL_REPLY_TO` is optional; unset means replies go to the From
   mailbox. Never use a no-reply address.
3. In that Google account, set the account name to **Duet** (Google
   Account → Personal info) and add a profile photo. Gmail may show the
   account name over the header display name, and a named, pictured sender
   is trusted more than a bare address.
4. Keep the mailbox real: read and answer replies, clear bounces, and
   never send to unverified addresses. Consumer Gmail also caps sending
   at roughly 500 recipients/day; a `dailyLimitExceeded` or
   `rateLimitExceeded` code in Render logs means that cap, not a code bug.
5. Warm up gently: ask the first recipients to move the mail out of Spam
   ("Not spam") and add the address to contacts. Do not blast
   announcements to everyone at once from a young mailbox.
6. Test after every change: Admin → Emails → send test to your own inbox,
   open it (check Spam too), and in Gmail use "Show original": SPF, DKIM
   and DMARC PASS, From/Reply-To both `team.duetmusic@gmail.com`.

### Supabase Auth mail (confirmation / password reset)

Supabase's built-in sender is shared, heavily rate-limited and lands in
Spam. Until a domain exists, the interim fix is custom SMTP through the
same team Gmail mailbox (sending through Gmail itself keeps Google's
authentication, so no DNS is needed):

1. Sign in to Google as `team.duetmusic@gmail.com` → myaccount.google.com
   → Security: turn on **2-Step Verification** (required for App
   Passwords), then **App passwords** → create one named `Supabase`.
   Google shows a 16-character password once.
2. Supabase dashboard → Authentication → Emails → SMTP Settings → enable
   custom SMTP:
   - Sender email: `team.duetmusic@gmail.com` (must equal the username)
   - Sender name: `Duet`
   - Host: `smtp.gmail.com`, Port: `587`
   - Username: `team.duetmusic@gmail.com`
   - Password: the App Password from step 1, pasted only into Supabase.
3. Supabase → Authentication → Rate Limits: raise the email rate limit
   from the built-in sender's tiny default (the Gmail cap of roughly
   500/day is shared with notification mail, so keep the hourly limit
   modest, e.g. 30–60).
4. Authentication → Providers → Email: keep **Confirm email** on, and
   check the confirmation/reset templates name Duet plainly.
5. Test with a fresh address (section 3, step 4): confirmation and reset
   mail should arrive from Duet <team.duetmusic@gmail.com>; check Inbox
   and Spam, and "Show original" for SPF/DKIM/DMARC PASS.

### Later, with a domain: Resend (preferred long-term)

No domain is owned today, so Resend domain verification is not possible
yet. When a domain is bought, this replaces both senders above:

1. Resend dashboard → Domains → add the sending domain (or a subdomain
   like `mail.<domain>`).
2. Add every DNS record Resend shows (DKIM and SPF) at the DNS host
   exactly as shown; wait until Resend marks the domain Verified. Do not
   invent record values.
3. Add a DMARC TXT record at `_dmarc.<domain>` starting with
   `v=DMARC1; p=none; rua=mailto:<your inbox>`; move to `p=quarantine`
   after a week of clean reports.
4. Render → duet-backend → Environment: `DUET_EMAIL_PROVIDER=resend`,
   `RESEND_API_KEY` (from Resend), `DUET_EMAIL_FROM` on the verified
   domain (bare address or `Duet <team@mail.<domain>>`; both providers
   parse either form, and a monitored mailbox beats no-reply).
   Redeploy/restart.
5. Supabase → Authentication → Emails → SMTP Settings: switch custom SMTP
   to Resend (`smtp.resend.com`, port 465, username `resend`, password =
   the Resend API key, sender on the verified domain, sender name `Duet`).
6. Re-run the tests in section 3, step 4, including "Show original":
   SPF, DKIM and DMARC should all PASS on the new domain.

### Code-side (already in the app)

- Queued alerts are not deleted while email is unconfigured, and expiry
  is 7 days (revalidated before late sends). A malformed From/Reply-To
  counts as unconfigured, so the queue is held instead of burning retries.
- `List-Unsubscribe` header points at `/settings` on both providers.
- Provider HTTP status and Google's error code (`invalid_grant`,
  `invalid_client`, `dailyLimitExceeded`, …) are logged on failure —
  never the token, recipient or message body. Check Render logs first.
- Gmail messages carry a named From (bare or `Duet <address>` values both
  parse), a monitored Reply-To (`DUET_EMAIL_REPLY_TO`, defaulting to the
  From mailbox), Date, a stable Message-ID on the sending domain,
  `Auto-Submitted: auto-generated`, and matching plain-text + HTML parts
  whose footer says why the mail arrived and how to turn alerts off.
- Subjects name the app and event plainly (e.g. "New direct message on
  Duet") instead of vague "You have a new ..." sentences.
- Access tokens are reused until shortly before Google expires them, a
  mid-batch 401 refreshes and resends once, and concurrent sends share
  one refresh.

## 3. Google sign-in for everyone

The app code already sends the right return URLs (web `/profile` and
`/studio`, Android `in.sumitjaiswal.duet://auth-callback`, Windows
`duet://auth-callback`), so no app update is needed for this section —
only the dashboard settings below. There are two redirect hops and they
are easy to mix up: Google returns the user to **Supabase**, then
Supabase returns them to **the app**.

1. **Pending owner step (deferred, do when ready): publish the OAuth
   consent screen.** Google Cloud Console → Google Auth Platform →
   Audience: User type **External**, Publishing status **In production**
   (Publish app), not Testing. In Testing only listed test users can
   sign in and everyone else is blocked. Sign-in uses only the basic
   scopes (openid/email/profile), which need no Google verification
   review. If this is the same project as the Gmail worker (section 2),
   one publish covers both. Branding, if asked: app name `Duet`, support
   email `team.duetmusic@gmail.com`, homepage
   `https://duet-music-app.pages.dev`, privacy policy
   `https://duet-music-app.pages.dev/privacy`. If Google asks to verify
   ownership of the pages.dev domain, leave those optional fields blank
   rather than blocking the publish — basic-scope sign-in does not need
   domain verification.
2. Google Cloud → Clients → the **Web application** OAuth client whose ID
   is saved in Supabase:
   - Authorized redirect URIs: exactly the Supabase callback shown on
     Supabase's Google provider page,
     `https://<project-ref>.supabase.co/auth/v1/callback`. The app's own
     URLs (website, Android deep link) do **not** go here.
   - Authorized JavaScript origins: `https://duet-music-app.pages.dev`.
3. Supabase dashboard → Authentication → Providers → Google: enabled,
   with that client's ID and secret (secret pasted only into Supabase).
   Then Authentication → URL Configuration:
   - Site URL: `https://duet-music-app.pages.dev`
   - Redirect URLs (add all — these are the exact URLs the code sends
     for Google sign-in, email confirmation and password reset):
     - `https://duet-music-app.pages.dev/profile`
     - `https://duet-music-app.pages.dev/studio`
     - `in.sumitjaiswal.duet://auth-callback` (Android app)
     - `duet://auth-callback` (Windows desktop app)
   A missing entry makes Supabase fall back to the Site URL, so the
   session never reaches the app (the classic "Google sign-in opens the
   website instead of the app" bug).
4. Test with a Google account that is **not** a listed test user:
   - Web: Google sign-in lands back on `/profile`, signed in.
   - Android APK: Google sign-in opens a Custom Tab and returns into the
     app signed in (not the website).
   - Windows app: Google sign-in returns into the desktop app.
   - Email: sign up with a fresh address, confirm from the email link
     (check Inbox and Spam), then request a password reset and open that
     link; both should land back in the same place you started (app or
     website).

## 4. Render environment declarations

`render.yaml` declares every backend env name the code reads
(`RESEND_API_KEY`, `GMAIL_*`, `DUET_EMAIL_FROM`, `DUET_EMAIL_REPLY_TO`,
`SPOTIFY_*`, `LIVEKIT_*`, `VAPID_*`, `ADMIN_*`, `LASTFM_API_KEY`,
`ENABLE_JIOSAAVN`) with `sync: false`, so a Blueprint sync prompts for
values instead of silently dropping them. Existing dashboard values are
kept; fill any blanks after syncing.
