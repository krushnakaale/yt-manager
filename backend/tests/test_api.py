import hashlib
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="session")
def test_app():
    # Settings are evaluated on import. Keep the test database isolated from all user data.
    with tempfile.TemporaryDirectory() as directory, pytest.MonkeyPatch.context() as env:
        env.setenv("YTM_DATA_DIR", directory)
        env.setenv("YTM_DOWNLOAD_DIR", str(Path(directory) / "downloads"))
        env.setenv("YTM_TOKEN", "test-token")
        env.delenv("YTM_STATIC_DIR", raising=False)
        from app.database import engine
        from app.main import app
        from app.migrations import migrate

        migrate()

        yield app
        engine.dispose()


@pytest.fixture
def client(test_app):
    from app.database import Base, engine

    with engine.begin() as connection:
        for table in reversed(Base.metadata.sorted_tables):
            connection.execute(table.delete())
    with TestClient(test_app, headers={"X-YTM-Token": "test-token"}) as test_client:
        yield test_client


@pytest.fixture
def video(client, monkeypatch):
    async def metadata(*args):
        return {"title": "Demo video", "channel_name": "Demo channel", "thumbnail_url": ""}

    monkeypatch.setattr("app.routes.videos.fetch_metadata", metadata)
    response = client.post("/api/videos", json={"url": "https://youtu.be/dQw4w9WgXcQ"})
    assert response.status_code == 201
    return response.json()


@pytest.mark.parametrize("url", [
    "https://example.org/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/too-short",
    "file:///a",
])
def test_invalid_video_url(client, url):
    assert client.post("/api/videos", json={"url": url}).status_code == 400


def test_health_auth_and_library(client, video):
    assert client.get("/api/health").json()["app"] == "yt-manager"
    assert client.get("/api/videos", headers={"X-YTM-Token": "wrong"}).status_code == 401
    response = client.post("/api/videos", json={"url": video["source_url"]})
    assert response.status_code == 409
    response = client.patch(f"/api/videos/{video['id']}", json={"favorite": True, "notes": "My note"})
    assert response.json()["favorite"]
    assert client.get("/api/videos?q=note&favorite=true").json()[0]["id"] == video["id"]


def test_playlist_order_and_video_delete(client, video):
    playlist = client.post("/api/playlists", json={"name": "Test playlist"}).json()
    path = f"/api/playlists/{playlist['id']}"
    item = {"video_id": video["id"]}
    assert client.post(f"{path}/items", json=item).status_code == 201
    assert client.post(f"{path}/items", json=item).status_code == 409
    assert client.put(f"{path}/order", json={"video_ids": [video["id"]] * 2}).status_code == 400
    assert client.put(f"{path}/order", json={"video_ids": [video["id"]]}).status_code == 200
    assert client.delete(f"/api/videos/{video['id']}").status_code == 204
    assert client.get(path).json()["count"] == 0


def test_history_and_tracking_setting(client, video):
    path = "/api/history/watch"
    body = {"video_id": video["id"], "progress_seconds": 97, "duration_seconds": 100}
    assert client.post(path, json=body).json()["completed"]
    assert client.delete(f"{path}/{video['id']}").status_code == 204
    assert client.get(path).json() == []
    assert client.put("/api/settings", json={"track_watch_history": False}).status_code == 200
    assert client.post(path, json=body).json() == {"tracked": False}


def test_backup_round_trip_and_atomic_validation(client, video):
    from app.database import Base, engine

    playlist = client.post("/api/playlists", json={"name": "Backup playlist"}).json()
    client.post(f"/api/playlists/{playlist['id']}/items", json={"video_id": video["id"]})
    client.post("/api/history/watch", json={"video_id": video["id"], "progress_seconds": 45})
    backup = client.get("/api/backup").json()
    with engine.begin() as connection:
        for table in reversed(Base.metadata.sorted_tables):
            connection.execute(table.delete())
    broken = {**backup, "playlists": [{"name": "Invalid", "videos": ["not-present"]}]}
    assert client.post("/api/backup/restore", json=broken).status_code == 422
    assert client.get("/api/videos").json() == []
    result = client.post("/api/backup/restore", json=backup)
    assert result.json() == {
        "videos_added": 1, "videos_skipped": 0, "playlists_created": 1, "watch_history_restored": 1,
    }
    assert client.get("/api/backup").json()["watch_history"] == backup["watch_history"]
    assert client.post("/api/backup/restore", json=backup).json()["videos_added"] == 0


@pytest.mark.parametrize("url", [
    "http://127.0.0.1/file.mp4",
    "https://youtu.be/dQw4w9WgXcQ",
    "file:///video.mp4",
])
def test_download_rejects_ineligible_links(client, url):
    assert client.post("/api/downloads", json={"url": url}).status_code == 400


def test_import_integrity_and_path_scope(client):
    content = b"authorized test file"
    task = client.post("/api/downloads/upload", files={"file": ("sample.txt", content)}).json()
    assert task["imported"] and task["status"] == "completed"
    assert task["sha256"] == hashlib.sha256(content).hexdigest()
    path = f"/api/downloads/{task['id']}"
    assert client.get(f"{path}/file").content == content
    assert client.delete(f"{path}/file").status_code == 400
    assert client.post(f"{path}/resume").status_code == 409


def test_queue_duplicate_pause_resume_cancel(client, monkeypatch):
    import asyncio
    import time

    async def transfer(*args):
        await asyncio.Event().wait()

    monkeypatch.setattr("app.routes.downloads.resolve_public_url", lambda _: "93.184.216.34")
    monkeypatch.setattr("app.downloader._transfer", transfer)
    body = {"url": "https://example.org/file.txt"}
    queued = client.post("/api/downloads", json=body)
    assert queued.status_code == 201
    task_id = queued.json()["id"]
    path = f"/api/downloads/{task_id}"
    assert client.post("/api/downloads", json=body).status_code == 409
    assert client.post(f"{path}/pause").status_code == 200

    def await_status(status):
        for _ in range(50):
            row = next(row for row in client.get("/api/downloads").json() if row["id"] == task_id)
            if row["status"] == status:
                return
            time.sleep(0.01)
        pytest.fail(f"Download did not reach {status}")

    await_status("paused")
    assert client.post(f"{path}/resume").status_code == 200
    assert client.post(f"{path}/cancel").status_code == 200
    await_status("cancelled")


@pytest.mark.parametrize(("reason", "upstream", "expected", "message"), [
    ("API_KEY_INVALID", 400, 400, "invalid or expired"),
    ("quotaExceeded", 403, 429, "quota is exhausted"),
    ("SERVICE_DISABLED", 403, 403, "Enable YouTube Data API"),
])
def test_youtube_connection_errors(client, monkeypatch, reason, upstream, expected, message):
    import httpx
    from app import youtube

    real_client = httpx.AsyncClient

    def upstream_response(request):
        assert request.headers["x-goog-api-key"] == "test-youtube-key"
        return httpx.Response(upstream, json={"error": {"details": [{"reason": reason}]}})

    monkeypatch.setattr(youtube.httpx, "AsyncClient", lambda **kwargs: real_client(
        transport=httpx.MockTransport(upstream_response), **kwargs,
    ))
    assert client.put("/api/settings", json={"yt_api_key": "test-youtube-key"}).status_code == 200
    response = client.post("/api/settings/youtube/test")
    assert response.status_code == expected
    assert message in response.json()["detail"]
    assert "test-youtube-key" not in response.text
    assert "test-youtube-key" not in client.get("/api/settings").text


def test_youtube_chart_cache_and_search_metadata(client, monkeypatch):
    import httpx
    from app import youtube

    real_client = httpx.AsyncClient
    calls = []
    item = {"id": "dQw4w9WgXcQ", "snippet": {"title": "Sample", "channelTitle": "Channel",
        "thumbnails": {"high": {"url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"}}},
        "contentDetails": {"duration": "PT2M5S"}, "statistics": {"viewCount": "42"}}

    def upstream_response(request):
        calls.append((request.url.path, dict(request.url.params)))
        if request.url.path.endswith("/search"):
            return httpx.Response(200, json={"items": [{"id": {"videoId": item["id"]}}],
                                            "nextPageToken": "page-2"})
        return httpx.Response(200, json={"items": [item]})

    monkeypatch.setattr(youtube.httpx, "AsyncClient", lambda **kwargs: real_client(
        transport=httpx.MockTransport(upstream_response), **kwargs,
    ))
    assert client.put("/api/settings", json={"yt_api_key": "chart-test-key"}).status_code == 200
    chart = "/api/feed/youtube?category=10"
    for _ in range(2):
        assert client.get(chart).json()["videos"][0]["duration_seconds"] == 125
    assert len(calls) == 1
    assert calls[0][1]["videoCategoryId"] == "10"
    search = client.get("/api/feed/youtube?mode=search&q=music&page_token=next").json()
    assert search["videos"][0]["view_count"] == "42"
    assert search["next_page_token"] == "page-2"
    assert calls[1][1]["pageToken"] == "next"
    assert calls[2][1]["id"] == item["id"]


def test_migration_keeps_legacy_downloads_without_quality(client):
    from app.database import engine
    from app.migrations import migrate

    with engine.begin() as connection:
        connection.exec_driver_sql("ALTER TABLE download_tasks DROP COLUMN quality")
        connection.exec_driver_sql("PRAGMA user_version=1")
        connection.exec_driver_sql(
            "INSERT INTO download_tasks (source_url, filename, destination, status) VALUES (?, ?, ?, ?)",
            ("https://example.org/audio.mp3", "audio.mp3", "audio.mp3", "paused"),
        )

    migrate()
    migrate()

    response = client.get("/api/downloads?status=active")
    assert response.status_code == 200
    saved, = response.json()
    assert (saved["filename"], saved["status"], saved["quality"]) == ("audio.mp3", "paused", "best")



@pytest.mark.parametrize(("output_format", "quality", "signature"), [
    ("mp3", "128k", b"ID3"),
    ("mp4", "480p", b"ftyp"),
])
def test_direct_media_download_with_conversion(client, monkeypatch, tmp_path, output_format, quality, signature):
    import subprocess
    import time

    import httpx

    from app import media

    ffmpeg = media.ffmpeg_path()
    if not ffmpeg:
        pytest.skip("FFmpeg is not available")
    source = tmp_path / "test-source.mp4"
    subprocess.run([
        ffmpeg, "-nostdin", "-v", "error",
        "-f", "lavfi", "-i", "color=size=128x96:rate=12",
        "-f", "lavfi", "-i", "sine=frequency=440",
        "-t", "0.25", "-c:v", "libx264", "-c:a", "aac", str(source),
    ], check=True)
    original = source.read_bytes()

    class FixtureStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield original

    async def open_stream(*args):
        return httpx.Response(200, headers={
            "content-type": "video/mp4", "content-length": str(len(original)),
        }, stream=FixtureStream())

    monkeypatch.setattr("app.routes.downloads.resolve_public_url", lambda _: "93.184.216.34")
    monkeypatch.setattr("app.downloader._open_stream", open_stream)
    assert quality in client.get("/api/downloads/formats").json()[output_format]
    response = client.post("/api/downloads", json={
        "url": "https://example.org/test-source.mp4", "format": output_format, "quality": quality,
    })
    assert response.status_code == 201
    task_id = response.json()["id"]
    for _ in range(100):
        task = next(item for item in client.get("/api/downloads").json() if item["id"] == task_id)
        if task["status"] in ("failed", "completed"):
            break
        time.sleep(0.05)
    assert task["status"] == "completed", task["error"]
    assert task["filename"].endswith("." + output_format)
    content = client.get(f"/api/downloads/{task_id}/file").content
    assert signature in content[:16]
    assert hashlib.sha256(content).hexdigest() == task["sha256"]



@pytest.mark.parametrize(("mode", "serve_ui", "expected"), [
    ("development", False, 200), ("production", False, 404), ("development", True, 404),
])
def test_docs_are_development_only(tmp_path, mode, serve_ui, expected):
    import os
    import subprocess
    import sys

    static = tmp_path / "ui"
    static.mkdir()
    (static / "index.html").write_text("YT Manager", encoding="utf-8")
    env = {**os.environ, "YTM_ENV": mode, "YTM_DATA_DIR": str(tmp_path),
           "YTM_STATIC_DIR": str(static) if serve_ui else ""}
    code = f"""
from fastapi.testclient import TestClient
from app.main import app
with TestClient(app) as client:
    assert client.get("/docs").status_code == {expected}
    schema = client.get("/openapi.json")
    assert schema.status_code == {expected}
    if schema.status_code == 200:
        assert "/api/downloads" in schema.json()["paths"]
    assert client.get("/").status_code == {200 if serve_ui or expected == 200 else 404}
    assert client.get("/api/health").status_code == 200
"""
    subprocess.run([sys.executable, "-c", code], env=env, check=True)


@pytest.mark.parametrize(("url", "message"), [
    ("https://youtu.be/o2mEUn_MvUU?si=test", "playback link"),
    ("https://www.youtube.com/watch?v=o2mEUn_MvUU&list=PLtest", "playback link"),
    ("https://music.youtube.com/playlist?list=PLtest", "YouTube playlist"),
    ("https://www.youtube.com/playlist?list=PLtest", "YouTube playlist"),
    ("https://www.youtube.com./playlist?list=PLtest", "YouTube playlist"),
    ("https://www.youtube-nocookie.com/embed/o2mEUn_MvUU", "playback link"),
])
def test_download_detects_youtube_video_and_playlist_links(client, url, message):
    response = client.post("/api/downloads", json={"url": url})
    assert response.status_code == 400
    assert message in response.json()["detail"]
    assert client.get("/api/downloads").json() == []


def test_download_worker_with_real_http(tmp_path, client, monkeypatch):
    import io
    import time
    import wave
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from threading import Thread
    from urllib.parse import urlparse

    # A real HTTP origin serves a generated WAV. Allow only its address in this isolated test.
    content = io.BytesIO()
    with wave.open(content, "wb") as audio:
        audio.setparams((1, 2, 44100, 0, "NONE", "not compressed"))
        audio.writeframes(bytes(1024 * 1024))
    payload = content.getvalue()
    requests = []

    class MediaOrigin(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            byte_range = self.headers.get("Range")
            requests.append((self.path, byte_range))
            if self.path == "/retry.wav" and requests.count((self.path, None)) == 1:
                self.send_error(503)
                return
            if byte_range:
                self.send_error(416)
                return
            if self.path == "/playlist.m3u8":
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.apple.mpegurl")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("ETag", '"example"')
            self.end_headers()
            try:
                for offset in range(0, len(payload), 65536):
                    self.wfile.write(payload[offset:offset + 65536])
                    self.wfile.flush()
                    time.sleep(0.07)
            except (BrokenPipeError, ConnectionResetError):
                pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), MediaOrigin)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_port}"

    def allow_origin(url):
        parsed = urlparse(url)
        assert parsed.hostname == "127.0.0.1" and parsed.port == server.server_port
        return "127.0.0.1"

    def queue(path):
        response = client.post("/api/downloads", json={"url": base + path})
        assert response.status_code == 201, response.text
        return response.json()

    def wait_for(task, matches):
        for _ in range(150):
            current = next(row for row in client.get("/api/downloads").json() if row["id"] == task["id"])
            if matches(current):
                return current
            time.sleep(0.025)
        pytest.fail(f"Unexpected download state: {current['status']} ({current['error']})")

    monkeypatch.setattr("app.routes.downloads.resolve_public_url", allow_origin)
    monkeypatch.setattr("app.downloader.resolve_public_url", allow_origin)
    assert client.put("/api/settings", json={"download_folder": str(tmp_path)}).status_code == 200
    try:
        cancelled = queue("/cancel.wav")
        wait_for(cancelled, lambda row: row["status"] == "downloading" and 0 < row["bytes_received"] < len(payload))
        assert client.post(f"/api/downloads/{cancelled['id']}/cancel").status_code == 200
        wait_for(cancelled, lambda row: row["status"] == "cancelled")
        assert not Path(cancelled["destination"]).exists()
        assert not Path(cancelled["destination"] + ".part").exists()

        retried = queue("/retry.wav")
        failed = wait_for(retried, lambda row: row["status"] == "failed")
        assert "503" in failed["error"]
        assert client.post(f"/api/downloads/{retried['id']}/resume").status_code == 200
        done = wait_for(retried, lambda row: row["status"] == "completed")
        assert done["sha256"] == hashlib.sha256(payload).hexdigest()
        assert Path(done["destination"]).read_bytes() == payload
        assert client.get(f"/api/downloads/{done['id']}/file").content == payload

        paused = queue("/resume.wav")
        wait_for(paused, lambda row: row["status"] == "downloading" and 0 < row["bytes_received"] < len(payload))
        assert client.post(f"/api/downloads/{paused['id']}/pause").status_code == 200
        wait_for(paused, lambda row: row["status"] == "paused")
        assert client.post(f"/api/downloads/{paused['id']}/resume").status_code == 200
        done = wait_for(paused, lambda row: row["status"] == "completed")
        assert any(path == "/resume.wav" and byte_range for path, byte_range in requests)
        assert Path(done["destination"]).read_bytes() == payload

        manifest = queue("/playlist.m3u8")
        rejected = wait_for(manifest, lambda row: row["status"] == "failed")
        assert "playback manifest" in rejected["error"]
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


@pytest.mark.parametrize("addresses, expected", [
    (["2606:50c0:8002::153", "185.199.108.153"], "185.199.108.153"),
    (["2606:50c0:8002::153"], "2606:50c0:8002::153"),
    (["185.199.108.153", "::1"], None),
])
def test_download_address_selection(test_app, monkeypatch, addresses, expected):
    import socket
    from app.security import resolve_public_url

    monkeypatch.setattr(socket, "getaddrinfo", lambda *args, **kwargs: [
        (socket.AF_INET6 if ":" in address else socket.AF_INET,
         socket.SOCK_STREAM, 0, "", (address, 443)) for address in addresses
    ])
    if expected is None:
        with pytest.raises(ValueError, match="private, local or reserved"):
            resolve_public_url("https://media.example.com/file.mp4")
    else:
        assert resolve_public_url("https://media.example.com/file.mp4") == expected
