import { useRef, useState } from "react";
import { api } from "../api.js";
import { useLoad } from "../util.js";
import { Empty, ErrorNote, useUI } from "../ui.jsx";
import DownloadRow from "./DownloadRow.jsx";

export default function Downloads() {
  const { toast } = useUI();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("active");
  const fileRef = useRef(null);
  const tasks = useLoad(() => api.get(`/api/downloads?status=${status}`), [status], status === "active" ? 1500 : 0);
  const settings = useLoad(() => api.get("/api/settings"), []);

  const start = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const task = await api.post("/api/downloads", { url: url.trim(), filename: name.trim() || null });
      setUrl("");
      setName("");
      setAuthorized(false);
      setStatus("active");
      tasks.reload();
      toast(`Queued ${task.filename}`, "ok");
    } catch (error) {
      toast(error.message, "danger");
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
        <p className="muted">Queue direct file links or import files you own.</p>
      </header>
      <form className="card download-center-form" onSubmit={start}>
        <label>Direct file URL
          <input type="url" required maxLength={2000} value={url}
            onChange={(e) => setUrl(e.target.value)} placeholder="https://files.example.org/video.mp4" />
        </label>
        <label>Save as (optional)
          <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </label>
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
      <div className="collection-tabs" role="tablist" aria-label="Download sections">
        {[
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
          title={status === "active" ? "No active downloads" : `No ${status} downloads`}
          hint={status === "active" ? "Finished downloads are available in the tabs above or in History." : "Downloads with this status will appear here."}
        />
      )}
      {tasks.data?.map((t) => (
        <DownloadRow key={t.id} t={t} reload={tasks.reload} />
      ))}
    </section>
  );
}
