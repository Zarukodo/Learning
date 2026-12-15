import json

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.model_router import ModelConfigError
from app.core.security import get_current_user
from app.models.user import User
from app.schemas.nebula import (
    CollisionRunRequest,
    CreateInsightCardRequest,
    InsightCardOut,
    InsightCreateResponse,
    UpdateInsightCardRequest,
)
from app.services.collision.collision_service import run_dual_paper_collision_stream
from app.services.nebula.insight_service import (
    create_insight_card,
    delete_insight_card,
    get_insight_card,
    list_insight_cards,
    update_insight_card,
)

router = APIRouter(prefix="/api/v1", tags=["collision", "insights"])


@router.post("/collision/run")
async def run_collision_sse(
    payload: CollisionRunRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    async def event_gen():
        try:
            async for ev in run_dual_paper_collision_stream(
                db,
                current_user.id,
                paper_a_id=payload.paper_a_id,
                paper_b_id=payload.paper_b_id,
                direction=payload.direction,
                user_prompt=payload.user_prompt,
            ):
                yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
        except ModelConfigError as exc:
            yield f"data: {json.dumps({'event': 'error', 'error': str(exc)}, ensure_ascii=False)}\n\n"
        except (ValueError, LookupError) as exc:
            yield f"data: {json.dumps({'event': 'error', 'error': str(exc)}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'event': 'error', 'error': f'雙論文推演失敗: {exc}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.get("/insights", response_model=list[InsightCardOut])
async def list_user_insights(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await list_insight_cards(db, current_user.id)


@router.post("/insights", response_model=InsightCreateResponse)
async def create_user_insight(
    payload: CreateInsightCardRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await create_insight_card(
        db,
        current_user.id,
        title=payload.title,
        card_type=payload.card_type,
        content_md=payload.content_md,
        content_json=payload.content_json,
        source_paper_ids=payload.source_paper_ids,
    )


@router.get("/insights/{insight_id}", response_model=InsightCardOut)
async def get_user_insight(
    insight_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    card = await get_insight_card(db, current_user.id, insight_id)
    if not card:
        raise HTTPException(status_code=404, detail="找不到此想法卡片或無權限存取")
    return card


@router.patch("/insights/{insight_id}", response_model=InsightCardOut)
async def update_user_insight(
    insight_id: str,
    payload: UpdateInsightCardRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    card = await update_insight_card(
        db,
        current_user.id,
        insight_id,
        title=payload.title,
        card_type=payload.card_type,
        content_md=payload.content_md,
        content_json=payload.content_json,
    )
    if not card:
        raise HTTPException(status_code=404, detail="找不到此想法卡片或無權限存取")
    return card


@router.delete("/insights/{insight_id}", status_code=204)
async def delete_user_insight(
    insight_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    deleted = await delete_insight_card(db, current_user.id, insight_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="找不到此想法卡片或無權限存取")
    return Response(status_code=204)
