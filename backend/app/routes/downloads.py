import asyncio
from pathlib import Path

import httpx

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from .. import downloader, media
from ..config import DEFAULT_DOWNLOAD_DIR, MAX_UPLOAD_MB
from ..database import get_db, get_setting, utcnow
from ..models import DownloadTask
from ..schemas import DownloadIn
from ..security import (RISKY_EXT, filename_from_url, is_inside, require_token, resolve_public_url,
                        safe_filename, unique_path, validate_download_folder, youtube_download_kind)

router = APIRouter(prefix="/api/downloads", dependencies=[Depends(require_token)], tags=["downloads"])
FINISHED = ("completed", "failed", "cancelled")


def download_folder(db) -> Path:
    return validate_download_folder(get_setting(db, "download_folder", str(DEFAULT_DOWNLOAD_DIR)))


def _task(db, tid) -> DownloadTask:
    t = db.get(DownloadTask, tid)
    if not t:
        raise HTTPException(404, "Download not found")
    return t


def _out(t):
    return {**t.to_dict(speed=downloader.speed_of(t.id)), "phase": downloader.live.get(t.id, {}).get("phase")}


@router.get("")
def list_tasks(status: str = "", db: Session = Depends(get_db)):
    qs = db.query(DownloadTask)
    if status == "active":
        qs = qs.filter(DownloadTask.status.in_(("queued", "downloading", "paused")))
    elif status == "finished":
        qs = qs.filter(DownloadTask.status.in_(FINISHED))
    elif status:
        qs = qs.filter(DownloadTask.status == status)
    return [_out(t) for t in qs.order_by(DownloadTask.id.desc()).limit(500)]


@router.get("/formats")
def download_formats():
    return {"original": [], **media.PROFILES} if media.ffmpeg_path() else {"original": []}


@router.post("", status_code=201)
async def create(body: DownloadIn, db: Session = Depends(get_db)):
    output_format = (body.format or "original").lower()
    if output_format == "video":  # Legacy callers requested the original file this way.
        output_format = "original"
    quality = body.quality or "best"
    if output_format == "original":
        quality = "best"
    elif output_format not in media.PROFILES or quality not in media.PROFILES[output_format]:
        raise HTTPException(400, "Choose a supported format and quality.")
    elif not media.ffmpeg_path():
        raise HTTPException(503, "FFmpeg is unavailable on the backend. Select Original instead.")

    try:
        url = httpx.URL(body.url.strip()).copy_with(fragment=None)
        source = youtube_download_kind(str(url))
        if body.is_playlist or source == "playlist":
            raise ValueError("A YouTube playlist is not a downloadable file. For your own uploads, export the files in YouTube Studio or Google Takeout, then import them.")
        if source:
            raise ValueError("A YouTube playback link is not a downloadable file. Use an authorized direct file URL or import your own YouTube Studio export.")
        if body.custom_path:
            raise ValueError("Choose a download folder in Settings")
        await asyncio.wait_for(asyncio.to_thread(resolve_public_url, str(url)), timeout=10)
        folder = download_folder(db)
    except (ValueError, httpx.InvalidURL, OSError) as exc:
        raise HTTPException(400, str(exc)) from exc
    except TimeoutError as exc:
        raise HTTPException(400, "File host lookup timed out") from exc

    if db.query(DownloadTask).filter(
        DownloadTask.source_url == str(url),
        DownloadTask.output_format == output_format,
        DownloadTask.quality == quality,
        DownloadTask.status.in_(("queued", "downloading", "paused")),
    ).first():
        raise HTTPException(409, "This file is already in the queue")

    name = safe_filename(body.filename) if body.filename else filename_from_url(str(url))
    reserved = {row.destination for row in db.query(DownloadTask)}
    if output_format != "original":
        name = f"{Path(name).stem}.{output_format}"
    dest = unique_path(folder, name, reserved)
    t = DownloadTask(source_url=str(url), filename=dest.name, destination=str(dest), status="queued",
                     output_format=output_format, quality=quality)
    if dest.suffix.lower() in RISKY_EXT:
        t.warning = "Executable or script file type"
    db.add(t)
    db.commit()
    downloader.start(t.id)
    return _out(t)


@router.post("/upload", status_code=201)
async def upload(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Bring a file you already own into the managed folder."""
    try:
        folder = download_folder(db)
    except ValueError as e:
        raise HTTPException(400, str(e))
    dest = unique_path(folder, safe_filename(file.filename))
    limit, size = MAX_UPLOAD_MB * 1048576, 0
    try:
        with open(dest, "xb") as f:
            while chunk := await file.read(1 << 20):
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, f"File is larger than {MAX_UPLOAD_MB} MB")
                f.write(chunk)
    except FileExistsError as exc:
        raise HTTPException(409, "File already exists") from exc
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    t = DownloadTask(source_url="local-file", filename=dest.name, destination=str(dest), status="completed",
                     bytes_received=size, total_bytes=size, completed_at=utcnow(),
                     sha256=await asyncio.to_thread(downloader._sha256, dest))
    if dest.suffix.lower() in RISKY_EXT:
        t.warning = "Executable or script file type. Only open it if you trust the source."
    db.add(t)
    db.commit()
    return _out(t)


@router.post("/{tid}/pause")
async def pause(tid: int, db: Session = Depends(get_db)):
    t = _task(db, tid)
    if t.status not in ("queued", "downloading") or not downloader.stop(tid, "pause"):
        raise HTTPException(409, "Only running downloads can be paused")
    return {"ok": True}


@router.post("/{tid}/resume")
async def resume(tid: int, db: Session = Depends(get_db)):
    t = _task(db, tid)
    if not downloader.can_retry(t) or tid in downloader.live:
        raise HTTPException(409, "This download cannot be resumed")
    t.status, t.error = "queued", ""
    db.commit()
    downloader.start(tid)
    return _out(t)


@router.post("/{tid}/cancel")
async def cancel(tid: int, db: Session = Depends(get_db)):
    t = _task(db, tid)
    if t.status in ("completed", "cancelled"):
        raise HTTPException(409, "Nothing to cancel")
    if tid in downloader.live and not downloader.stop(tid, "cancel"):
        raise HTTPException(409, "Wait for the current operation to finish")
    if tid not in downloader.live:
        t.status = "cancelled"
        downloader.remove_partial(db, t)
        db.commit()
    return {"ok": True}


@router.get("/{tid}/file")
def get_file(tid: int, db: Session = Depends(get_db)):
    """Serve a completed file as an attachment to web and native clients."""
    t = _task(db, tid)
    p = Path(t.destination)
    if t.status != "completed" or not p.is_file() or not is_inside(p, download_folder(db)):
        raise HTTPException(404, "File is not available")
    return FileResponse(p, filename=t.filename)


@router.delete("/finished", status_code=204)
def clear_history(db: Session = Depends(get_db)):
    db.query(DownloadTask).filter(DownloadTask.status.in_(FINISHED)).delete(synchronize_session=False)
    db.commit()


@router.delete("/{tid}", status_code=204)
def delete_record(tid: int, db: Session = Depends(get_db)):
    t = _task(db, tid)
    if t.status in ("queued", "downloading"):
        raise HTTPException(409, "Cancel the download first")
    downloader.remove_partial(db, t)
    db.delete(t)
    db.commit()


@router.delete("/{tid}/file")
def delete_file(tid: int, confirm: bool = False, db: Session = Depends(get_db)):
    if not confirm:
        raise HTTPException(400, "Deleting a file requires confirm=true")
    t = _task(db, tid)
    p = Path(t.destination)
    if t.status != "completed":
        raise HTTPException(409, "Only completed files can be deleted")
    if not is_inside(p, download_folder(db)):
        raise HTTPException(403, "File is outside the managed download folder")
    p.unlink(missing_ok=True)
    return {"ok": True}
