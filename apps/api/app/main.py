import asyncio
import mimetypes
import os
import signal
import threading
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.core.config import resolve_web_dist_dir, settings
from app.core.database import init_db
from app.routers import (
    auth,
    boards,
    collision,
    discovery,
    events,
    mcp_integrations,
    nebula,
    papers,
    profile,
    settings as settings_router,
    taste,
)
from app.routers.mcp_http import mcp_http_asgi_app
from app.workers.scheduler import run_daily_pipeline
import app.models  # noqa: F401 - ensure all models registered on Base.metadata


async def _daily_scheduler_loop() -> None:
    while True:
        try:
            await run_daily_pipeline(force=False)
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
        await asyncio.sleep(3600 * 6)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await init_db()
    scheduler_task = None
    if settings.ENABLE_BACKGROUND_SCHEDULER:
        scheduler_task = asyncio.create_task(_daily_scheduler_loop())
    try:
        yield
    finally:
        if scheduler_task is not None:
            scheduler_task.cancel()
            try:
                await scheduler_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title=settings.APP_NAME,
    version="0.4.0-phase4",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(profile.router)
app.include_router(settings_router.router)
app.include_router(papers.router)
app.include_router(events.router)
app.include_router(discovery.router)
app.include_router(taste.router)
app.include_router(nebula.router)
app.include_router(collision.router)
app.include_router(mcp_integrations.router)
app.include_router(boards.router)

app.add_route("/mcp", mcp_http_asgi_app, methods=["GET", "POST", "DELETE"], include_in_schema=False)
app.add_route("/mcp/", mcp_http_asgi_app, methods=["GET", "POST", "DELETE"], include_in_schema=False)


@app.get("/health")
async def health():
    return {"status": "ok", "phase": 4}


@app.post("/api/v1/system/shutdown")
async def shutdown_application(request: Request):
    """Shut down the desktop app window, FastAPI server, and background tasks cleanly."""
    client_host = request.client.host if request.client else ""
    if client_host not in {"127.0.0.1", "::1", "localhost", "testclient"}:
        raise HTTPException(status_code=403, detail="Shutdown is restricted to local desktop clients")

    if os.environ.get("PYTEST_CURRENT_TEST"):
        return {"status": "shutting_down", "test_mode": True}

    handler = getattr(app.state, "shutdown_handler", None)
    if callable(handler):
        threading.Timer(0.2, handler).start()
    else:
        threading.Timer(0.25, lambda: os.kill(os.getpid(), signal.SIGTERM)).start()

    return {"status": "shutting_down"}


def _mount_frontend_dist(fastapi_app: FastAPI) -> None:
    """Serve pre-built frontend SPA assets when running in single-process/portable mode."""
    dist_dir = resolve_web_dist_dir()
    if dist_dir is None:
        return

    # Ensure Windows registry gaps never break ES module / pdf.js worker loading.
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("application/javascript", ".mjs")
    mimetypes.add_type("text/css", ".css")

    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        fastapi_app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="web-assets")

    locales_dir = dist_dir / "locales"
    if locales_dir.is_dir():
        fastapi_app.mount("/locales", StaticFiles(directory=str(locales_dir)), name="web-locales")

    index_html = dist_dir / "index.html"

    @fastapi_app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        if (
            full_path == "api"
            or full_path.startswith("api/")
            or full_path == "mcp"
            or full_path.startswith("mcp/")
        ):
            raise HTTPException(status_code=404, detail="Not Found")
        if full_path:
            candidate = (dist_dir / full_path).resolve()
            if candidate.is_relative_to(dist_dir) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(index_html)


_mount_frontend_dist(app)
