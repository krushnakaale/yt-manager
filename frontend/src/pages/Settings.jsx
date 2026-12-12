import { useEffect, useRef, useState } from "react";
import { api, normalizeServer } from "../api.js";
import {
  clearSearchHistory, fmtBytes, getSearchHistory, isAutoplayEnabled, isElectron,
  isSearchHistoryEnabled, setAutoplayEnabled, setSearchHistoryEnabled, useLoad,
} from "../util.js";
import { ErrorNote, useUI } from "../ui.jsx";
import About from "./About.jsx";

function AddVideo() {
  const { toast } = useUI();
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post("/api/videos", { url: url.trim() });
      setUrl("");
      toast("Saved to library", "ok");
    } catch (error) {
      toast(error.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="card" aria-labelledby="add-video-heading">
      <h2 id="add-video-heading">Add to library</h2>
      <form className="row wrap" onSubmit={save}>
        <label className="grow">Add a YouTube video
          <input value={url} onChange={(event) => setUrl(event.target.value)}
            required maxLength={500} placeholder="Paste a YouTube video link" />
        </label>
        <button className="btn primary self-end" disabled={saving}>{saving ? "Saving…" : "Add video"}</button>
      </form>
    </section>
  );
}

function Appearance({ theme, changeTheme }) {
  return (
    <div className="card">
      <h2>Appearance</h2>
      <label>Theme
        <select value={theme.preset} onChange={(event) => changeTheme({ ...theme, preset: event.target.value })}>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
          <option value="system">System</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={theme.reducedMotion}
          onChange={(event) => changeTheme({ ...theme, reducedMotion: event.target.checked })} />
        Reduce motion
      </label>
    </div>
  );
}

function Downloads() {
  const { toast } = useUI();
  const s = useLoad(() => api.get("/api/settings"), []);
  const storage = useLoad(() => api.get("/api/storage"), []);
  const [folder, setFolder] = useState("");
  const save = async (patch) => { try { await api.put("/api/settings", patch); s.reload(); storage.reload(); toast("Saved", "ok"); } catch (e) { toast(e.message, "danger"); } };
  const pick = async () => { const p = await window.ytm.selectFolder(); if (p) save({ download_folder: p }); };
  if (!s.data) return null;
  return (
    <div className="card">
      <h2>Downloads and storage</h2>
      <div className="row">
        <label className="grow">Download folder
          <input defaultValue={s.data.download_folder} onChange={(e) => setFolder(e.target.value)} />
        </label>
        {isElectron() && <button className="btn self-end" onClick={pick}>Browse…</button>}
        <button className="btn self-end" disabled={!folder} onClick={() => save({ download_folder: folder })}>Save folder</button>
      </div>
      <div className="row">
        <label className="grow">Largest allowed file (MB)<input type="number" min={1} max={20000} defaultValue={s.data.max_download_mb} onBlur={(e) => save({ max_download_mb: Number(e.target.value) })} /></label>
        <label className="grow">Simultaneous downloads<input type="number" min={1} max={5} defaultValue={s.data.max_concurrent} onBlur={(e) => save({ max_concurrent: Number(e.target.value) })} /></label>
      </div>
      {storage.data && <p className="muted">Used by this app: {fmtBytes(storage.data.app_used)}{storage.data.disk_free != null && ` · ${fmtBytes(storage.data.disk_free)} free on disk`}</p>}
    </div>
  );
}

function YouTubeApi() {
  const { toast, openExternal } = useUI();
  const s = useLoad(() => api.get("/api/settings"), []);
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const save = async (v) => { setTestResult(null); try { await api.put("/api/settings", { yt_api_key: v }); setKey(""); s.reload(); toast(v ? "API key saved on the backend" : "API key removed", "ok"); } catch (e) { toast(e.message, "danger"); } };
  const test = async () => {
    setChecking(true);
    setTestResult(null);
    try {
      await api.post("/api/settings/youtube/test");
      setTestResult({ text: "YouTube Data API connection verified.", ok: true });
    } catch (e) {
      setTestResult({ text: e.message, ok: false });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="card">
      <h2>YouTube Data API</h2>
      <p className="muted">A key enables the Home feed of popular videos across YouTube and YouTube search. It is stored by the backend only and is never returned to this screen.</p>
      <ol className="api-setup-steps">
        <li><button className="text-link" onClick={() => openExternal("https://console.cloud.google.com/apis/library/youtube.googleapis.com")}>Enable YouTube Data API v3 in Google Cloud</button> for a project.</li>
        <li><button className="text-link" onClick={() => openExternal("https://console.cloud.google.com/apis/credentials")}>Open Credentials</button> and create an API key.</li>
        <li>Restrict the key to <strong>YouTube Data API v3</strong>, then paste it below and save.</li>
      </ol>
      <div className="row">
        <label className="grow">API key {s.data?.yt_api_key_set && <span className="ok">(a key is configured)</span>}
          <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste a new key" />
        </label>
        <button className="btn primary self-end" disabled={!key} onClick={() => save(key)}>Save key</button>
        {s.data?.yt_api_key_set && <button className="btn danger self-end" onClick={() => save("")}>Remove</button>}
      </div>
      <ErrorNote error={s.error} onRetry={s.reload} />
      {testResult && <p className={testResult.ok ? "ok" : "err"} role="status">{testResult.text}</p>}
      {s.data?.yt_api_key_set && <div className="row end"><button className="btn" disabled={checking} onClick={test}>{checking ? "Testing…" : "Test Connection"}</button></div>}
    </div>
  );
}

function Backup() {
  const { toast } = useUI();
  const ref = useRef(null);
  const exportData = async () => {
    const data = await api.get("/api/backup");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `ytmanager-backup-${new Date().toISOString().slice(0, 10)}.json` });
    a.click(); URL.revokeObjectURL(url);
  };
  const importData = async (e) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    try {
      const r = await api.post("/api/backup/restore", JSON.parse(await f.text()));
      toast(`Restored: ${r.videos_added} videos added, ${r.videos_skipped} skipped, ${r.playlists_created} playlists created`, "ok");
    } catch (er) { toast("Restore failed: " + er.message, "danger"); }
  };
  return (
    <div className="card">
      <h2>Backup</h2>
      <p className="muted">Export your library and playlists to a JSON file, or merge a backup into this device. Existing videos are never overwritten.</p>
      <div className="row"><button className="btn" onClick={exportData}>Export backup</button><button className="btn" onClick={() => ref.current.click()}>Import backup</button><input ref={ref} type="file" accept="application/json" hidden onChange={importData} /></div>
    </div>
  );
}

function Connection() {
  const { toast } = useUI();
  const [srv, setSrv] = useState(localStorage.getItem("ytm.server") || "");
  const [tok, setTok] = useState(localStorage.getItem("ytm.token") || "");
  const [checking, setChecking] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    setChecking(true);
    try {
      const server = normalizeServer(srv);
      if (window.Capacitor?.isNativePlatform?.() && (!server || !tok.trim())) {
        throw new Error("Enter an HTTPS server address and access token");
      }
      if (server) {
        const response = await fetch(server + "/api/settings", {
          headers: { "X-YTM-Token": tok.trim() }, redirect: "error", signal: AbortSignal.timeout(7000),
        });
        if (!response.ok) throw new Error(`Could not authenticate with the backend (HTTP ${response.status})`);
        const settings = await response.json();
        if (typeof settings.track_watch_history !== "boolean") throw new Error("This address is not a YT Manager backend");
      }
      localStorage.setItem("ytm.server", server);
      localStorage.setItem("ytm.token", tok.trim());
      location.reload();
    } catch (error) {
      toast(error.message, "danger");
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="card">
      <h2>Server connection</h2>
      <p className="muted">The Android app talks to your YT Manager backend. Enter its address (for example https://ytm.example.com) and access token.</p>
      <form className="row wrap" onSubmit={save}>
        <label className="grow">Server address<input type="url" value={srv} onChange={(e) => setSrv(e.target.value)} placeholder="https://ytm.example.com" /></label>
        <label className="grow">Access token<input type="password" autoComplete="off" value={tok} onChange={(e) => setTok(e.target.value)} /></label>
        <button className="btn primary self-end" disabled={checking}>{checking ? "Checking…" : "Save connection"}</button>
      </form>
    </div>
  );
}

function Playback() {
  const { toast } = useUI();
  const [autoPlay, setAutoPlay] = useState(isAutoplayEnabled);
  const toggle = (enabled) => {
    setAutoplayEnabled(enabled);
    setAutoPlay(enabled);
    toast(enabled ? "Autoplay enabled" : "Autoplay disabled", "ok");
  };
  return (
    <div className="card">
      <h2>Playback</h2>
      <label className="check privacy-toggle">
        <input type="checkbox" checked={autoPlay} onChange={(e) => toggle(e.target.checked)} />
        <span><strong>Automatically play next video</strong><small>When a video ends, play the next item in the current feed, library, playlist, or watch-history list. This preference is saved on this device.</small></span>
      </label>
    </div>
  );
}

function Privacy() {
  const { toast, confirm } = useUI();
  const settings = useLoad(() => api.get("/api/settings"), []);
  const [trackSearchHistory, setTrackSearchHistory] = useState(isSearchHistoryEnabled);
  const [searchCount, setSearchCount] = useState(() => getSearchHistory().length);
  const [savingWatchHistory, setSavingWatchHistory] = useState(false);

  useEffect(() => {
    const sync = () => {
      setTrackSearchHistory(isSearchHistoryEnabled());
      setSearchCount(getSearchHistory().length);
    };
    window.addEventListener("ytm-search-history-change", sync);
    return () => window.removeEventListener("ytm-search-history-change", sync);
  }, []);

  const toggleSearchHistory = (enabled) => {
    setSearchHistoryEnabled(enabled);
    setTrackSearchHistory(enabled);
    toast(enabled ? "Search history suggestions enabled" : "Search history suggestions disabled", "ok");
  };
  const clearSearches = async () => {
    if (!(await confirm("Clear all saved search queries on this device?", "Clear search history", true))) return;
    clearSearchHistory();
    setSearchCount(0);
    toast("Search history cleared", "ok");
  };
  const toggleWatchHistory = async (enabled) => {
    setSavingWatchHistory(true);
    try {
      await api.put("/api/settings", { track_watch_history: enabled });
      await settings.reload();
      toast(enabled ? "Watch history tracking enabled" : "Watch history tracking disabled", "ok");
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setSavingWatchHistory(false);
    }
  };

  return (
    <div className="card privacy-settings">
      <h2>Privacy</h2>
      <label className="check privacy-toggle">
        <input type="checkbox" checked={trackSearchHistory} onChange={(e) => toggleSearchHistory(e.target.checked)} />
        <span><strong>Save search history</strong><small>Show recent searches while the search box is focused. Turning this off stops new saves; existing searches stay until cleared.</small></span>
      </label>
      <div className="row end privacy-action">
        <span className="muted grow">{searchCount} saved searches</span>
        <button className="btn" disabled={!searchCount} onClick={clearSearches}>Clear search history</button>
      </div>
      <label className="check privacy-toggle">
        <input
          type="checkbox"
          checked={settings.data?.track_watch_history ?? true}
          disabled={!settings.data || savingWatchHistory}
          onChange={(e) => toggleWatchHistory(e.target.checked)}
        />
        <span><strong>Track watch history and playback progress</strong><small>When off, new videos and progress are not saved. Existing history is kept until cleared from History.</small></span>
      </label>
      <p className="muted privacy-disclosure">Your library and playlists stay on this device. Requests to YouTube are used for video metadata, thumbnails, the embedded player, and search. YT Manager includes no advertising or analytics trackers.</p>
    </div>
  );
}

export default function Settings(props) {
  return (
    <section className="settings-page">
      <h1>Settings</h1>
      <AddVideo />
      <Appearance {...props} />
      <Downloads />
      <YouTubeApi />
      <Backup />
      <Playback />
      {!isElectron() && <Connection />}
      <Privacy />
      <About />
    </section>
  );
}
