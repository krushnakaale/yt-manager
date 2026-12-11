# Development report

## Audit

The worktree started clean. The existing architecture already supported React, FastAPI, SQLite, Electron, and Capacitor, so the implementation stayed within that stack.

The shipped backend virtual environment was created on another Windows installation. Its `pyvenv.cfg` pointed to a Python executable that no longer existed. The old BAT launched that interpreter, waited three seconds, then opened the browser without checking FastAPI. Fixed port assumptions also prevented startup when a listener was already present. An existing Windows dependency folder additionally held a locked native build binary.

The backend audit found that JSON restore committed videos, playlists, and history separately, playlist order accepted repeated IDs, and allowed direct downloads could collide on the same destination. The earlier download UI submitted YouTube extraction jobs with format and quality controls. The renderer used more than one product name.

## Implementation order

1. Audit existing routes, data model, frontend entry points, and native configuration.
2. Preserve SQLite data and make schema and backup changes transactional.
3. Repair library, Home, playlists, and history, and simplify authorized downloads.
4. Apply common branding and appearance across desktop, mobile, and startup.
5. Build a health-gated Windows launcher and package the existing Electron sidecar.
6. Verify backend, browser, Windows build, and Android project generation.

The managed launcher installs dependencies after an import or lockfile check, identifies its processes by executable and start time, and verifies both HTTP servers against the launch ID. An unusable virtual environment or unmanaged frontend dependencies are preserved under a backup name. Windows Vite dependencies stay in the project and can be regenerated with npm.

## Decisions and limitations

- The Windows launcher chooses an existing workspace database before the default home-directory database. `YTM_DATA_DIR` takes precedence.
- Light, Dark, and System replace the legacy custom and neon presets. The previous Light or Dark setting and reduced-motion preference are retained. Older nonstandard presets map to Dark.
- YouTube extraction, transcoding, playlist download ranges, and per-download destination fields were removed. Direct files use the configured managed destination. An old task outside that folder may require selecting its original folder to resume.
- Home shows the local library first. The earlier YouTube feed and channel tools are available from the optional discovery panel.
- Android continues to use the HTTPS backend. APK generation and native device verification require the Android SDK and compatible build tools.
- YouTube playback and discovery depend on YouTube service availability and embedding rules. An API key is needed to verify live discovery and duration.
