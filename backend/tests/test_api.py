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
