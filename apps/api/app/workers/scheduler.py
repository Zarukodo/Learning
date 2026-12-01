import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any

from arq.connections import RedisSettings
from sqlalchemy import func, select

from app.core import database as db_mod
from app.core.config import settings
from app.core.model_router import get_effective_model_prefs
from app.models.discovery import PublicCatalogPaper, SystemJobRun
from app.models.user import User, UserProfile
from app.services.collector.collector_service import collect_dual_pools_for_platform
from app.services.isomorphism.discovery_service import generate_daily_recommendations_for_user
from app.services.isomorphism.embedding_service import embed_catalog_papers, ensure_user_papers_indexed
from app.services.taste.taste_service import evolve_user_taste

logger = logging.getLogger(__name__)


async def run_daily_pipeline(*, force: bool = False) -> dict[str, Any]:
    """Idempotent daily collector + skeleton/embedding + recommendation + taste pipeline."""
    today = date.today()
    async with db_mod.AsyncSessionLocal() as db:
        if not force:
            stale_cutoff = datetime.now(timezone.utc) - timedelta(minutes=30)
            existing_runs = list(
                (
                    await db.execute(
                        select(SystemJobRun).where(
                            SystemJobRun.job_name == "daily_discovery",
                            SystemJobRun.run_date == today,
                            SystemJobRun.status.in_(("running", "completed")),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for er in existing_runs:
                if er.status == "completed":
                    return {"skipped": True, "reason": "already_completed"}
                if er.status == "running":
                    started = er.started_at
                    if started and started.tzinfo is None:
                        started = started.replace(tzinfo=timezone.utc)
                    if started and started >= stale_cutoff:
                        return {"skipped": True, "reason": "already_running"}
                    er.status = "failed"
                    er.details = {"error": "marked stale after 30m"}
                    er.finished_at = datetime.now(timezone.utc)
            await db.commit()

        run_row = SystemJobRun(
            job_name="daily_discovery",
            run_date=today,
            status="running",
        )
        db.add(run_row)
        await db.commit()
        await db.refresh(run_row)

        try:
            # Pick first user's prefs (or platform defaults) for AI collector query planning & shared catalog
            first_profile = (await db.execute(select(UserProfile).limit(1))).scalar_one_or_none()
            shared_prefs = get_effective_model_prefs(first_profile)

            collect_stats = await collect_dual_pools_for_platform(
                db,
                limit_per_pool=settings.DAILY_CATALOG_FETCH_LIMIT,
                prefs=shared_prefs,
                user_id=first_profile.user_id if first_profile else None,
            )

            unindexed_catalog = list(
                (
                    await db.execute(
                        select(PublicCatalogPaper)
                        .where(PublicCatalogPaper.structure_embedding_model.is_(None))
                        .order_by(PublicCatalogPaper.fetched_at.desc())
                        .limit(10)
                    )
                )
                .scalars()
                .all()
            )
            if unindexed_catalog:
                await embed_catalog_papers(
                    db,
                    unindexed_catalog,
                    prefs=shared_prefs,
                    user_id=first_profile.user_id if first_profile else None,
                )

            users = list((await db.execute(select(User))).scalars().all())
            recs_generated = 0
            for u in users:
                prof = (
                    await db.execute(select(UserProfile).where(UserProfile.user_id == u.id))
                ).scalar_one_or_none()
                await ensure_user_papers_indexed(db, u.id, prof, limit=5)
                await evolve_user_taste(db, u.id, force_llm=False, trigger="daily_scheduler")
                recs = await generate_daily_recommendations_for_user(
                    db, u.id, rec_date=today, force_refresh=False
                )
                recs_generated += len(recs)

            catalog_total = int(
                (await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0
            )
            details = {
                "collect": collect_stats,
                "catalog_total": catalog_total,
                "users_processed": len(users),
                "recs_total": recs_generated,
            }
            run_row.status = "completed"
            run_row.details = details
            run_row.finished_at = datetime.now(timezone.utc)
            await db.commit()
            return details
        except Exception as exc:
            logger.exception("Daily pipeline failed: %s", exc)
            run_row.status = "failed"
            run_row.details = {"error": str(exc)}
            run_row.finished_at = datetime.now(timezone.utc)
            await db.commit()
            return {"error": str(exc)}


async def arq_daily_discovery_job(_ctx: dict[str, Any]) -> dict[str, Any]:
    return await run_daily_pipeline(force=False)


class WorkerSettings:
    """Production arq worker entrypoint: `arq app.workers.scheduler.WorkerSettings`."""

    functions = [arq_daily_discovery_job]
    redis_settings = RedisSettings.from_dsn(settings.REDIS_URL)
