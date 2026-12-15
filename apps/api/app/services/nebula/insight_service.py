import math
from typing import Any

from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.nebula import GraphEdge, InsightCard
from app.models.paper import Paper


def _serialize_card(card: InsightCard, source_paper_ids: list[str] | None = None) -> dict[str, Any]:
    src_ids = (
        list(source_paper_ids)
        if source_paper_ids is not None
        else list((card.content_json or {}).get("source_paper_ids") or [])
    )
    return {
        "id": card.id,
        "title": card.title,
        "card_type": card.card_type,
        "content_json": card.content_json or {},
        "content_md": card.content_md or "",
        "nebula_x": card.nebula_x,
        "nebula_y": card.nebula_y,
        "nebula_struct_x": card.nebula_struct_x,
        "nebula_struct_y": card.nebula_struct_y,
        "source_paper_ids": src_ids,
        "created_at": card.created_at,
        "updated_at": card.updated_at,
    }


def _serialize_edge(edge: GraphEdge) -> dict[str, Any]:
    return {
        "id": edge.id,
        "source_node_type": edge.source_node_type,
        "source_node_id": edge.source_node_id,
        "target_node_type": edge.target_node_type,
        "target_node_id": edge.target_node_id,
        "relation_type": edge.relation_type,
        "anchor_block_id": edge.anchor_block_id,
        "anchor_excerpt": None,
        "anchor_page_number": None,
        "weight": edge.weight,
        "explanation_md": edge.explanation_md,
        "is_user_verified": edge.is_user_verified,
        "created_at": edge.created_at,
    }


async def create_insight_card(
    db: AsyncSession,
    user_id: str,
    *,
    title: str,
    card_type: str = "collision_synthesis",
    content_md: str = "",
    content_json: dict | None = None,
    source_paper_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Create an insight card strictly owned by user_id and link it back to source papers via collided_from edges."""
    clean_source_ids = list(dict.fromkeys(pid for pid in (source_paper_ids or []) if pid))
    source_papers: list[Paper] = []
    if clean_source_ids:
        source_papers = list(
            (
                await db.execute(
                    select(Paper).where(Paper.id.in_(clean_source_ids), Paper.user_id == user_id)
                )
            )
            .scalars()
            .all()
        )
    valid_source_ids = [p.id for p in source_papers]

    # Compute initial coordinates as centroid of source papers + gentle offset
    def _centroid(attr_x: str, attr_y: str, angle: float = 0.7) -> tuple[float, float]:
        pts = [
            (getattr(p, attr_x), getattr(p, attr_y))
            for p in source_papers
            if getattr(p, attr_x) is not None and getattr(p, attr_y) is not None
        ]
        if not pts:
            return 0.0, 0.0
        mx = sum(x for x, _ in pts) / len(pts)
        my = sum(y for _, y in pts) / len(pts)
        return round(mx + math.cos(angle) * 34.0, 3), round(my + math.sin(angle) * 34.0, 3)

    dx, dy = _centroid("nebula_x", "nebula_y", 0.75)
    sx, sy = _centroid("nebula_struct_x", "nebula_struct_y", 0.75)
    hx, hy = _centroid("nebula_hybrid_x", "nebula_hybrid_y", 0.75)

    payload_json = dict(content_json or {})
    payload_json["source_paper_ids"] = valid_source_ids

    card = InsightCard(
        user_id=user_id,
        title=title.strip(),
        card_type=card_type,
        content_json=payload_json,
        content_md=content_md.strip(),
        nebula_x=dx,
        nebula_y=dy,
        nebula_struct_x=sx,
        nebula_struct_y=sy,
        nebula_hybrid_x=hx,
        nebula_hybrid_y=hy,
    )
    db.add(card)
    await db.flush()

    created_edges: list[GraphEdge] = []
    for sp in source_papers:
        edge = GraphEdge(
            user_id=user_id,
            source_node_type="insight_card",
            source_node_id=card.id,
            target_node_type="paper",
            target_node_id=sp.id,
            relation_type="collided_from",
            anchor_block_id=None,
            weight=0.95,
            explanation_md=f"靈感來源論文：《{sp.title}》",
            is_user_verified=True,
        )
        db.add(edge)
        created_edges.append(edge)

    await db.commit()
    await db.refresh(card)
    for edge in created_edges:
        await db.refresh(edge)

    return {
        "card": _serialize_card(card, valid_source_ids),
        "created_edges": [_serialize_edge(e) for e in created_edges],
    }


async def list_insight_cards(db: AsyncSession, user_id: str) -> list[dict[str, Any]]:
    cards = list(
        (
            await db.execute(
                select(InsightCard)
                .where(InsightCard.user_id == user_id)
                .order_by(InsightCard.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_serialize_card(c) for c in cards]


async def get_insight_card(db: AsyncSession, user_id: str, card_id: str) -> dict[str, Any] | None:
    card = (
        await db.execute(
            select(InsightCard).where(InsightCard.id == card_id, InsightCard.user_id == user_id)
        )
    ).scalar_one_or_none()
    if not card:
        return None
    edges = (
        await db.execute(
            select(GraphEdge).where(
                GraphEdge.user_id == user_id,
                GraphEdge.source_node_type == "insight_card",
                GraphEdge.source_node_id == card.id,
                GraphEdge.target_node_type == "paper",
            )
        )
    ).scalars().all()
    src_ids = list(
        dict.fromkeys(
            [e.target_node_id for e in edges]
            + list((card.content_json or {}).get("source_paper_ids") or [])
        )
    )
    return _serialize_card(card, src_ids)


async def update_insight_card(
    db: AsyncSession,
    user_id: str,
    card_id: str,
    *,
    title: str | None = None,
    card_type: str | None = None,
    content_md: str | None = None,
    content_json: dict | None = None,
) -> dict[str, Any] | None:
    card = (
        await db.execute(
            select(InsightCard).where(InsightCard.id == card_id, InsightCard.user_id == user_id)
        )
    ).scalar_one_or_none()
    if not card:
        return None
    if title is not None:
        card.title = title.strip()
    if card_type is not None:
        card.card_type = card_type
    if content_md is not None:
        card.content_md = content_md
    if content_json is not None:
        merged = dict(card.content_json or {})
        merged.update(content_json)
        card.content_json = merged
    await db.commit()
    await db.refresh(card)
    return _serialize_card(card)


async def delete_insight_card(db: AsyncSession, user_id: str, card_id: str) -> bool:
    card = (
        await db.execute(
            select(InsightCard).where(InsightCard.id == card_id, InsightCard.user_id == user_id)
        )
    ).scalar_one_or_none()
    if not card:
        return False

    await db.execute(
        delete(GraphEdge).where(
            GraphEdge.user_id == user_id,
            or_(
                (GraphEdge.source_node_type == "insight_card") & (GraphEdge.source_node_id == card_id),
                (GraphEdge.target_node_type == "insight_card") & (GraphEdge.target_node_id == card_id),
            ),
        )
    )
    await db.delete(card)
    await db.commit()
    return True
