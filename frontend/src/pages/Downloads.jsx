import { useRef, useState } from "react";
import { api } from "../api.js";
import { useLoad } from "../util.js";
import { Empty, ErrorNote, useUI } from "../ui.jsx";
import DownloadRow from "./DownloadRow.jsx";

export default function Downloads() {
  const { toast, openExternal } = useUI();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [format, setFormat] = useState("original");
  const [quality, setQuality] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [status, setStatus] = useState("all");
  const fileRef = useRef(null);
  const tasks = useLoad(
    () => api.get(status === "all" ? "/api/downloads" : "/api/downloads?status=" + status),
    [status], ["all", "active"].includes(status) ? 1500 : 0,
  );
  const settings = useLoad(() => api.get("/api/settings"), []);
  const formats = useLoad(() => api.get("/api/downloads/formats"), []);
  const qualities = formats.data?.[format] || [];

  const start = async (e) => {
    e.preventDefault();
    setSubmitError("");
    setBusy(true);
    try {
      const task = await api.post("/api/downloads", {
        url: url.trim(), filename: name.trim() || null, format, quality: quality || null,
      });
      setUrl("");
      setName("");
      setAuthorized(false);
      setStatus("all");
      tasks.reload();
      toast(`Queued ${task.filename}`, "ok");
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      setBusy(false);
    }
  };

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await api.upload("/api/downloads/upload", file);
      setStatus("completed");
      tasks.reload();
      toast(`Added ${file.name}`, "ok");
    } catch (error) {
      toast(error.message, "danger");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="downloads-page">
      <header className="download-center-heading">
        <h1>Downloads</h1>
        <p className="muted">Download authorized video or audio files from direct URLs, or import files you already have. YouTube video, music, and playlist pages are playback links.</p>
      </header>
      <form className="card download-center-form" onSubmit={start}>
        <label>Direct file URL
          <input type="url" required maxLength={2000} value={url}
            onChange={(e) => { setUrl(e.target.value); setSubmitError(""); }} placeholder="https://files.example.org/video.mp4" />
        </label>
        <label>Save as (optional)
          <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="row wrap">
          <label>Format
            <select aria-label="Format" value={format} disabled={busy} onChange={(event) => {
              const selected = event.target.value;
              setFormat(selected);
              setQuality(formats.data?.[selected]?.[0] || "");
            }}>
              <option value="original">Original file</option>
              {formats.data?.mp4 && <option value="mp4">MP4 video</option>}
              {formats.data?.mp3 && <option value="mp3">MP3 audio</option>}
            </select>
          </label>
          {qualities.length > 0 && <label>Quality
            <select aria-label="Quality" value={quality} onChange={(event) => setQuality(event.target.value)}>
              {qualities.map((value) => (
                <option key={value} value={value}>
                  {format === "mp4" ? "Up to " + value : value.replace("k", " kbps")}
                </option>
              ))}
            </select>
          </label>}
        </div>
        {formats.data && !formats.data.mp4 && <p className="muted">Install FFmpeg on the backend to enable conversion.</p>}
        <ErrorNote error={formats.error} onRetry={formats.reload} />
        <ErrorNote error={submitError} />
        <label className="check">
          <input type="checkbox" required checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} />
          I own this file or have permission to download it.
        </label>
        <div className="row wrap">
          <button className="btn primary" disabled={busy}>Queue download</button>
          <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current.click()}>
            Import my file
          </button>
          <input type="file" ref={fileRef} hidden onChange={upload} />
        </div>
        {settings.data && <p className="muted">Destination · {settings.data.download_folder} · <a href="#/settings">Settings</a></p>}
      </form>
      <details className="card">
        <summary>Import a YouTube export</summary>
        <p className="muted">For your own uploads, export the files first. Then use Import my file above. For Google Takeout, extract the media files from the archive before importing.</p>
        <div className="row wrap">
          <button className="btn" type="button" onClick={() => openExternal("https://studio.youtube.com/")}>YouTube Studio</button>
          <button className="btn" type="button" onClick={() => openExternal("https://takeout.google.com/")}>Google Takeout</button>
        </div>
      </details>
      <div className="collection-tabs" role="tablist" aria-label="Download sections">
        {[
          ["all", "All"],
          ["active", "Active"],
          ["completed", "Completed"],
          ["failed", "Failed"],
          ["cancelled", "Cancelled"],
        ].map(([value, label]) => (
          <button key={value} role="tab" aria-selected={status === value}
            className={status === value ? "active" : ""}
            onClick={() => setStatus(value)}>{label}</button>
        ))}
      </div>
      {!tasks.data && !tasks.error && <p role="status">Loading downloads…</p>}
      <ErrorNote error={tasks.error} onRetry={tasks.reload} />
      {tasks.data && !tasks.data.length && (
        <Empty
          title={status === "all" ? "No downloads yet" : status === "active" ? "No active downloads" : `No ${status} downloads`}
          hint={status === "active" ? "Finished downloads are available in the tabs above or in History." : "Queue a direct file URL or import a file to get started."}
        />
      )}
      {tasks.data?.map((t) => (
        <DownloadRow key={t.id} t={t} reload={tasks.reload} />
      ))}
    </section>
  );
}
