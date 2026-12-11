# YT Manager on Android

The Capacitor app is a client for the FastAPI backend. Your backend hosts the SQLite database and download queue. The Android app can save completed files to the phone with the platform filesystem APIs.

## Build

Install Android Studio, select the Android SDK platform required by the generated project's `android/variables.gradle`, and use the JDK required by its Gradle and Android Gradle Plugin versions.

```powershell
cd frontend
npm ci
npm run build
npm run android:add
npm run android:sync
npm run android:open
```

Run `android:add` once per checkout. For an existing generated project, run `android:sync` after web changes. The Android configuration step applies the YT Manager app name and launcher icon and configures native audio.

Use Android Studio to select a device and build. From `frontend/android`, the equivalent Windows debug command is `gradlew.bat assembleDebug`. Gradle normally outputs the result at `app/build/outputs/apk/debug/app-debug.apk`.

## Connect to the backend

1. Start FastAPI on your backend machine with `YTM_TOKEN` set to a private access token.
2. Put an HTTPS reverse proxy in front of the loopback service. Set `YTM_CORS=https://localhost` on FastAPI or add that origin to your existing list.
3. In Android Settings, enter the HTTPS server origin and access token, then save. The app checks the connection before storing it.

Server-hosted downloads use the backend’s filesystem. Save an approved file to the device from its completed download entry. Imported audio can use the native background player.

Standalone Android operation would require an on-device storage and download implementation exposed through Capacitor. This release continues to use the FastAPI backend. See the [testing report](TESTING-REPORT.md) for the Android verification performed.
