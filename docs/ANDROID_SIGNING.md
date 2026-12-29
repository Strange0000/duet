# Duet Android signing — no PC needed

One-time setup so CI builds signed release APK + AAB and App Links verify.
Everything below can be done from a phone browser. **Never paste keystore
passwords, the keystore file, or its base64 into chat, a commit, or an issue.**
Values go only into GitHub Secrets and your password manager.

## Step 1 — Add 3 secrets (you choose the passwords)

Repo `Strange0000/duet` → Settings → Secrets and variables → Actions →
New repository secret. Add each of these:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_PASSWORD` | A strong password you choose (12+ characters) |
| `ANDROID_KEY_PASSWORD` | Another strong password you choose (12+ characters) |
| `ANDROID_KEY_ALIAS` | `duet` |

Save both passwords in a password manager. They cannot be recovered later;
losing them (or the keystore) means future APKs cannot update installs
signed with this key.

## Step 2 — Generate the keystore on GitHub

Actions → **Generate Android keystore (one time, no PC)** → Run workflow →
type `GENERATE` in the confirm box → Run.

- It refuses to run if `ANDROID_KEYSTORE_BASE64` already exists, so it can
  never silently replace the signing identity.
- Passwords come from the secrets in Step 1 — they are never workflow
  inputs and are never printed.

## Step 3 — Save the generated keystore as the 4th secret

1. Open the finished run. The summary shows the public **SHA-256
   fingerprint** (safe to share — it goes in `assetlinks.json`).
2. Download the `duet-keystore-base64` artifact (expires in 1 day).
3. Open `ANDROID_KEYSTORE_BASE64.txt`, copy its full contents, and add it
   as a new Actions secret named `ANDROID_KEYSTORE_BASE64`.
4. Keep a private backup of that file together with your passwords.
5. **Delete the workflow run** (Actions → the run → ⋯ → Delete workflow
   run) so the artifact copy is gone.

## Step 4 — App Links fingerprint

Put the SHA-256 fingerprint from Step 3 into
`public/.well-known/assetlinks.json`, replacing
`REPLACE_WITH_RELEASE_KEYSTORE_SHA256_FINGERPRINT` (separate PR, reviewed
before merge). After merge + deploy, verify the live
`https://duet-music-app.pages.dev/.well-known/assetlinks.json` shows the
real fingerprint.

## Step 5 — Build and verify the signed APK

1. Actions → **Duet Android APK** → Run workflow. With all four secrets set
   it builds release APK + AAB; without them it builds a debug APK.
2. Download the `duet-android-apk` artifact, install the release APK.
3. Tap a `https://duet-music-app.pages.dev/room/...` link — it should open
   Duet directly with no app chooser (App Links verified).

## Notes

- If Play Store is planned later: Play App Signing re-signs the AAB, and
  its SHA-256 fingerprint must be **added** to `assetlinks.json` alongside
  this upload-key fingerprint.
- The `release` input on the APK workflow ("Publish APK to GitHub
  Releases") is declared but not wired to any step yet.
