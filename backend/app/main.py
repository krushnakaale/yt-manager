import logging
import os
import time
from contextlib import asynccontextmanager
from collections import defaultdict, deque
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import CORS_ORIGINS, DEVELOPMENT, MAX_JSON_BODY, MAX_UPLOAD_MB, RATE_LIMIT_PER_MIN, STATIC_DIR
from .database import SessionLocal
from .migrations import migrate
from .models import DownloadTask
from .routes import downloads, misc, playlists, videos
from . import downloader

# httpx logs full request URLs at INFO; keep them (and any keys/tokens in them) out of logs.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

@asynccontextmanager
async def lifespan(_app):
    import asyncio

    migrate()
    with SessionLocal() as db:
        db.query(DownloadTask).filter(DownloadTask.status.in_(("queued", "downloading"))).update(
            {"status": "paused"}, synchronize_session=False
        )
        db.commit()
    downloader.set_main_loop(asyncio.get_running_loop())
    try:
        yield
    finally:
        await downloader.shutdown()


app = FastAPI(
    title="YT Manager API", version="2.0.0",
    docs_url="/docs" if DEVELOPMENT else None,
    openapi_url="/openapi.json" if DEVELOPMENT else None,
    redoc_url=None, swagger_ui_oauth2_redirect_url=None, lifespan=lifespan,
)

app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["*"],
                   allow_headers=["Content-Type", "X-YTM-Token"])

_hits: dict[str, deque] = defaultdict(deque)


@app.middleware("http")
async def limits(request: Request, call_next):
    # simple sliding-window rate limit
    ip = request.client.host if request.client else "?"
    now, q = time.monotonic(), _hits[ip]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= RATE_LIMIT_PER_MIN:
        return JSONResponse({"detail": "Too many requests. Slow down."}, status_code=429)
    q.append(now)
    # request size limit
    cap = MAX_UPLOAD_MB * 1048576 + 65536 if request.url.path.endswith("/downloads/upload") else MAX_JSON_BODY
    try:
        size = int(request.headers.get("content-length", "0"))
    except ValueError:
        return JSONResponse({"detail": "Invalid content length"}, status_code=400)
    if size > cap:
        return JSONResponse({"detail": "Request body too large"}, status_code=413)
    try:
        resp = await call_next(request)
    except Exception:
        logging.getLogger("ytm").exception("Unhandled error")
        return JSONResponse({"detail": "Internal error"}, status_code=500)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return resp


@app.get("/api/health")
def health():
    return {"status": "ok", "app": "yt-manager", "version": app.version,
            "instance": os.getenv("YTM_INSTANCE", "")}


if DEVELOPMENT:
    @app.get("/", include_in_schema=False)
    def development_index():
        return {"app": "yt-manager", "health": "/api/health", "docs": "/docs", "openapi": "/openapi.json"}


for r in (videos.router, playlists.router, downloads.router, misc.router):
    app.include_router(r)

if STATIC_DIR and Path(STATIC_DIR).is_dir():          # packaged desktop build: backend also serves the UI
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="ui")
