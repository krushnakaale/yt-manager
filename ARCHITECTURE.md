# YT Manager architecture

| Layer | Responsibility |
| --- | --- |
| React and Vite | Hash navigation, video library, playlists, theme and search preferences, and one persistent YouTube player |
| FastAPI | Loopback HTTP API, metadata retrieval, settings, authenticated remote access, and managed transfers |
| SQLite and SQLAlchemy | Library, playlist ordering, watch history, download state, and server settings |
| PowerShell launcher | Toolchain preparation, process ownership, port selection, logging, health checks, and packaging |
| Electron | Windows startup window, loopback sidecar lifecycle, and native folder controls |
| Capacitor | Android web container, HTTPS connection, filesystem integration, and imported audio playback |

In development, browser requests to `/api` go through Vite’s loopback proxy. The Windows package serves the built React app from the bundled backend and uses a separate token for each Electron launch. The health endpoint carries a launch identifier so the shell can verify that it reached its own sidecar.

SQLite enables foreign keys and write-ahead logging. Startup migrations run under a SQLite write lock and maintain a schema version. JSON restore validates the backup and commits library, playlist, and watch history updates together.

Download workers validate each URL and redirect, connect to a checked public address, and preserve the original host for TLS validation. Partial files use HTTP Range with a strong validator when possible. Completed files carry a SHA-256 digest. Browser and Android clients request completed files through the backend.

The browser artwork is an original SVG. The Windows ICO and Android vector use the same playback and list shapes.
