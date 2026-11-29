from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.event import InteractionEvent
from app.models.user import User
from app.schemas.settings import BatchEventsRequest

router = APIRouter(prefix="/api/v1/events", tags=["events"])


@router.post("", status_code=202)
async def ingest_events(
    payload: BatchEventsRequest,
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
    return {"accepted": len(payload.events)}
