"""Authorized direct-file download manager.
Features: concurrency limit, progress + speed, pause/resume (HTTP Range), cancel, SSRF re-check on
every redirect, size and time limits, SHA-256 on completion, risky-extension warnings."""
import asyncio
import hashlib
import logging
import os
import re
import shutil
from tempfile import TemporaryDirectory
from pathlib import Path

import httpx

from . import media
from .config import DEFAULT_MAX_CONCURRENT, DEFAULT_MAX_DOWNLOAD_MB, MAX_DOWNLOAD_SECONDS, DEFAULT_DOWNLOAD_DIR
from .database import SessionLocal, get_setting, utcnow
from .models import DownloadTask
from .security import RISKY_EXT, resolve_public_url, is_inside, youtube_download_kind

log = logging.getLogger("ytm.downloader")
live: dict[int, dict] = {}          # task_id -> {"job": asyncio.Task, "speed": float, "reason": str|None}
_sem: asyncio.Semaphore | None = None


class DownloadError(Exception):
    pass


_main_loop: asyncio.AbstractEventLoop | None = None


def set_main_loop(loop: asyncio.AbstractEventLoop):
    global _main_loop
    _main_loop = loop


def _semaphore() -> asyncio.Semaphore:
    global _sem
    if _sem is None:
        db = SessionLocal()
        try:
            n = int(get_setting(db, "max_concurrent", DEFAULT_MAX_CONCURRENT))
        finally:
            db.close()
        _sem = asyncio.Semaphore(n)
    return _sem


def reset_semaphore():
    """Called after the concurrency setting changes (applies to newly started jobs)."""
    global _sem
    _sem = None


def speed_of(task_id: int) -> float:
    return live.get(task_id, {}).get("speed", 0.0)


def start(task_id: int):
    global _main_loop
    loop = None
    try:
        loop = asyncio.get_running_loop()
        _main_loop = loop
    except RuntimeError:
        loop = _main_loop

    if loop and loop.is_running():
        try:
            if asyncio.get_running_loop() is loop:
                live[task_id] = {"job": loop.create_task(_run(task_id)), "speed": 0.0, "reason": None}
                return
        except RuntimeError:
            pass

        def _schedule():
            live[task_id] = {"job": loop.create_task(_run(task_id)), "speed": 0.0, "reason": None}
        loop.call_soon_threadsafe(_schedule)
    else:
        log.error(f"Cannot start download task {task_id}: no running event loop")


def stop(task_id: int, reason: str) -> bool:
    j = live.get(task_id)
    if not j or j["reason"]:
        return False
    j["reason"] = reason
    asyncio.get_running_loop().call_soon(j["job"].cancel)
    return True


def part_path(t: DownloadTask) -> Path:
    return Path(t.destination + ".part")


def can_retry(task):
    try:
        url = httpx.URL(task.source_url)
        return (task.status in ("paused", "failed") and url.scheme in ("http", "https")
                and bool(url.host) and not youtube_download_kind(str(url)))
    except (httpx.InvalidURL, ValueError):
        return False


def remove_partial(db, task):
    root = Path(get_setting(db, "download_folder", str(DEFAULT_DOWNLOAD_DIR)))
    partial = part_path(task)
    if is_inside(partial, root):
        partial.unlink(missing_ok=True)


async def shutdown():
    for task_id in list(live):
        stop(task_id, "pause")
    await asyncio.gather(*(entry["job"] for entry in live.values()), return_exceptions=True)


async def _run(task_id: int):
    db = SessionLocal()
    try:
        async with _semaphore():
            t = db.get(DownloadTask, task_id)
            if not t or t.status != "queued":
                return
            t.status, t.error = "downloading", ""
            db.commit()
            async with asyncio.timeout(MAX_DOWNLOAD_SECONDS):
                await _transfer(db, t)
    except asyncio.CancelledError:
        t = db.get(DownloadTask, task_id)
        if t:
            if live.get(task_id, {}).get("reason") == "pause":
                t.status = "paused"
            else:
                t.status = "cancelled"
                remove_partial(db, t)
            db.commit()
    except TimeoutError:
        _fail(db, task_id, "Download timed out")
    except (DownloadError, ValueError) as e:
        _fail(db, task_id, str(e))
    except httpx.ConnectTimeout:
        _fail(db, task_id, "Could not connect to the file server in time. Check your connection and select Retry.")
    except httpx.ReadTimeout:
        _fail(db, task_id, "The file server stopped responding. Select Retry to continue the download.")
    except httpx.ConnectError:
        _fail(db, task_id, "Could not connect securely to the file server. Check the URL and connection, then select Retry.")
    except httpx.HTTPError as e:
        _fail(db, task_id, f"Network error: {type(e).__name__}")
    except OSError as e:
        _fail(db, task_id, f"File error: {e.strerror or type(e).__name__}")
    except Exception as e:
        log.exception("Unexpected download failure")
        _fail(db, task_id, "Unexpected download error")
    finally:
        live.pop(task_id, None)
        db.close()


def _fail(db, task_id: int, msg: str):
    t = db.get(DownloadTask, task_id)
    if t:
        t.status, t.error = "failed", msg[:480]
        db.commit()


async def _open_stream(client: httpx.AsyncClient, url: str, resume_from: int, etag: str) -> httpx.Response:
    for _ in range(6):                                   # at most 5 redirects, each re-validated
        target = httpx.URL(url)
        if youtube_download_kind(str(target)):
            raise DownloadError("Use a permitted direct file link")
        ip = await asyncio.wait_for(asyncio.to_thread(resolve_public_url, url), timeout=10)
        headers = {"Host": target.netloc.decode("ascii")}
        if resume_from:
            headers["Range"] = f"bytes={resume_from}-"
            headers["If-Range"] = etag
        request = client.build_request("GET", target.copy_with(host=ip), headers=headers,
                                       extensions={"sni_hostname": target.host})
        resp = await client.send(request, stream=True)
        if resp.is_redirect:
            loc = resp.headers.get("location")
            await resp.aclose()
            if not loc:
                raise DownloadError("Redirect without a target")
            redirect = target.join(loc)
            if target.scheme == "https" and redirect.scheme != "https":
                raise DownloadError("The file host redirected from HTTPS to an insecure URL")
            url = str(redirect)
            continue
        return resp
    raise DownloadError("Too many redirects")


async def _transfer(db, t: DownloadTask):
    loop = asyncio.get_running_loop()
    deadline = loop.time() + MAX_DOWNLOAD_SECONDS
    max_bytes = int(get_setting(db, "max_download_mb", DEFAULT_MAX_DOWNLOAD_MB)) * 1024 * 1024
    part = part_path(t)
    destination = Path(t.destination)
    root = Path(get_setting(db, "download_folder", str(DEFAULT_DOWNLOAD_DIR)))
    if not is_inside(destination, root) or not is_inside(part, root) or part.is_symlink():
        raise DownloadError("Select the task's original download folder in Settings")
    if destination.exists():
        raise DownloadError("A file already exists at the destination")
    converting = t.output_format and t.output_format != "original"
    if converting and part.is_file() and t.total_bytes and part.stat().st_size == t.total_bytes == t.bytes_received:
        await _finish(db, t, part, destination, t.bytes_received, max_bytes)
        return
    resume_from = part.stat().st_size if t.etag and part.exists() else 0

    timeout = httpx.Timeout(30.0, connect=15.0)
    async with httpx.AsyncClient(
        timeout=timeout, trust_env=False, limits=httpx.Limits(max_keepalive_connections=0),
        headers={"User-Agent": "YTManager/2.0", "Accept-Encoding": "identity"},
    ) as client:
        resp = await _open_stream(client, t.source_url, resume_from, t.etag)
        if resume_from and resp.status_code == 416:
            await resp.aclose()
            part.unlink(missing_ok=True)
            t.etag, t.bytes_received = "", 0
            db.commit()
            resume_from = 0
            resp = await _open_stream(client, t.source_url, 0, "")
        try:
            if resp.status_code not in (200, 206):
                raise DownloadError(f"Server answered with HTTP {resp.status_code}")
            media_type = resp.headers.get("content-type", "").split(";", 1)[0].lower().strip()
            if media_type in {"text/html", "application/xhtml+xml"}:
                raise DownloadError("This link opens a web page. Paste a direct file URL instead.")
            if media_type in {"application/vnd.apple.mpegurl", "application/x-mpegurl", "application/dash+xml"}:
                raise DownloadError("This link is a playback manifest. Use an authorized standalone media file or an official export.")
            if resp.headers.get("content-encoding", "identity").lower() != "identity":
                raise DownloadError("The file server returned an unsupported content encoding")

            etag = resp.headers.get("etag", "")
            length = int(resp.headers.get("content-length") or 0)
            total = length
            received = 0
            mode = "wb"
            if resp.status_code == 206:
                match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", resp.headers.get("content-range", ""))
                if not resume_from or etag != t.etag or not match:
                    raise DownloadError("Server returned an unverifiable partial response")
                start, end, total = map(int, match.groups())
                if start != resume_from or end != total - 1 or end < start:
                    raise DownloadError("Server returned an unexpected byte range")
                received, mode = resume_from, "ab"
            elif part.exists():
                part.unlink()
            t.etag = etag if len(etag) <= 500 and etag.startswith('"') and etag.endswith('"') else ""
            if total and total > max_bytes:
                raise DownloadError(f"File is larger than the {max_bytes // 1048576} MB limit")
            if total - received > shutil.disk_usage(part.parent).free:
                raise DownloadError("Insufficient storage for this download")
            t.total_bytes, t.bytes_received = total, received
            if Path(t.filename).suffix.lower() in RISKY_EXT:
                t.warning = "Executable or script file type. Only open it if you trust the source."
            db.commit()

            last_t, last_b, last_commit = loop.time(), received, loop.time()
            with open(part, mode) as f:
                async for chunk in resp.aiter_raw(65536):
                    received += len(chunk)
                    if received > max_bytes:
                        raise DownloadError("Download exceeded the size limit and was stopped")
                    if loop.time() > deadline:
                        raise DownloadError("Download exceeded the time limit")
                    f.write(chunk)
                    now = loop.time()
                    if now - last_commit >= 0.5:
                        live[t.id]["speed"] = (received - last_b) / max(now - last_t, 0.001)
                        last_t, last_b, last_commit = now, received, now
                        t.bytes_received = received
                        db.commit()
            if total and received != total:
                raise DownloadError("Connection closed early. Press Resume to continue.")
        finally:
            await resp.aclose()

    await _finish(db, t, part, destination, received, max_bytes)


async def _finish(db, t, part, destination, received, max_bytes):
    if t.output_format and t.output_format != "original":
        t.bytes_received = t.total_bytes = received
        db.commit()
        live[t.id]["speed"] = 0.0
        live[t.id]["phase"] = "converting"
        # Conversion happens in a private temporary directory on the destination volume.
        with TemporaryDirectory(prefix=".ytm-convert-", dir=part.parent) as directory:
            converted = Path(directory) / f"output.{t.output_format}"
            await media.convert(part, converted, t.output_format, t.quality, max_bytes)
            received = converted.stat().st_size
            digest = await asyncio.to_thread(_sha256, converted)
            _publish(converted, destination)
    else:
        digest = await asyncio.to_thread(_sha256, part)
        _publish(part, destination)
    part.unlink(missing_ok=True)
    t.bytes_received = t.total_bytes = received
    t.sha256, t.status, t.completed_at = digest, "completed", utcnow()
    db.commit()


def _publish(source: Path, destination: Path):
    # Windows rename is atomic and fails when the destination exists, including on FAT/exFAT.
    if os.name == "nt":
        source.rename(destination)
    else:
        os.link(source, destination)


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()
