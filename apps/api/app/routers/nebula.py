from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.user import User
from app.schemas.nebula import (
    GraphEdgeOut,
    GraphEdgeUpsertRequest,
    NebulaGraphResponse,
    RecomputeNebulaRequest,
)
from app.services.nebula.nebula_service import (
    create_or_delete_graph_edge,
    get_nebula_graph,
    recompute_nebula_graph,
)

router = APIRouter(prefix="/api/v1", tags=["nebula"])


@router.get("/nebula", response_model=NebulaGraphResponse)
async def fetch_nebula_graph(
    view_mode: Literal["domain", "structure", "hybrid"] = Query(default="domain"),
    w: float | None = Query(default=None, ge=0.0, le=1.0),
    auto_layout: bool = Query(default=True),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_nebula_graph(
        db,
        current_user.id,
        view_mode=view_mode,
        w=w,
        auto_layout=auto_layout,
    )


@router.post("/nebula/recompute", response_model=NebulaGraphResponse)
async def recompute_nebula(
    payload: RecomputeNebulaRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    req = payload or RecomputeNebulaRequest()
    return await recompute_nebula_graph(
        db,
        current_user.id,
        view_mode=req.view_mode,
        w=req.w,
    )


@router.post("/graph/edges")
async def upsert_or_delete_graph_edge(
    payload: GraphEdgeUpsertRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        res = await create_or_delete_graph_edge(
            db,
            current_user.id,
            action=payload.action,
            edge_id=payload.edge_id,
            source_node_type=payload.source_node_type,
            source_node_id=payload.source_node_id,
            target_node_type=payload.target_node_type,
            target_node_id=payload.target_node_id,
            relation_type=payload.relation_type,
            anchor_block_id=payload.anchor_block_id,
            weight=payload.weight,
            explanation_md=payload.explanation_md,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

    if res.get("deleted"):
        return res
    return {"deleted": False, "edge": GraphEdgeOut(**res["edge"])}


@router.delete("/graph/edges/{edge_id}")
async def delete_graph_edge(
    edge_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await create_or_delete_graph_edge(
            db,
            current_user.id,
            action="delete",
            edge_id=edge_id,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
