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
- Home opens on YouTube discovery. Public channel uploads are available without a key, and a configured key enables the popular feed and YouTube search.
- Android continues to use the HTTPS backend. APK generation and native device verification require the Android SDK and compatible build tools.
- YouTube playback and discovery depend on service availability and embedding rules. Popular charts, YouTube-wide search, and Data API duration metadata require a key.

## YouTube discovery references

- Ritesh Gite’s project uses popular-video and search requests, thumbnails from the video snippet, and the official iframe. Its category components render labels.
- Kenny’s project passes YouTube page tokens through its Home request and enriches search cards with duration. YT Manager uses page tokens to fetch more results near the bottom of the grid and offers a manual Load more action.
- Bobur Rustamov’s project batches video details after search and carries forward the search page token. YT Manager handles the same two requests inside FastAPI and preserves the search result order.
- Kadi Uday’s project separates feed fetching, thumbnail cards, search suggestions, and the official watch iframe. YT Manager retains its own navigation, visual design, and backend key handling.

GitHub did not report a license for any reference repository, and their trees showed no license file. Their source and assets were used only for architectural review.
