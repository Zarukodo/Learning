from fastapi import APIRouter, BackgroundTasks, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database as db_mod
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.event import InteractionEvent
from app.models.user import User, UserProfile
from app.schemas.settings import BatchEventsRequest
from app.services.taste.taste_service import evolve_user_taste

router = APIRouter(prefix="/api/v1/events", tags=["events"])


async def _maybe_evolve_taste(user_id: str) -> None:
    async with db_mod.AsyncSessionLocal() as session:
        await evolve_user_taste(session, user_id, force_llm=False, trigger="event_threshold")


@router.post("", status_code=202)
async def ingest_events(
    payload: BatchEventsRequest,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    for item in payload.events:
        db.add(
            InteractionEvent(
                user_id=current_user.id,
                paper_id=item.paper_id,
                event_type=item.event_type,
                payload=item.payload,
            )
        )
    await db.commit()

    total_events = int(
        (
            await db.execute(
                select(func.count(InteractionEvent.id)).where(
                    InteractionEvent.user_id == current_user.id
                )
            )
        ).scalar()
        or 0
    )
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    prev_processed = int((profile.taste_weights or {}).get("processed_event_count", 0)) if profile else 0
    if total_events - prev_processed >= 10:
        background_tasks.add_task(_maybe_evolve_taste, current_user.id)

    return {"accepted": len(payload.events)}
