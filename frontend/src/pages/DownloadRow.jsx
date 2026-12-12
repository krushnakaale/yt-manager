import { api } from "../api.js";
import { fmtBytes, fmtDate, fmtSpeed, isAndroid, pct } from "../util.js";
import { playOwnedAudioInBackground, saveToDevice } from "../native.js";
import { useUI } from "../ui.jsx";

const LABEL = { queued: "Queued", downloading: "Downloading", paused: "Paused", completed: "Completed", failed: "Failed", cancelled: "Cancelled" };

export default function DownloadRow({ t, reload }) {
  const { toast, confirm } = useUI();
  const act = (fn) => async () => { try { await fn(); } catch (e) { toast(e.message, "danger"); } reload(); };
  const live = ["queued", "downloading"].includes(t.status);
  const missing = t.status === "completed" && t.file_exists === false;
  const localAudio = t.imported && /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i.test(t.filename);

  const removeFile = async () => {
    if (!(await confirm(`Delete “${t.filename}” from your device? This cannot be undone.`, "Delete file", true))) return;
    await api.del(`/api/downloads/${t.id}/file?confirm=true`); toast("File deleted"); reload();
  };
  const save = async () => { try { await saveToDevice(t); toast("Saved to Documents/YTManager", "ok"); } catch (e) { toast("Could not save: " + e.message, "danger"); } };

  const filePath = "/api/downloads/" + t.id + "/file";
  const browserLink = api.downloadLink(filePath);

  const saveInBrowser = async () => {
    const blob = await api.blob(filePath);
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement("a"), { href: url, download: t.filename });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className={"card dl " + t.status}>
      <div className="row" style={{ alignItems: "center", gap: "0.5rem" }}>
        <strong className="grow ell" title={t.filename}>{t.filename}</strong>
        <span className={"badge " + t.status}>{t.phase === "converting" ? "Converting" : LABEL[t.status]}</span>
      </div>
      {t.format && t.format !== "original" && <div className="muted">{t.format.toUpperCase()} · {t.quality}</div>}
      {["queued", "downloading", "paused"].includes(t.status) && t.phase !== "converting" && (
        <>
          <div className="bar" role="progressbar" aria-valuenow={t.total_bytes ? pct(t) : undefined} aria-valuemin={0} aria-valuemax={100} aria-label={`Progress for ${t.filename}`}>
            <i style={{ width: `${t.total_bytes ? pct(t) : 0}%` }} />
          </div>
          <div className="muted">
            {fmtBytes(t.bytes_received)}{t.total_bytes ? ` of ${fmtBytes(t.total_bytes)} (${pct(t)}%)` : " (size unknown)"} {fmtSpeed(t.speed)}
            {t.speed > 0 && t.total_bytes > t.bytes_received ? ` ? ${Math.ceil((t.total_bytes - t.bytes_received) / t.speed)} s remaining` : ""}
          </div>
        </>
      )}
      {t.status === "completed" && <div className="muted">{fmtBytes(t.total_bytes)} · {fmtDate(t.completed_at)} · {t.folder}</div>}
      {t.sha256 && <div className="muted mono" title={t.sha256}>sha256 {t.sha256.slice(0, 16)}…</div>}
      {t.error && <div className="err">{t.error}</div>}
      {t.warning && <div className="warnnote">Untrusted file: {t.warning}</div>}
      {missing && <div className="warnnote">File not found. It was moved or deleted outside the app.</div>}
      <div className="row wrap actions">
        {live && <button className="btn" onClick={act(() => api.post(`/api/downloads/${t.id}/pause`))}>Pause</button>}
        {t.can_retry && <button className="btn" onClick={act(() => api.post(`/api/downloads/${t.id}/resume`))}>{t.status === "failed" ? "Retry" : "Resume"}</button>}
        {["queued", "downloading", "paused", "failed"].includes(t.status) && <button className="btn danger" onClick={act(() => api.post(`/api/downloads/${t.id}/cancel`))}>Cancel</button>}
        {t.status === "completed" && !missing && window.ytm && <>
          <button className="btn" onClick={() => window.ytm.showItem(t.destination)}>Show in folder</button>
        </>}
        {t.status === "completed" && !missing && !window.ytm && !isAndroid() && (
          browserLink
            ? <a className="btn" href={browserLink} download={t.filename}>Save file</a>
            : <button className="btn" onClick={act(saveInBrowser)}>Save file</button>
        )}
        {t.status === "completed" && !missing && isAndroid() && <button className="btn" onClick={save}>Save to device</button>}
        {t.status === "completed" && !missing && isAndroid() && localAudio && <button className="btn" onClick={async () => {
          try { await playOwnedAudioInBackground(t); toast("Playing your local audio in the background", "ok"); }
          catch (e) { toast(e.message, "danger"); }
        }}>Play in background</button>}
        {t.status === "completed" && !missing && <button className="btn danger" onClick={act(removeFile)}>Delete file</button>}
        {!live && <button className="btn" onClick={act(() => api.del(`/api/downloads/${t.id}`))}>Remove from list</button>}
      </div>
    </div>
  );
}
