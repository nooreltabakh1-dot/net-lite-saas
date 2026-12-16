# Net Lite Android (Trusted Web Activity)

This folder contains the initial Bubblewrap configuration for the Android wrapper.
The Android app opens the existing Net Lite merchant PWA; it does not create a second
backend, database, or customer login system.

## Fixed app identity

- App name: Net Lite – نت لايت
- Android application ID: `com.netlite.app`
- Production origin: `https://net.lite1.workers.dev`
- Start path: `/dashboard`
- Web manifest: `https://net.lite1.workers.dev/manifest.webmanifest`

## Generate the Android project

Use Node.js 18+ and Bubblewrap CLI on a computer with the Android build tools available:

1. Install Bubblewrap CLI: `npm install -g @bubblewrap/cli`.
2. From this folder, run `bubblewrap init --manifest https://net.lite1.workers.dev/manifest.webmanifest`.
3. Confirm the application ID is exactly `com.netlite.app`, and confirm the app name, icon and start URL.
4. Let Bubblewrap generate a signing key locally. Keep the keystore and its passwords private; never commit them to GitHub.
5. Build a test APK/AAB only after the generated Android project and signing setup have been verified.

The committed `twa-manifest.json` is a starting configuration reference. Bubblewrap's
interactive `init` command should generate the complete Android Gradle project and its
local signing key; do not assume this file alone is a buildable Android project.

## Digital Asset Links (required for fullscreen TWA)

Do not create `/.well-known/assetlinks.json` with a placeholder fingerprint.
After signing is configured and Play App Signing is enabled, obtain the actual SHA-256
fingerprint from Google Play Console and publish the matching Digital Asset Links file.
The Play App Signing certificate fingerprint may differ from the upload-key fingerprint.

## Security

- Never commit `android.keystore`, passwords, service-account JSON, or private signing material.
- Do not change the Net Lite Worker, Supabase schema, queues, consumers, or merchant web app
  as part of this Android wrapper setup.
- Google Play Console enrollment and publication are intentionally deferred until the app
  is built and tested.
