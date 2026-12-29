# Android APK workflow — Node 24 update

GitHub runners no longer provide Node 20 for JavaScript actions. Update `.github/workflows/android-apk.yml`:

- `actions/checkout@v4` -> `actions/checkout@v7`
- `actions/setup-node@v4` -> `actions/setup-node@v7`
- `node-version: 22` -> `node-version: 24`
- `actions/setup-java@v4` -> `actions/setup-java@v6`
- `actions/upload-artifact@v4` -> `actions/upload-artifact@v7`

The Muse GitHub App cannot push workflow files (403, no `workflows` permission), so paste/upload the prepared `android-apk.yml` into `.github/workflows/` on branch `ci/android-apk-node24` via GitHub web, then run the Duet Android APK workflow and verify a signed release APK/AAB artifact.
