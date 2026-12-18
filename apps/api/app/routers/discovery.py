from datetime import date, datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database as db_mod
from app.core.database import get_db
from app.core.model_router import get_effective_model_prefs
from app.core.security import get_current_user
from app.models.discovery import DailyRecommendation, PublicCatalogPaper
from app.models.event import InteractionEvent
from app.models.user import User, UserProfile
from app.schemas.discovery import (
    CatalogPaperSummary,
    CatalogPoolItemOut,
    CatalogPreviewResponse,
    CatalogSaveResponse,
    DailyDiscoveryResponse,
    DailyRecommendationOut,
    DiscoveryJobStatusResponse,
    DiscoveryPreferencesUpdate,
    DiscoverySourcesUpdateRequest,
    DiscoverySourceTestRequest,
    RecommendationFeedbackRequest,
    RecommendationFeedbackResponse,
)
from app.services.collector.collector_service import collect_dual_pools_for_platform
from app.services.collector.connectors import test_discovery_source
from app.services.collector.source_config import (
    load_discovery_source_config,
    save_discovery_source_config,
    serialize_discovery_source_config,
)
from app.services.isomorphism.discovery_service import (
    build_user_library_index,
    find_existing_user_paper_for_catalog,
    generate_catalog_preview,
    generate_daily_recommendations_for_user,
    get_active_recommendations_for_user,
    match_catalog_in_library_index,
    save_catalog_paper_to_library,
    save_recommendation_to_library,
)
from app.services.isomorphism.embedding_service import ensure_user_papers_indexed
from app.services.isomorphism.progress_tracker import discovery_progress
from app.services.taste.taste_service import evolve_user_taste

router = APIRouter(prefix="/api/v1/discovery", tags=["discovery"])


async def _get_or_create_profile(db: AsyncSession, user_id: str) -> UserProfile:
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(user_id=user_id)
        db.add(profile)
        await db.commit()
        await db.refresh(profile)
    return profile


def _to_catalog_summary(cp: PublicCatalogPaper) -> CatalogPaperSummary:
    return CatalogPaperSummary(
        id=cp.id,
        source_type=cp.source_type,
        external_id=cp.external_id,
        doi=cp.doi,
        source_url=cp.source_url,
        pdf_url=cp.pdf_url,
        title=cp.title,
        authors=cp.authors or [],
        abstract=cp.abstract or "",
        published_year=cp.published_year,
        venue=cp.venue or "",
        primary_discipline=cp.primary_discipline,
        pool_track=cp.pool_track,
        citation_count=cp.citation_count,
        source_category=cp.source_category or "academic_api",
        credibility_tier=int(cp.credibility_tier or 1),
        credibility_score=float(cp.credibility_score if cp.credibility_score is not None else 0.9),
        source_domain=cp.source_domain or "",
        core_tension=cp.core_tension or "",
        mechanism_pattern=cp.mechanism_pattern or "",
        constraints_and_tradeoffs=cp.constraints_and_tradeoffs or "",
        abstract_analogy=cp.abstract_analogy or "",
        keywords_de_domainized=cp.keywords_de_domainized or [],
    )


def _ensure_utc_datetime(dt: datetime | None, fallback_date: date) -> datetime:
    if dt is None:
        return datetime(fallback_date.year, fallback_date.month, fallback_date.day, tzinfo=timezone.utc)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


async def _serialize_recommendations(
    db: AsyncSession, recs: list[DailyRecommendation]
) -> list[DailyRecommendationOut]:
    if not recs:
        return []
    cat_ids = [r.catalog_paper_id for r in recs]
    cats = {
        c.id: c
        for c in (
            await db.execute(select(PublicCatalogPaper).where(PublicCatalogPaper.id.in_(cat_ids)))
        )
        .scalars()
        .all()
    }
    out: list[DailyRecommendationOut] = []
    for r in recs:
        cp = cats.get(r.catalog_paper_id)
        if not cp:
            continue
        out.append(
            DailyRecommendationOut(
                id=r.id,
                rec_date=r.rec_date,
                track_type=r.track_type,  # type: ignore[arg-type]
                matched_user_paper_id=r.matched_user_paper_id,
                isomorphic_score=r.isomorphic_score,
                domain_sim=r.domain_sim,
                structure_sim=r.structure_sim,
                plain_reason_json=r.plain_reason_json or {},
                preview_json=r.preview_json,
                feedback_status=r.feedback_status,  # type: ignore[arg-type]
                feedback_reason=r.feedback_reason,
                saved_paper_id=r.saved_paper_id,
                catalog_paper=_to_catalog_summary(cp),
                created_at=_ensure_utc_datetime(r.created_at, r.rec_date),
            )
        )
    return out


@router.get("/catalog", response_model=list[CatalogPoolItemOut])
async def list_shared_catalog_pool(
    limit: int = Query(default=200, ge=1, le=18000),
    source_category: str | None = Query(default=None),
    max_tier: int | None = Query(default=None, ge=1, le=4),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(PublicCatalogPaper)
    if source_category:
        stmt = stmt.where(PublicCatalogPaper.source_category == source_category)
    if max_tier is not None:
        stmt = stmt.where(PublicCatalogPaper.credibility_tier <= max_tier)
    rows = (
        await db.execute(
            stmt.order_by(PublicCatalogPaper.fetched_at.desc()).limit(limit)
        )
    ).scalars().all()
    lib_idx = await build_user_library_index(db, current_user.id)

    return [
        CatalogPoolItemOut(
            catalog_paper=_to_catalog_summary(cp),
            saved_paper_id=(
                matched.id if (matched := match_catalog_in_library_index(cp, lib_idx)) else None
            ),
        )
        for cp in rows
    ]


@router.post("/catalog/{catalog_paper_id}/save", response_model=CatalogSaveResponse)
async def save_catalog_item_to_library(
    catalog_paper_id: str,
    reset_stage: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    cp = (
        await db.execute(
            select(PublicCatalogPaper).where(PublicCatalogPaper.id == catalog_paper_id)
        )
    ).scalar_one_or_none()
    if not cp:
        raise HTTPException(status_code=404, detail="找不到此共同探索池文獻")

    already_in_library = (
        await find_existing_user_paper_for_catalog(db, user_id=current_user.id, cp=cp)
    ) is not None
    paper = await save_catalog_paper_to_library(db, user_id=current_user.id, cp=cp)
    if reset_stage and paper.lifecycle_stage != "stardust":
        paper.lifecycle_stage = "stardust"
    db.add(
        InteractionEvent(
            user_id=current_user.id,
            paper_id=paper.id,
            event_type="recommendation_saved",
            payload={
                "catalog_paper_id": cp.id,
                "source": "library_3d_shelf",
                "already_in_library": already_in_library,
            },
        )
    )
    await db.commit()
    return CatalogSaveResponse(
        catalog_paper_id=cp.id,
        saved_paper_id=paper.id,
        title=paper.title,
        already_in_library=already_in_library,
    )


@router.get("/daily", response_model=DailyDiscoveryResponse)
async def get_daily_discovery(
    auto_generate: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    today = date.today()

    catalog_size = int(
        (await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0
    )

    if auto_generate:
        if catalog_size == 0:
            prefs = get_effective_model_prefs(profile)
            await collect_dual_pools_for_platform(
                db,
                interest_seeds=profile.interest_domains or [],
                prefs=prefs,
                user_id=current_user.id,
            )
            catalog_size = int(
                (await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0
            )
        recs = await generate_daily_recommendations_for_user(
            db, current_user.id, rec_date=today, force_refresh=False
        )
    else:
        recs = await get_active_recommendations_for_user(db, current_user.id, today)

    return DailyDiscoveryResponse(
        rec_date=today,
        cross_domain_ratio=float(
            profile.cross_domain_ratio if profile.cross_domain_ratio is not None else 0.3
        ),
        daily_rec_count=int(profile.daily_rec_count or 5),
        recommendations=await _serialize_recommendations(db, recs),
        catalog_size=catalog_size,
    )


async def _execute_refresh_pipeline(
    db: AsyncSession,
    *,
    user_id: str,
    collect_fresh: bool,
) -> tuple[UserProfile, list[DailyRecommendation], int]:
    profile = await _get_or_create_profile(db, user_id)
    today = date.today()
    cb = discovery_progress.make_callback(user_id)

    catalog_size = int(
        (await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0
    )
    if collect_fresh or catalog_size == 0:
        prefs = get_effective_model_prefs(profile)
        await collect_dual_pools_for_platform(
            db,
            interest_seeds=profile.interest_domains or [],
            prefs=prefs,
            user_id=user_id,
            progress_cb=cb,
        )
        catalog_size = int(
            (await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0
        )

    if cb:
        cb("indexing_library", "正在檢查並補齊個人書庫種子論文的雙向量索引...", 40, 0, 0)
    await ensure_user_papers_indexed(db, user_id, profile, limit=5)

    recs = await generate_daily_recommendations_for_user(
        db, user_id, rec_date=today, force_refresh=True, progress_cb=cb
    )
    discovery_progress.complete(user_id, result_count=len(recs))
    return profile, recs, catalog_size


async def _run_background_refresh_task(user_id: str, collect_fresh: bool) -> None:
    try:
        async with db_mod.AsyncSessionLocal() as session:
            await _execute_refresh_pipeline(
                session, user_id=user_id, collect_fresh=collect_fresh
            )
    except Exception as exc:
        discovery_progress.fail(user_id, error=str(exc))


@router.get("/status", response_model=DiscoveryJobStatusResponse)
async def get_discovery_job_status(
    current_user: User = Depends(get_current_user),
):
    return DiscoveryJobStatusResponse(**discovery_progress.get(current_user.id).to_dict())


@router.post("/refresh")
async def refresh_daily_discovery(
    background_tasks: BackgroundTasks,
    collect_fresh: bool = Query(default=False),
    async_mode: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if async_mode:
        if discovery_progress.is_running(current_user.id):
            return DiscoveryJobStatusResponse(**discovery_progress.get(current_user.id).to_dict())
        state = discovery_progress.start(current_user.id, collect_fresh=collect_fresh)
        background_tasks.add_task(_run_background_refresh_task, current_user.id, collect_fresh)
        return DiscoveryJobStatusResponse(**state.to_dict())

    discovery_progress.start(current_user.id, collect_fresh=collect_fresh)
    try:
        profile, recs, catalog_size = await _execute_refresh_pipeline(
            db, user_id=current_user.id, collect_fresh=collect_fresh
        )
    except Exception as exc:
        discovery_progress.fail(current_user.id, error=str(exc))
        raise

    return DailyDiscoveryResponse(
        rec_date=date.today(),
        cross_domain_ratio=float(
            profile.cross_domain_ratio if profile.cross_domain_ratio is not None else 0.3
        ),
        daily_rec_count=int(profile.daily_rec_count or 5),
        recommendations=await _serialize_recommendations(db, recs),
        catalog_size=catalog_size,
    )


@router.patch("/preferences")
async def update_discovery_preferences(
    payload: DiscoveryPreferencesUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    profile.cross_domain_ratio = round(float(payload.cross_domain_ratio), 2)
    profile.daily_rec_count = int(payload.daily_rec_count)
    reading_prefs = dict(profile.reading_preferences or {})
    reading_prefs["cross_domain_ratio"] = profile.cross_domain_ratio
    reading_prefs["daily_rec_count"] = profile.daily_rec_count
    profile.reading_preferences = reading_prefs
    await db.commit()
    await db.refresh(profile)
    return {
        "cross_domain_ratio": profile.cross_domain_ratio,
        "daily_rec_count": profile.daily_rec_count,
    }


@router.post("/recommendations/{rec_id}/feedback", response_model=RecommendationFeedbackResponse)
async def submit_recommendation_feedback(
    rec_id: str,
    payload: RecommendationFeedbackRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(
            select(DailyRecommendation).where(
                DailyRecommendation.id == rec_id,
                DailyRecommendation.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if not rec:
        raise HTTPException(status_code=404, detail="找不到此推薦卡片或無權限存取")

    rec.feedback_status = payload.status
    if payload.reason is not None:
        rec.feedback_reason = payload.reason.strip() or None

    saved_paper_id = rec.saved_paper_id
    already_in_library = False
    if payload.status == "saved":
        cp = (
            await db.execute(
                select(PublicCatalogPaper).where(PublicCatalogPaper.id == rec.catalog_paper_id)
            )
        ).scalar_one_or_none()
        if cp is not None:
            already_in_library = (
                await find_existing_user_paper_for_catalog(db, user_id=current_user.id, cp=cp)
            ) is not None
        paper = await save_recommendation_to_library(db, user_id=current_user.id, rec=rec)
        saved_paper_id = paper.id

    event_type = f"recommendation_{payload.status}"
    db.add(
        InteractionEvent(
            user_id=current_user.id,
            paper_id=saved_paper_id,
            event_type=event_type,
            payload={
                "recommendation_id": rec.id,
                "catalog_paper_id": rec.catalog_paper_id,
                "track_type": rec.track_type,
                "reason": rec.feedback_reason,
                "already_in_library": already_in_library,
            },
        )
    )
    await db.commit()
    await db.refresh(rec)

    # Refresh lightweight taste weights immediately on feedback
    await evolve_user_taste(db, current_user.id, force_llm=False, trigger="rec_feedback")

    return RecommendationFeedbackResponse(
        id=rec.id,
        feedback_status=rec.feedback_status,
        feedback_reason=rec.feedback_reason,
        saved_paper_id=saved_paper_id,
        already_in_library=already_in_library,
    )


@router.post("/recommendations/{rec_id}/preview", response_model=CatalogPreviewResponse)
async def preview_recommendation_macro(
    rec_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(
            select(DailyRecommendation).where(
                DailyRecommendation.id == rec_id,
                DailyRecommendation.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if not rec:
        raise HTTPException(status_code=404, detail="找不到此推薦卡片或無權限存取")

    preview = await generate_catalog_preview(db, current_user.id, rec)
    return CatalogPreviewResponse(
        recommendation_id=rec.id,
        catalog_paper_id=rec.catalog_paper_id,
        one_line_hook=preview.get("one_line_hook", ""),
        pain_point_story=preview.get("pain_point_story", ""),
        core_trick=preview.get("core_trick", ""),
        familiar_analogy=preview.get("familiar_analogy", ""),
        worth_deep_reading_for=preview.get("worth_deep_reading_for", ""),
        model_used=preview.get("model_used", ""),
    )


@router.post("/backfill-library")
async def backfill_user_library_embeddings(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    updated = await ensure_user_papers_indexed(db, current_user.id, profile, limit=100)
    return {"ok": True, "indexed_count": updated}


@router.get("/sources")
async def get_discovery_sources(
    _current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    cfg = load_discovery_source_config()
    total = int((await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0)
    cat_rows = (
        await db.execute(
            select(PublicCatalogPaper.source_category, func.count(PublicCatalogPaper.id)).group_by(
                PublicCatalogPaper.source_category
            )
        )
    ).all()
    src_rows = (
        await db.execute(
            select(PublicCatalogPaper.source_type, func.count(PublicCatalogPaper.id)).group_by(
                PublicCatalogPaper.source_type
            )
        )
    ).all()
    tier_rows = (
        await db.execute(
            select(PublicCatalogPaper.credibility_tier, func.count(PublicCatalogPaper.id)).group_by(
                PublicCatalogPaper.credibility_tier
            )
        )
    ).all()
    return {
        **serialize_discovery_source_config(cfg),
        "stats": {
            "total": total,
            "by_category": {str(k or "academic_api"): int(v) for k, v in cat_rows},
            "by_source_type": {str(k or "openalex"): int(v) for k, v in src_rows},
            "by_tier": {str(k if k is not None else 1): int(v) for k, v in tier_rows},
        },
    }


@router.put("/sources")
async def update_discovery_sources(
    payload: DiscoverySourcesUpdateRequest,
    _current_user: User = Depends(get_current_user),
):
    saved = save_discovery_source_config(payload.model_dump(exclude_none=True))
    return {
        "ok": True,
        **serialize_discovery_source_config(saved),
        "message": "共用探索池來源設定已儲存並立即生效。",
    }


@router.post("/sources/test")
async def probe_discovery_source(
    payload: DiscoverySourceTestRequest,
    _current_user: User = Depends(get_current_user),
):
    cfg = load_discovery_source_config()
    return await test_discovery_source(
        connector_id=payload.connector_id,
        rss_url=payload.rss_url,
        query=payload.query,
        cfg=cfg,
    )
