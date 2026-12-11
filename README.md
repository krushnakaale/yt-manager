# YT Manager

![React](https://img.shields.io/badge/React-18-149ECA)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688)
![SQLite](https://img.shields.io/badge/SQLite-Local%20storage-28618E)
![Electron](https://img.shields.io/badge/Electron-Windows-476985)

YT Manager is a local-first workspace for organizing YouTube links, building playlists, and picking up where you left off. It plays YouTube content through the official embedded player. The Downloads workspace handles permitted direct file links and files you already own.

## Screenshots

[Desktop Home](docs/screenshots/home.png) · [Mobile Settings](docs/screenshots/mobile-settings.png)

## Start on Windows

Install [Python 3.11–3.14](https://www.python.org/downloads/) and [Node.js 22.12 or newer with npm](https://nodejs.org/). Then double-click **`start-yt-manager.bat`**. On the first launch, the script sets up Python and frontend dependencies. It checks FastAPI, starts Vite, and opens the browser after confirming that Vite can reach FastAPI.

| File | What it does |
| --- | --- |
| `start-yt-manager.bat` | Starts the app or opens the existing instance |
| `run_dev.bat` | Runs the same launcher |
| `restart-yt-manager.bat` | Restarts the processes started by this workspace’s launcher |
| `stop-yt-manager.bat` | Stops the processes started by this workspace’s launcher |
| `build_windows.bat` | Builds the web app and verifies the packaged backend before building the x64 installer |

The default browser address is [http://localhost:5173](http://localhost:5173). FastAPI defaults to [http://127.0.0.1:8000/api/health](http://127.0.0.1:8000/api/health). If a port is in use, the launcher selects an available port and prints the actual browser URL. Use `-NoBrowser` to skip opening a tab.

Check `logs/startup.log`, `logs/backend.log`, `logs/frontend.log`, and `logs/build.log` for details. The installer is generated in `electron/dist/` and bundles the application’s Python and Electron runtimes.

## Features

- **Home** shows recently added videos, saved playback progress, and recently updated playlists. Global search searches your local library. Optional discovery requires a YouTube Data API key.
- **Library** saves canonical YouTube links, metadata, tags, categories, notes, and favourites. YouTube supplies duration when available through the Data API.
- **Playlists and History** support ordered playback, saved progress, and individual or complete history removal.
- **Downloads** supports direct URLs and owned-file imports. The queue records bytes transferred, verifies completed files with SHA-256, and resumes a partial transfer when the file server supplies a matching strong ETag and range. YouTube watch and playlist URLs are available through the embedded player.
- **Settings** includes Light, Dark, and System themes, autoplay, privacy, storage, and JSON backup. A restore merges valid library, playlist, and history records into a single transaction. Settings, secrets, and downloaded files live outside that JSON backup.

## Build and develop

For a Windows installer, run the following from the project directory. A successful build produces an x64 NSIS installer in `electron/dist/`.

```bat
build_windows.bat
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

Krushna Kale · [GitHub](https://github.com/krushnakaale) · [LinkedIn](https://www.linkedin.com/in/krushnakaale) · [Instagram](https://www.instagram.com/krushnakaale) · [Portfolio](https://krushnakaale.vercel.app)

[MIT License](LICENSE)
