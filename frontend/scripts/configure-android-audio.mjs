import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = process.env.CAPACITOR_ANDROID_APP_DIR || path.join(frontendDir, "android", "app");
const manifestPath = path.join(appDir, "src", "main", "AndroidManifest.xml");
const stringsPath = path.join(appDir, "src", "main", "res", "values", "strings.xml");

if (!existsSync(manifestPath) || !existsSync(stringsPath)) {
  throw new Error("Android project files are missing. Run `npm run android:add` first.");
}

let manifest = readFileSync(manifestPath, "utf8");
const permissions = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  "android.permission.WAKE_LOCK",
];
for (const permission of permissions) {
  if (!manifest.includes(`android:name="${permission}"`)) {
    const applicationIndex = manifest.indexOf("<application");
    if (applicationIndex < 0) throw new Error("AndroidManifest.xml has no <application> element.");
    manifest = `${manifest.slice(0, applicationIndex)}    <uses-permission android:name="${permission}" />\n${manifest.slice(applicationIndex)}`;
  }
}

if (!manifest.includes("us.mediagrid.capacitorjs.plugins.nativeaudio.AudioPlayerService")) {
  const applicationEnd = manifest.lastIndexOf("</application>");
  if (applicationEnd < 0) throw new Error("AndroidManifest.xml has no closing </application> element.");
  const service = `        <service
            android:name="us.mediagrid.capacitorjs.plugins.nativeaudio.AudioPlayerService"
            android:description="@string/audio_player_service_description"
            android:foregroundServiceType="mediaPlayback"
            android:exported="true">
            <intent-filter>
                <action android:name="androidx.media3.session.MediaSessionService" />
            </intent-filter>
        </service>
`;
  manifest = `${manifest.slice(0, applicationEnd)}${service}${manifest.slice(applicationEnd)}`;
}
manifest = manifest.replace(/android:(icon|roundIcon)="[^"]+"/g,
  (_match, attribute) => `android:${attribute}="@drawable/yt_manager_launcher"`);
writeFileSync(manifestPath, manifest);

const drawable = path.join(appDir, "src", "main", "res", "drawable");
mkdirSync(drawable, { recursive: true });
writeFileSync(path.join(drawable, "yt_manager_launcher.xml"), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="48dp" android:height="48dp" android:viewportWidth="48" android:viewportHeight="48">
    <path android:fillColor="#33459D"
        android:pathData="M12,0H36Q48,0 48,12V36Q48,48 36,48H12Q0,48 0,36V12Q0,0 12,0Z" />
    <path android:fillColor="#FFFFFF" android:pathData="M11,14L25,24L11,34Z" />
    <path android:strokeColor="#DCE3FF" android:strokeWidth="2.5" android:strokeLineCap="round"
        android:pathData="M30,18H37M30,24H37M30,30H37" />
</vector>
`);

let strings = readFileSync(stringsPath, "utf8").replace(
  /(<string name="(?:app_name|title_activity_main)">)[^<]*(<\/string>)/g,
  "$1YT Manager$2",
);
if (!strings.includes('name="audio_player_service_description"')) {
  const resourcesEnd = strings.lastIndexOf("</resources>");
  if (resourcesEnd < 0) throw new Error("strings.xml has no closing </resources> element.");
  strings = `${strings.slice(0, resourcesEnd)}    <string name="audio_player_service_description">Allows for audio to play in the background.</string>\n${strings.slice(resourcesEnd)}`;
}
writeFileSync(stringsPath, strings);
