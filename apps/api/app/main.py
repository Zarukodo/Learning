import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.core.database import init_db
from app.routers import (
    auth,
    discovery,
    events,
    papers,
    profile,
    settings as settings_router,
    taste,
)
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
    version="0.2.0-phase2",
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


@app.get("/health")
async def health():
    return {"status": "ok", "phase": 2}
