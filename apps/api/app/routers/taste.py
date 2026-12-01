from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.user import User, UserProfile
from app.schemas.discovery import TasteOverrideRequest, TasteProfileResponse
from app.services.taste.taste_service import (
    DEFAULT_DIMENSIONS,
    evolve_user_taste,
    override_user_taste,
)

router = APIRouter(prefix="/api/v1/taste", tags=["taste"])


def _to_taste_response(profile: UserProfile) -> TasteProfileResponse:
    weights = dict(profile.taste_weights or {})
    return TasteProfileResponse(
        taste_summary_md=profile.taste_summary_md or "",
        taste_updated_at=profile.taste_updated_at,
        dimensions=weights.get("dimensions") or dict(DEFAULT_DIMENSIONS),
        top_mechanisms=weights.get("top_mechanisms") or [],
        positive_disciplines=weights.get("positive_disciplines") or {},
        negative_disciplines=weights.get("negative_disciplines") or {},
        signal_stats=weights.get("signal_stats") or {},
        history=weights.get("history") or [],
        interest_domains=profile.interest_domains or [],
        familiar_domains=profile.familiar_domains or [],
    )


@router.get("/profile", response_model=TasteProfileResponse)
async def get_taste_profile(
    refresh: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    if refresh or not profile or not (profile.taste_summary_md or "").strip():
        profile = await evolve_user_taste(
            db,
            current_user.id,
            force_llm=refresh,
            trigger="manual_refresh" if refresh else "initial_view",
        )
    return _to_taste_response(profile)


@router.put("/profile/override", response_model=TasteProfileResponse)
async def update_taste_override(
    payload: TasteOverrideRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await override_user_taste(
        db,
        current_user.id,
        taste_summary_md=payload.taste_summary_md,
        dimensions=payload.dimensions,
        top_mechanisms=payload.top_mechanisms,
    )
    return _to_taste_response(profile)
