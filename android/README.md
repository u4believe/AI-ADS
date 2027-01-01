# Craft for Android

The owner's app: sign in with an emailed code, answer the business interview, run a campaign step by step
(offers, angles, hooks, ads), copy the finished package, see connected-account results, and get a notification
when each step is ready. The creative studio, publishing, website ads and the back office stay on the website.

Kotlin, Jetpack Compose, OkHttp and kotlinx.serialization. It talks to Craft's versioned mobile API (`/api/v1/…`,
written down in `docs/api/openapi.json`), signs in with short-lived access tokens and single-use refresh tokens, and keeps them encrypted with a
key in the Android Keystore.

## Build on Windows (WSL) or any Linux/macOS machine

You need JDK 17+ and the Android SDK (Android Studio installs both; on the command line, `sdkmanager
"platforms;android-37.0" "platform-tools"`).

```
cd android
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest    # unit tests
```

Install the debug build on a phone with USB debugging on: `adb install app/build/outputs/apk/debug/app-debug.apk`.

## Settings (`gradle.properties`, or `-P…` on the command line)

| Setting | What it is |
| --- | --- |
| `craft.apiBase` | The mobile API: the mobile service's address once it runs on its own (`npm run mobile-api`, see `docs/teams.md`), or the web app's address in one-process mode. `http://10.0.2.2:3000` reaches `npm run dev` on your computer from the Android emulator. For a real phone use your live address (`https://…`); release builds only allow HTTPS. |
| `craft.webBase` | The website's address, for the links that open the website. Only needed once the mobile API has an address of its own; otherwise `craft.apiBase` is used. |
| `craft.firebase.appId`, `apiKey`, `projectId`, `senderId` | Push notifications. Create a Firebase project, add an Android app with package `ng.craft.app`, and copy the values from Project settings → Your apps. Left empty, the app works without notifications. |

The server also needs `FIREBASE_SERVICE_ACCOUNT_JSON` (Project settings → Service accounts → Generate new private key)
to send notifications. Without it, on a developer machine, notifications are printed in the worker's log.

## Release

1. Create an upload key once: `keytool -genkeypair -v -keystore craft-upload.jks -alias craft -keyalg RSA -keysize 2048 -validity 10000`. Keep it safe and out of git.
2. `./gradlew bundleRelease -Pcraft.apiBase=https://your-domain` and sign the bundle with that key (or set up signing in `app/build.gradle.kts`).
3. Upload `app/build/outputs/bundle/release/app-release.aab` to Google Play Console (one-time $25 developer fee).
