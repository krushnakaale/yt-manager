"""Run the local FastAPI backend from source or as a packaged sidecar."""
import asyncio
import os
import sys
from pathlib import Path

import uvicorn


async def serve():
    from app.main import app

    config = uvicorn.Config(
        app, host="127.0.0.1", port=int(os.getenv("YTM_PORT", "8000")),
        log_level="info", access_log=False,
        log_config=None if sys.stderr is None else uvicorn.config.LOGGING_CONFIG,
        timeout_graceful_shutdown=10,
    )
    server = uvicorn.Server(config)
    stop_file = os.getenv("YTM_STOP_FILE")

    async def wait_for_stop():
        while not Path(stop_file).exists():
            await asyncio.sleep(0.25)
        server.should_exit = True

    watcher = asyncio.create_task(wait_for_stop()) if stop_file else None
    try:
        await server.serve()
    finally:
        if watcher:
            watcher.cancel()
            await asyncio.gather(watcher, return_exceptions=True)
    return 0 if server.started else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(serve()))
