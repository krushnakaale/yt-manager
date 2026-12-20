# YT Manager verification report

## Local verification

| Check | Result |
| --- | --- |
| Backend pytest | 12 passed. Covered token checking, invalid YouTube URLs, duplicate videos, playlist order and deletion, watch-history settings, backup rollback and round trip, direct-link validation, import integrity, and queue state transitions. |
| Browser Playwright | 10 passed in Microsoft Edge. Tested navigation and branding at 320, 375, 390, 430, 768, 1024, 1366, and 1920 px. The suite also checked a phone landscape viewport, the three theme modes, restore, library search, mini-player persistence and cleanup, playlist creation and membership, watch history, invalid input, and offline state. |
| Windows launcher | Verified from a clean workspace whose path contains spaces, launched from a different working directory. Installed missing Python and JavaScript dependencies. Recovered the original workspace’s unusable virtual environment. Repeated launch reused the same processes. Restart preserved SQLite records, and shutdown released both ports. |
| Port conflicts | Temporary listeners owned by the QA process occupied 8000 and 5173. The launcher chose alternate ports, passed health checks through Vite, and left both listeners running. |
| Production build | Vite built the production assets. The measured build took 366 ms, and its main JavaScript asset was 176.09 kB, or 56.83 kB gzip. |
| Packaged backend | PyInstaller produced the standalone executable. The build script verified its health response and the built frontend against an isolated SQLite database. |
| Authorized HTTPS transfer | Downloaded the repository’s public license into an isolated managed folder and verified its recorded SHA-256 against the 1,068-byte file. |
| Windows installer | Built the unsigned Windows x64 NSIS installer. In a temporary install path, verified the executable’s product name, the Electron title, sidecar authentication, playlist creation, retention after restart, shutdown, and uninstall. |
| Android | Generated and synced the Capacitor project. Verified the launcher icon references, YT Manager label, and HTTPS-only configuration. APK and device verification require the Android SDK and matching build tools, which were unavailable on this host. |

## Dependency review

`npm audit --omit=dev` reported zero advisories in the production npm dependency trees at verification time. The full audit reported six entries in the frontend tooling tree, principally the Capacitor CLI chain, and twelve in the Electron packaging tree. These results cover npm dependencies and do not establish overall application security.

The backend suite reported a Starlette test-client deprecation warning with HTTPX. The test suite completed successfully.

## Reproduce the automated checks

```powershell
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt -r backend/requirements-test.txt
Push-Location backend
.venv/Scripts/python.exe -m pytest -q
Pop-Location
$env:YTM_TEST_PYTHON = (Resolve-Path backend/.venv/Scripts/python.exe).Path
Push-Location frontend
npx playwright install chromium
npm test
Pop-Location
```

Set `YTM_TEST_BROWSER=msedge` to use an installed Microsoft Edge instead of Playwright Chromium. The tests use their own SQLite database. GitHub Actions configuration is included for future repository runs.

The local checks covered browser layout, application workflows, and Windows packaging. Live Data API discovery with a configured key and native Android device behaviour still require platform verification.

## YouTube discovery verification

The local application backend was healthy and reported that no YouTube Data API key was configured. An opt-in Playwright run verified that Google rejected a deliberately invalid key, YouTube RSS returned 45 uploads in the starter feed and 15 from a followed channel, a feed item could be saved to the library and added to a playlist, and the official embed returned HTTP 200. The browser check loaded the remaining starter-feed cards by scrolling and observed media time advance after clicking the official player's Play control.

The discovery test runs passed 16 backend tests and 14 Playwright tests. The tests for authenticated chart and search rendering, category parameters, pagination, and quota errors use upstream fixtures. Live popular charts and global YouTube search require configuring a valid key in Settings and running Test Connection.

To repeat the live smoke test, set the existing Playwright Python and browser options as needed, set `YTM_LIVE_YOUTUBE=1`, and run `npm test -- --grep "live YouTube RSS"` from `frontend`. The smoke test uses its own database.

## December 18 diagnostic recheck

- Started the application with the primary BAT launcher. Development root, Swagger, OpenAPI, health, download formats and frontend-proxied health all returned HTTP 200.
- Backend integration tests: 29 passed, including real local HTTP transfer, progress, cancellation, retry, range recovery, conversion, and file checksums.
- Browser tests: 13 passed. The two opt-in external network checks failed on this run. Google API returned 502 during the invalid-key check, and the public MDN sample download reported ConnectTimeout. These live checks had passed in the earlier December 12 run.
- Windows packaged executable smoke test passed startup, title, authenticated playlist workflow, persistence, shutdown, disabled production documentation, unauthorized API rejection and popup blocking. The existing installer was built December 12.
- The Android SDK platforms were unavailable. APK and device checks remain pending.
- Download connection and read timeouts now provide actionable retry instructions. The direct media URL policy and existing data are preserved.

## URL download connectivity follow-up

The host returned IPv6 addresses before IPv4, and the downloader previously selected only the first address. A direct TCP probe timed out on the first IPv6 address while two IPv4 addresses connected. Public address validation now prefers IPv4 for dual-stack hosts and still accepts IPv6-only hosts. A mixed DNS response containing a private address remains blocked.

All 32 backend tests passed, including three address-selection regressions and the existing real HTTP transfer, cancellation, retry, conversion and checksum tests. The live MDN browser download still failed with a connection timeout. Independent HTTPS probes to MDN, Mozilla, GitHub raw and W3Schools timed out during TLS handshake, and Windows curl also timed out. External connectivity remains unverified. The application was restarted after the resolver change.

## December 20 playback update

The primary BAT launcher started the source application successfully. The official YouTube embed returned HTTP 200. Added queue Previous and Next controls, moved the fullscreen action outside the embedded video, and improved visible mini-player dimensions on mobile. The player instance remains mounted while navigating inside YT Manager.

All 15 browser tests passed, including actual YouTube RSS (45 starter uploads, 15 followed-channel uploads), playback time advancement, and an actual authorized public MDN video download. A follow-up live test at 390px verified that playback time advanced after minimizing the in-app player and navigating to Library. The production frontend build succeeded. Native Android device and OS-level background playback were not verified; YouTube developer policies prohibit dedicated hidden background players.
