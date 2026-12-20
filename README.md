# YT Manager

![React](https://img.shields.io/badge/React-18-149ECA)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688)
![SQLite](https://img.shields.io/badge/SQLite-Local%20storage-28618E)
![Electron](https://img.shields.io/badge/Electron-Windows-476985)

YT Manager is a local-first workspace for organizing YouTube links, building playlists, and picking up where you left off. It plays YouTube content through the official embedded player. The Downloads workspace handles permitted direct file links and files you already own.

## Screenshots

Screenshots from the running application with live public YouTube videos and an isolated library.

### Desktop - Home discovery (light theme)

![YT Manager desktop Home with real YouTube uploads](docs/screenshots/home.png)

### Desktop - Library (dark theme)

![YT Manager saved video library in dark theme](docs/screenshots/library-dark.png)

### Mobile - Discovery and mini-player

<p>
  <img src="docs/screenshots/mobile-home.png" alt="YT Manager mobile Home" width="260" />
  <img src="docs/screenshots/mobile-player.png" alt="YT Manager mobile library with visible video mini-player" width="260" />
</p>

## Start on Windows

Double-click **`start-yt-manager.bat`**. The launcher reuses compatible Python and Node.js installations. When a runtime is missing, it uses WinGet to install Python 3.12 or Node.js LTS with npm. Then it installs Python dependencies into the project virtual environment, installs frontend dependencies from the lockfile, checks FastAPI, and opens the application in your browser.

The first run needs internet access. Windows may ask for permission to install a missing runtime. If WinGet is unavailable, install [Python 3.11–3.14](https://www.python.org/downloads/windows/) and [Node.js 22.12 or newer with npm](https://nodejs.org/en/download), then run the same BAT file.

| Command | What it does |
| --- | --- |
| `start-yt-manager.bat` | Starts the app or opens the existing instance |
| `start-yt-manager.bat Restart` | Restarts the processes started by this workspace’s launcher |
| `start-yt-manager.bat Stop` | Stops the processes started by this workspace’s launcher |
| `start-yt-manager.bat Build` | Builds the web app and verifies the packaged backend before building the x64 installer |

The default browser address is [http://localhost:5173](http://localhost:5173). FastAPI defaults to [http://127.0.0.1:8000/api/health](http://127.0.0.1:8000/api/health). If a port is in use, the launcher selects an available port and prints the actual browser URL. Use `-NoBrowser` to skip opening a tab.

Check `logs/startup.log`, `logs/backend.log`, `logs/frontend.log`, and `logs/build.log` for details. The installer is generated in `electron/dist/` and bundles the application’s Python and Electron runtimes.

The Windows source launcher also enables the backend development index at [http://127.0.0.1:8000/](http://127.0.0.1:8000/), [Swagger UI](http://127.0.0.1:8000/docs), and [OpenAPI JSON](http://127.0.0.1:8000/openapi.json). For a manually started source backend, set `YTM_ENV=development` before running it. Packaged and static-serving builds keep documentation disabled.

## Features

- **Home** shows recent public YouTube channel uploads through RSS, plus popular videos, categories, and YouTube search when a Data API key is configured. A responsive video grid supports infinite scrolling, favourites, library saving, and playback. Global search also searches your local library.
- **Library** saves canonical YouTube links, metadata, tags, categories, notes, and favourites. YouTube supplies duration when available through the Data API.
- **Playlists and History** support ordered playback, saved progress, and individual or complete history removal. The official YouTube player supports previous and next queue navigation, fullscreen, and a responsive visible mini-player while browsing the workspace.
- **Downloads** supports direct URLs and owned-file imports. The queue records bytes transferred, verifies completed files with SHA-256, and resumes a partial transfer when the file server supplies a matching strong ETag and range. YouTube watch and playlist URLs are available through the embedded player.
- **Settings** includes Light, Dark, and System themes, autoplay, privacy, storage, and JSON backup. A restore merges valid library, playlist, and history records into a single transaction. Settings, secrets, and downloaded files live outside that JSON backup.

For an authorized direct file URL, Downloads can save the original or convert it after transfer to MP4 (up to 480p, 720p, or 1080p) or MP3 (128, 192, or 320 kbps). The source launcher installs a development FFmpeg runtime with the backend dependencies. Packaged installations can enable conversion by making FFmpeg available on PATH and restarting the application.

To import your own YouTube uploads, download them from [YouTube Studio](https://studio.youtube.com/) or [Google Takeout](https://takeout.google.com/), then choose **Downloads → Import my file**. Extract a Takeout archive before importing its individual media files. For URL downloads, paste a standalone file URL you are authorized to use. YouTube watch URLs, playlist URLs, and streaming manifests are playback sources.

## Build and develop

For a Windows installer, run the following from the project directory. A successful build produces an x64 NSIS installer in `electron/dist/`.

```bat
start-yt-manager.bat Build
```

From a shell, you can also run the backend and web client separately. Run the following in two terminals from the project directory.

```powershell
python -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python.exe backend/run.py
```

```powershell
cd frontend
npm ci
npm run dev
```

See [Android setup](ANDROID.md) for generating the Capacitor project and building against an HTTPS backend. See [Architecture](ARCHITECTURE.md), [Testing report](TESTING-REPORT.md), [Development report](DEVELOPMENT-REPORT.md), and [Changelog](CHANGELOG.md) for implementation and verification details.

## Data and privacy

The launcher uses an existing workspace `.data/ytmanager.db` when present. Otherwise it uses `~/.ytmanager/ytmanager.db`. Set `YTM_DATA_DIR` to override the location. Electron keeps its own database in the application data directory. Startup migrations run in place and keep existing library data.

FastAPI binds to loopback. For remote Android access, use an authenticated HTTPS reverse proxy and set `YTM_TOKEN` on the backend. A YouTube Data API key can be stored in Settings or supplied through `YTM_YT_API_KEY`. YouTube receives requests for embeds, thumbnails, metadata, and optional discovery. Direct file hosts receive requests for the links you queue. YT Manager includes no analytics tracker.

## Developer

**Krushna Kale**

Developer of YT Manager, a local-first media workspace focused on video discovery, personal organization, and responsive playback across desktop and mobile.

[![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/krushnakaale)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/krushnakaale)
[![Instagram](https://img.shields.io/badge/Instagram-E4405F?style=for-the-badge&logo=instagram&logoColor=white)](https://www.instagram.com/krushnakaale)
[![Portfolio](https://img.shields.io/badge/Portfolio-33459D?style=for-the-badge&logo=vercel&logoColor=white)](https://krushnakaale.vercel.app)

[MIT License](LICENSE)
