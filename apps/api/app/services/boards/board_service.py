from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_board import (
    BoardReturnInboxItem,
    KnowledgeBoard,
    KnowledgeBoardItem,
)
from app.models.nebula import GraphEdge, InsightCard
from app.models.paper import Paper, PaperArtifact, PaperBlock, PaperSkeleton
from app.models.user import UserProfile
from app.services.nebula import insight_service

VALID_STANCES = ("must_follow", "devils_advocate", "analogy_only", "notes_only")
VALID_LENSES = ("academic", "editorial", "plain")
VALID_ITEM_TYPES = ("paper", "insight_card", "category")
VALID_INBOX_TYPES = (
    "insight_draft",
    "paper_note",
    "supplement_suggestion",
    "open_question",
)

BOARD_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "literature_review",
        "title_zh": "文獻回顧整理",
        "title_en": "Literature Review",
        "description_zh": "聚焦少數核心文獻與反方研究，保留原文出處與前提假設對照。",
        "description_en": "Focus on key papers & counter-evidence with strict block traceability.",
        "default_lens": "academic",
        "default_handoff_zh": "請嚴格依據白板文獻的假設、實驗限制與我的筆記進行綜合比對，勿自行推論未記載的事實。",
        "default_handoff_en": "Synthesize strictly from pinned papers, assumptions, limits, and my notes without inventing claims.",
    },
    {
        "id": "report_writing",
        "title_zh": "報告／文章寫作備料",
        "title_en": "Report & Essay Prep",
        "description_zh": "將多篇文章與靈感卡整理成論點脈絡、證據支撐與反方警示，方便推演大綱。",
        "description_en": "Organize papers and insight cards into argument flow, evidence, and counterpoints.",
        "default_lens": "editorial",
        "default_handoff_zh": "請依核心論點、支撐證據與反方提醒幫我梳理寫作結構，保留每條證據的來源標題。",
        "default_handoff_en": "Structure arguments, supporting evidence, and counterpoints while citing each source title.",
    },
    {
        "id": "cross_domain_study",
        "title_zh": "陌生領域快速自學",
        "title_en": "Cross-Domain Learning",
        "description_zh": "帶入我熟悉的背景領域與白話筆記，幫助外部助手用我聽得懂的類比展開討論。",
        "description_en": "Bring your familiar domains and plain notes so assistants explain via tailored analogies.",
        "default_lens": "plain",
        "default_handoff_zh": "請結合我熟悉的領域背景舉例說明，先建立直覺心智模型再逐步進入細節。",
        "default_handoff_en": "Explain using analogies from my familiar domains first before diving into technical details.",
    },
    {
        "id": "perspective_clash",
        "title_zh": "雙觀點碰撞比較",
        "title_en": "Perspective Clash",
        "description_zh": "並排支持方與反方文獻及跨領域借鏡，檢驗想法盲點與可行性。",
        "description_en": "Compare core claims against devil's advocate papers and cross-domain analogies.",
        "default_lens": "academic",
        "default_handoff_zh": "請重點指出核心基準與反方檢核文獻之間的張力與適用邊界條件。",
        "default_handoff_en": "Highlight tensions and boundary conditions between Must-Follow and Devil's Advocate items.",
    },
]

_STANCE_LABELS_ZH = {
    "must_follow": "📌 核心基準（Must-Follow）",
    "devils_advocate": "⚔️ 反方檢核（Devil's Advocate）",
    "analogy_only": "💡 跨領域借鏡（Analogy Only）",
    "notes_only": "📝 僅用我的筆記（Notes Only）",
}

_STANCE_LABELS_EN = {
    "must_follow": "Must-Follow Baseline",
    "devils_advocate": "Devil's Advocate / Counter-Check",
    "analogy_only": "Cross-Domain Analogy Only",
    "notes_only": "User Notes Only",
}


def list_board_templates() -> list[dict[str, Any]]:
    return list(BOARD_TEMPLATES)


def _utc_iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def _serialize_item(item: KnowledgeBoardItem) -> dict[str, Any]:
    return {
        "id": item.id,
        "board_id": item.board_id,
        "item_type": item.item_type,
        "ref_id": item.ref_id,
        "ref_title": item.ref_title_cache,
        "stance": item.stance,
        "user_note": item.user_note,
        "included_in_briefing": bool(item.included_in_briefing),
        "sort_order": item.sort_order,
        "pos_x": item.pos_x,
        "pos_y": item.pos_y,
        "created_at": _utc_iso(item.created_at),
        "updated_at": _utc_iso(item.updated_at),
    }


def _serialize_board_summary(
    board: KnowledgeBoard,
    item_count: int = 0,
    pending_inbox_count: int = 0,
) -> dict[str, Any]:
    return {
        "id": board.id,
        "title": board.title,
        "description": board.description,
        "template_type": board.template_type,
        "briefing_lens": board.briefing_lens,
        "handoff_note": board.handoff_note,
        "links": list(board.links_json or []),
        "is_active": bool(board.is_active),
        "item_count": item_count,
        "pending_inbox_count": pending_inbox_count,
        "created_at": _utc_iso(board.created_at),
        "updated_at": _utc_iso(board.updated_at),
    }


def _serialize_inbox_item(entry: BoardReturnInboxItem) -> dict[str, Any]:
    return {
        "id": entry.id,
        "board_id": entry.board_id,
        "entry_type": entry.entry_type,
        "title": entry.title,
        "content_md": entry.content_md,
        "source_paper_ids": list(entry.source_paper_ids or []),
        "suggested_paper_id": entry.suggested_paper_id,
        "suggested_stance": entry.suggested_stance,
        "source_agent": entry.source_agent,
        "status": entry.status,
        "created_at": _utc_iso(entry.created_at),
        "reviewed_at": _utc_iso(entry.reviewed_at),
    }


async def _get_owned_board(
    db: AsyncSession, user_id: str, board_id: str
) -> KnowledgeBoard:
    board = (
        await db.execute(
            select(KnowledgeBoard).where(
                KnowledgeBoard.id == board_id, KnowledgeBoard.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    if board is None:
        raise HTTPException(status_code=404, detail="Knowledge board not found")
    return board


async def _get_board_items(
    db: AsyncSession, user_id: str, board_id: str
) -> list[KnowledgeBoardItem]:
    return list(
        (
            await db.execute(
                select(KnowledgeBoardItem)
                .where(
                    KnowledgeBoardItem.board_id == board_id,
                    KnowledgeBoardItem.user_id == user_id,
                )
                .order_by(KnowledgeBoardItem.sort_order.asc(), KnowledgeBoardItem.created_at.asc())
            )
        )
        .scalars()
        .all()
    )


async def list_boards(db: AsyncSession, user_id: str) -> list[dict[str, Any]]:
    boards = list(
        (
            await db.execute(
                select(KnowledgeBoard)
                .where(KnowledgeBoard.user_id == user_id)
                .order_by(KnowledgeBoard.is_active.desc(), KnowledgeBoard.updated_at.desc())
            )
        )
        .scalars()
        .all()
    )
    if not boards:
        return []

    item_counts = dict(
        (
            await db.execute(
                select(KnowledgeBoardItem.board_id, func.count(KnowledgeBoardItem.id))
                .where(KnowledgeBoardItem.user_id == user_id)
                .group_by(KnowledgeBoardItem.board_id)
            )
        ).all()
    )
    inbox_counts = dict(
        (
            await db.execute(
                select(BoardReturnInboxItem.board_id, func.count(BoardReturnInboxItem.id))
                .where(
                    BoardReturnInboxItem.user_id == user_id,
                    BoardReturnInboxItem.status == "pending",
                )
                .group_by(BoardReturnInboxItem.board_id)
            )
        ).all()
    )
    return [
        _serialize_board_summary(
            b,
            item_count=int(item_counts.get(b.id, 0)),
            pending_inbox_count=int(inbox_counts.get(b.id, 0)),
        )
        for b in boards
    ]


async def get_board_detail(
    db: AsyncSession, user_id: str, board_id: str
) -> dict[str, Any]:
    board = await _get_owned_board(db, user_id, board_id)
    items = await _get_board_items(db, user_id, board.id)
    pending_count = int(
        (
            await db.execute(
                select(func.count(BoardReturnInboxItem.id)).where(
                    BoardReturnInboxItem.user_id == user_id,
                    BoardReturnInboxItem.board_id == board.id,
                    BoardReturnInboxItem.status == "pending",
                )
            )
        ).scalar()
        or 0
    )
    data = _serialize_board_summary(
        board, item_count=len(items), pending_inbox_count=pending_count
    )
    data["items"] = [_serialize_item(it) for it in items]
    return data


async def get_active_board(db: AsyncSession, user_id: str) -> KnowledgeBoard | None:
    return (
        await db.execute(
            select(KnowledgeBoard)
            .where(KnowledgeBoard.user_id == user_id, KnowledgeBoard.is_active.is_(True))
            .order_by(KnowledgeBoard.updated_at.desc())
        )
    ).scalars().first()


async def create_board(
    db: AsyncSession,
    user_id: str,
    *,
    title: str,
    description: str = "",
    template_type: str = "custom",
    briefing_lens: str | None = None,
    handoff_note: str | None = None,
    is_active: bool | None = None,
) -> dict[str, Any]:
    tpl = next((t for t in BOARD_TEMPLATES if t["id"] == template_type), None)
    eff_lens = briefing_lens if briefing_lens in VALID_LENSES else (
        tpl["default_lens"] if tpl else "academic"
    )
    eff_note = (
        handoff_note
        if handoff_note is not None
        else (tpl["default_handoff_zh"] if tpl else "")
    )

    existing_count = int(
        (
            await db.execute(
                select(func.count(KnowledgeBoard.id)).where(KnowledgeBoard.user_id == user_id)
            )
        ).scalar()
        or 0
    )
    activate = True if (is_active is True or (is_active is None and existing_count == 0)) else False
    if activate:
        await db.execute(
            update(KnowledgeBoard)
            .where(KnowledgeBoard.user_id == user_id)
            .values(is_active=False)
        )

    board = KnowledgeBoard(
        user_id=user_id,
        title=title.strip()[:255],
        description=description.strip(),
        template_type=template_type,
        briefing_lens=eff_lens,
        handoff_note=eff_note.strip(),
        links_json=[],
        is_active=activate,
    )
    db.add(board)
    await db.commit()
    await db.refresh(board)
    return await get_board_detail(db, user_id, board.id)


async def update_board(
    db: AsyncSession,
    user_id: str,
    board_id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    briefing_lens: str | None = None,
    handoff_note: str | None = None,
    links: list[dict[str, Any]] | None = None,
    is_active: bool | None = None,
) -> dict[str, Any]:
    board = await _get_owned_board(db, user_id, board_id)
    if title is not None and title.strip():
        board.title = title.strip()[:255]
    if description is not None:
        board.description = description.strip()
    if briefing_lens is not None:
        if briefing_lens not in VALID_LENSES:
            raise HTTPException(status_code=400, detail="Invalid briefing_lens")
        board.briefing_lens = briefing_lens
    if handoff_note is not None:
        board.handoff_note = handoff_note.strip()
    if links is not None:
        sanitized_links: list[dict[str, str]] = []
        for lk in links[:80]:
            src = str(lk.get("source_item_id") or "").strip()
            tgt = str(lk.get("target_item_id") or "").strip()
            rel = str(lk.get("relation") or "supports").strip()[:32]
            lbl = str(lk.get("label") or "").strip()[:120]
            if src and tgt and src != tgt:
                sanitized_links.append(
                    {
                        "source_item_id": src,
                        "target_item_id": tgt,
                        "relation": rel,
                        "label": lbl,
                    }
                )
        board.links_json = sanitized_links
    if is_active is True:
        await db.execute(
            update(KnowledgeBoard)
            .where(KnowledgeBoard.user_id == user_id, KnowledgeBoard.id != board.id)
            .values(is_active=False)
        )
        board.is_active = True
    elif is_active is False:
        board.is_active = False

    await db.commit()
    await db.refresh(board)
    return await get_board_detail(db, user_id, board.id)


async def delete_board(db: AsyncSession, user_id: str, board_id: str) -> dict[str, Any]:
    board = await _get_owned_board(db, user_id, board_id)
    was_active = bool(board.is_active)
    await db.delete(board)
    await db.commit()

    if was_active:
        next_board = (
            await db.execute(
                select(KnowledgeBoard)
                .where(KnowledgeBoard.user_id == user_id)
                .order_by(KnowledgeBoard.updated_at.desc())
            )
        ).scalars().first()
        if next_board is not None:
            next_board.is_active = True
            await db.commit()

    return {"ok": True, "deleted_board_id": board_id}


async def _resolve_item_title(
    db: AsyncSession,
    user_id: str,
    item_type: str,
    ref_id: str,
    fallback_title: str = "",
) -> str:
    if item_type == "paper":
        paper = (
            await db.execute(
                select(Paper).where(Paper.id == ref_id, Paper.user_id == user_id)
            )
        ).scalar_one_or_none()
        if paper is None:
            raise HTTPException(status_code=404, detail="Referenced paper not found")
        return paper.title
    if item_type == "insight_card":
        card = (
            await db.execute(
                select(InsightCard).where(InsightCard.id == ref_id, InsightCard.user_id == user_id)
            )
        ).scalar_one_or_none()
        if card is None:
            raise HTTPException(status_code=404, detail="Referenced insight card not found")
        return card.title
    if item_type == "category":
        prof = (
            await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
        ).scalar_one_or_none()
        cats = ((prof.reading_preferences if prof else {}) or {}).get("shelf_taxonomy", {}).get("categories", [])
        for c in cats:
            if str(c.get("id")) == ref_id:
                return str(c.get("name") or fallback_title or ref_id)
        return fallback_title or ref_id
    raise HTTPException(status_code=400, detail="Unsupported item_type")


async def add_board_item(
    db: AsyncSession,
    user_id: str,
    board_id: str,
    *,
    item_type: str,
    ref_id: str,
    stance: str = "must_follow",
    user_note: str = "",
    included_in_briefing: bool = True,
    pos_x: float | None = None,
    pos_y: float | None = None,
    ref_title: str = "",
) -> dict[str, Any]:
    if item_type not in VALID_ITEM_TYPES:
        raise HTTPException(status_code=400, detail="Invalid item_type")
    if stance not in VALID_STANCES:
        raise HTTPException(status_code=400, detail="Invalid stance")

    board = await _get_owned_board(db, user_id, board_id)
    resolved_title = await _resolve_item_title(db, user_id, item_type, ref_id, ref_title)

    existing = (
        await db.execute(
            select(KnowledgeBoardItem).where(
                KnowledgeBoardItem.board_id == board.id,
                KnowledgeBoardItem.user_id == user_id,
                KnowledgeBoardItem.item_type == item_type,
                KnowledgeBoardItem.ref_id == ref_id,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        existing.stance = stance
        if user_note:
            existing.user_note = user_note.strip()
        existing.included_in_briefing = included_in_briefing
        existing.ref_title_cache = resolved_title
        await db.commit()
        await db.refresh(existing)
        return _serialize_item(existing)

    current_items = await _get_board_items(db, user_id, board.id)
    idx = len(current_items)
    calc_x = pos_x if pos_x is not None else float(40 + (idx % 3) * 265)
    calc_y = pos_y if pos_y is not None else float(40 + (idx // 3) * 205)

    item = KnowledgeBoardItem(
        board_id=board.id,
        user_id=user_id,
        item_type=item_type,
        ref_id=ref_id,
        ref_title_cache=resolved_title,
        stance=stance,
        user_note=user_note.strip(),
        included_in_briefing=included_in_briefing,
        sort_order=idx,
        pos_x=calc_x,
        pos_y=calc_y,
    )
    db.add(item)
    board.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(item)
    return _serialize_item(item)


async def update_board_item(
    db: AsyncSession,
    user_id: str,
    board_id: str,
    item_id: str,
    *,
    stance: str | None = None,
    user_note: str | None = None,
    included_in_briefing: bool | None = None,
    sort_order: int | None = None,
    pos_x: float | None = None,
    pos_y: float | None = None,
) -> dict[str, Any]:
    board = await _get_owned_board(db, user_id, board_id)
    item = (
        await db.execute(
            select(KnowledgeBoardItem).where(
                KnowledgeBoardItem.id == item_id,
                KnowledgeBoardItem.board_id == board.id,
                KnowledgeBoardItem.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="Board item not found")

    if stance is not None:
        if stance not in VALID_STANCES:
            raise HTTPException(status_code=400, detail="Invalid stance")
        item.stance = stance
    if user_note is not None:
        item.user_note = user_note.strip()
    if included_in_briefing is not None:
        item.included_in_briefing = included_in_briefing
    if sort_order is not None:
        item.sort_order = sort_order
    if pos_x is not None:
        item.pos_x = pos_x
    if pos_y is not None:
        item.pos_y = pos_y

    board.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(item)
    return _serialize_item(item)


async def delete_board_item(
    db: AsyncSession, user_id: str, board_id: str, item_id: str
) -> dict[str, Any]:
    board = await _get_owned_board(db, user_id, board_id)
    item = (
        await db.execute(
            select(KnowledgeBoardItem).where(
                KnowledgeBoardItem.id == item_id,
                KnowledgeBoardItem.board_id == board.id,
                KnowledgeBoardItem.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="Board item not found")

    await db.delete(item)
    # Prune links touching the deleted item
    existing_links = list(board.links_json or [])
    board.links_json = [
        lk
        for lk in existing_links
        if lk.get("source_item_id") != item_id and lk.get("target_item_id") != item_id
    ]
    await db.commit()
    return {"ok": True, "deleted_item_id": item_id}


def _match_category_papers(cat: dict[str, Any], papers: list[Paper]) -> list[Paper]:
    stages = set(cat.get("stages") or [])
    sources = set(cat.get("source_types") or [])
    keywords = [str(k).strip().lower() for k in (cat.get("keywords") or []) if str(k).strip()]
    matched: list[Paper] = []
    for p in papers:
        if stages and p.lifecycle_stage not in stages:
            continue
        if sources and p.source_type not in sources:
            continue
        if keywords:
            hay = f"{p.title} {p.primary_discipline} {p.abstract}".lower()
            if not any(kw in hay for kw in keywords):
                continue
        matched.append(p)
    return matched


async def resolve_board_paper_ids(
    db: AsyncSession, user_id: str, board_id: str, *, included_only: bool = True
) -> list[str]:
    """Expand papers & shelf categories pinned to a board into deduplicated user-owned paper IDs."""
    items = await _get_board_items(db, user_id, board_id)
    direct_ids: list[str] = []
    cat_ids: list[str] = []
    for it in items:
        if included_only and not it.included_in_briefing:
            continue
        if it.item_type == "paper":
            direct_ids.append(it.ref_id)
        elif it.item_type == "category":
            cat_ids.append(it.ref_id)

    if cat_ids:
        prof = (
            await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
        ).scalar_one_or_none()
        cats = ((prof.reading_preferences if prof else {}) or {}).get("shelf_taxonomy", {}).get("categories", [])
        all_papers = list(
            (await db.execute(select(Paper).where(Paper.user_id == user_id))).scalars().all()
        )
        cat_map = {str(c.get("id")): c for c in cats}
        for cid in cat_ids:
            cat_cfg = cat_map.get(cid)
            if cat_cfg:
                for p in _match_category_papers(cat_cfg, all_papers):
                    direct_ids.append(p.id)

    return list(dict.fromkeys(direct_ids))


async def compile_board_briefing(
    db: AsyncSession, user_id: str, board_id: str
) -> dict[str, Any]:
    """Deterministically compile a transparent, lossless briefing pack from the board slice."""
    board = await _get_owned_board(db, user_id, board_id)
    items = await _get_board_items(db, user_id, board.id)
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()

    included_items = [it for it in items if it.included_in_briefing]
    excluded_count = len(items) - len(included_items)

    paper_ids = [it.ref_id for it in included_items if it.item_type == "paper"]
    card_ids = [it.ref_id for it in included_items if it.item_type == "insight_card"]
    cat_ids = [it.ref_id for it in included_items if it.item_type == "category"]

    all_user_papers: list[Paper] = []
    if cat_ids:
        all_user_papers = list(
            (await db.execute(select(Paper).where(Paper.user_id == user_id))).scalars().all()
        )
        cats = ((profile.reading_preferences if profile else {}) or {}).get("shelf_taxonomy", {}).get("categories", [])
        cat_map = {str(c.get("id")): c for c in cats}
        for cid in cat_ids:
            if cid in cat_map:
                for mp in _match_category_papers(cat_map[cid], all_user_papers):
                    if mp.id not in paper_ids:
                        paper_ids.append(mp.id)

    papers_by_id: dict[str, Paper] = {}
    skel_by_id: dict[str, PaperSkeleton] = {}
    artifacts_by_paper: dict[str, list[PaperArtifact]] = {}
    sections_by_paper: dict[str, list[dict[str, Any]]] = {}

    if paper_ids:
        p_rows = (
            await db.execute(
                select(Paper).where(Paper.user_id == user_id, Paper.id.in_(paper_ids))
            )
        ).scalars().all()
        papers_by_id = {p.id: p for p in p_rows}

        sk_rows = (
            await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id.in_(paper_ids)))
        ).scalars().all()
        skel_by_id = {s.paper_id: s for s in sk_rows}

        art_rows = (
            await db.execute(
                select(PaperArtifact)
                .where(
                    PaperArtifact.user_id == user_id,
                    PaperArtifact.paper_id.in_(paper_ids),
                    PaperArtifact.layer_type.in_(
                        ["macro_overview", "user_highlight", "qa_note"]
                    ),
                )
                .order_by(PaperArtifact.created_at.asc())
            )
        ).scalars().all()
        for a in art_rows:
            artifacts_by_paper.setdefault(a.paper_id, []).append(a)

        blk_rows = (
            await db.execute(
                select(
                    PaperBlock.id,
                    PaperBlock.paper_id,
                    PaperBlock.section_path,
                    PaperBlock.page_number,
                )
                .where(PaperBlock.paper_id.in_(paper_ids))
                .order_by(PaperBlock.block_index.asc())
            )
        ).all()
        seen_sec: dict[str, set[str]] = {}
        for bid, pid, sec_path, page_num in blk_rows:
            sec_name = (sec_path or "Body").strip()
            s = seen_sec.setdefault(pid, set())
            if sec_name not in s:
                s.add(sec_name)
                sections_by_paper.setdefault(pid, []).append(
                    {"section": sec_name, "first_block_id": bid, "page": page_num}
                )

    cards_by_id: dict[str, InsightCard] = {}
    if card_ids:
        c_rows = (
            await db.execute(
                select(InsightCard).where(
                    InsightCard.user_id == user_id, InsightCard.id.in_(card_ids)
                )
            )
        ).scalars().all()
        cards_by_id = {c.id: c for c in c_rows}

    # Graph edges connecting papers within this board slice
    board_edges: list[dict[str, Any]] = []
    if len(paper_ids) >= 2:
        edge_rows = (
            await db.execute(
                select(GraphEdge).where(
                    GraphEdge.user_id == user_id,
                    GraphEdge.source_node_type == "paper",
                    GraphEdge.target_node_type == "paper",
                    GraphEdge.source_node_id.in_(paper_ids),
                    GraphEdge.target_node_id.in_(paper_ids),
                )
            )
        ).scalars().all()
        for e in edge_rows:
            src_p = papers_by_id.get(e.source_node_id)
            tgt_p = papers_by_id.get(e.target_node_id)
            if src_p and tgt_p:
                board_edges.append(
                    {
                        "source_title": src_p.title,
                        "target_title": tgt_p.title,
                        "relation_type": e.relation_type,
                        "explanation": (e.explanation_md or "")[:240],
                    }
                )

    lens = board.briefing_lens if board.briefing_lens in VALID_LENSES else "academic"
    familiar_domains = list((profile.familiar_domains if profile else []) or [])
    interest_domains = list((profile.interest_domains if profile else []) or [])

    # Build transparent Markdown briefing according to lens
    lines: list[str] = []
    lines.append(f"# 知識簡報包：{board.title}")
    if board.description:
        lines.append(f"> {board.description}")
    lines.append("")

    if lens == "academic":
        lines.append("## 協作準則（嚴謹學術視角）")
        lines.append("- **零擅自改寫**：請嚴格區分原文假設、方法限制與使用者個人筆記，不可補造未記載之數據。")
        lines.append("- **可追溯引用**：每個核心主張請附帶來源標題與 `paper_id` / 章節頁碼；若需原文段落細節，請透過漸進式工具鑽探。")
    elif lens == "editorial":
        lines.append("## 協作準則（報告／寫作邏輯視角）")
        lines.append("- **結構化推進**：請優先對照各材料在「核心主張」「證據支撐」與「反方警示」的角色分工，協助產出有層次的論述。")
        lines.append("- **保留出處脈絡**：每條引用的觀點請註明來自哪張白板卡片或文獻。")
    else:
        lines.append("## 協作準則（白話共學視角）")
        if familiar_domains:
            lines.append(f"- **熟悉類比背景**：使用者熟悉 `{'、'.join(str(x) for x in familiar_domains)}`。")
        if interest_domains:
            lines.append(f"- **近期興趣領域**：`{'、'.join(str(x) for x in interest_domains)}`。")
        lines.append("- **表達方式**：請優先用白話與使用者熟悉的背景進行類比討論，再逐步展開技術細節。")

    if board.handoff_note:
        lines.append("")
        lines.append("## 使用者交辦備註")
        lines.append(board.handoff_note)

    items_breakdown: list[dict[str, Any]] = []
    progressive_guide_map: list[dict[str, Any]] = []

    def _format_paper_block(
        paper: Paper,
        stance: str,
        board_note: str,
    ) -> str:
        skel = skel_by_id.get(paper.id)
        arts = artifacts_by_paper.get(paper.id, [])
        macro = next((a for a in arts if a.layer_type == "macro_overview"), None)
        notes = [a for a in arts if a.layer_type in ("user_highlight", "qa_note")]
        secs = sections_by_paper.get(paper.id, [])

        stance_label = _STANCE_LABELS_ZH.get(stance, stance)
        buf: list[str] = [
            f"### {stance_label}｜《{paper.title}》",
            f"- **paper_id**: `{paper.id}` | **領域**: {paper.primary_discipline} | **年份**: {paper.published_year or 'N/A'}",
        ]
        if board_note:
            buf.append(f"- **白板註記（使用者）**: {board_note}")

        if stance == "notes_only":
            if notes:
                buf.append("- **使用者畫線與問答筆記**:")
                for n in notes[:10]:
                    buf.append(f"  - [{n.layer_type}] {n.content_md[:360]}")
            elif not board_note:
                buf.append("- *（此篇僅標記使用筆記，目前尚無筆記內容）*")
        elif stance == "analogy_only":
            if skel:
                if skel.core_tension:
                    buf.append(f"- **核心問題張力**: {skel.core_tension}")
                if skel.mechanism_pattern:
                    buf.append(f"- **解題機制骨架**: {skel.mechanism_pattern}")
                if skel.abstract_analogy:
                    buf.append(f"- **去領域類比**: {skel.abstract_analogy}")
                if skel.keywords_de_domainized:
                    buf.append(f"- **抽象關鍵詞**: {', '.join(str(k) for k in skel.keywords_de_domainized)}")
            else:
                hook = (macro.content_json or {}).get("one_line_hook") if macro else ""
                buf.append(f"- **摘要提示**: {hook or paper.abstract[:280]}")
        else:
            # must_follow or devils_advocate
            hook = (macro.content_json or {}).get("one_line_hook") if macro else ""
            if hook:
                buf.append(f"- **一句話重點**: {hook}")
            elif paper.abstract:
                buf.append(f"- **原文摘要**: {paper.abstract[:380]}")
            if skel:
                if skel.core_tension:
                    buf.append(f"- **核心問題**: {skel.core_tension}")
                if skel.mechanism_pattern and stance == "must_follow":
                    buf.append(f"- **關鍵機制**: {skel.mechanism_pattern}")
                if skel.constraints_and_tradeoffs:
                    prefix = "⚠️ **限制與反例線索**" if stance == "devils_advocate" else "**限制與代價**"
                    buf.append(f"- {prefix}: {skel.constraints_and_tradeoffs}")
            if notes:
                buf.append("- **使用者畫線與問答筆記**:")
                for n in notes[:8]:
                    blk_ref = f" (block `{n.target_block_id}`)" if n.target_block_id else ""
                    buf.append(f"  - [{n.layer_type}{blk_ref}] {n.content_md[:320]}")
            if secs:
                sec_str = "、".join(f"{s['section']} (p.{s['page']})" for s in secs[:10])
                buf.append(f"- **章節導覽（按需鑽探）**: {sec_str}")

        progressive_guide_map.append(
            {
                "item_type": "paper",
                "paper_id": paper.id,
                "title": paper.title,
                "stance": stance,
                "stance_label": _STANCE_LABELS_EN.get(stance, stance),
                "user_note": board_note,
                "core_tension": skel.core_tension if skel else "",
                "constraints_and_tradeoffs": skel.constraints_and_tradeoffs if skel else "",
                "sections": secs[:12],
                "user_notes_count": len(notes),
            }
        )
        return "\n".join(buf)

    lines.append("")
    lines.append("## 白板材料清單")
    item_by_id = {it.id: it for it in included_items}
    seen_paper_rendered: set[str] = set()

    for it in included_items:
        if it.item_type == "paper":
            paper = papers_by_id.get(it.ref_id)
            if not paper:
                continue
            seen_paper_rendered.add(paper.id)
            block_md = _format_paper_block(paper, it.stance, it.user_note)
            lines.append("")
            lines.append(block_md)
            items_breakdown.append(
                {
                    "item_id": it.id,
                    "title": paper.title,
                    "stance": it.stance,
                    "chars": len(block_md),
                }
            )
        elif it.item_type == "insight_card":
            card = cards_by_id.get(it.ref_id)
            if not card:
                continue
            stance_label = _STANCE_LABELS_ZH.get(it.stance, it.stance)
            c_lines = [
                f"### {stance_label}｜💡 想法卡片：{card.title}",
                f"- **card_id**: `{card.id}`",
            ]
            if it.user_note:
                c_lines.append(f"- **白板註記**: {it.user_note}")
            if card.content_md:
                c_lines.append(card.content_md[:1200])
            block_md = "\n".join(c_lines)
            lines.append("")
            lines.append(block_md)
            items_breakdown.append(
                {
                    "item_id": it.id,
                    "title": card.title,
                    "stance": it.stance,
                    "chars": len(block_md),
                }
            )
            progressive_guide_map.append(
                {
                    "item_type": "insight_card",
                    "card_id": card.id,
                    "title": card.title,
                    "stance": it.stance,
                    "user_note": it.user_note,
                    "content_preview": card.content_md[:400],
                }
            )
        elif it.item_type == "category":
            cats = ((profile.reading_preferences if profile else {}) or {}).get("shelf_taxonomy", {}).get("categories", [])
            cat_cfg = next((c for c in cats if str(c.get("id")) == it.ref_id), None)
            matched = _match_category_papers(cat_cfg, all_user_papers) if cat_cfg else []
            cat_lines = [
                f"### {_STANCE_LABELS_ZH.get(it.stance, it.stance)}｜🗂️ 書架分類切片：{it.ref_title_cache}",
                f"- 包含 {len(matched)} 篇藏書",
            ]
            if it.user_note:
                cat_lines.append(f"- **白板註記**: {it.user_note}")
            for mp in matched[:8]:
                if mp.id not in seen_paper_rendered:
                    seen_paper_rendered.add(mp.id)
                    cat_lines.append("")
                    cat_lines.append(_format_paper_block(mp, it.stance, ""))
            block_md = "\n".join(cat_lines)
            lines.append("")
            lines.append(block_md)
            items_breakdown.append(
                {
                    "item_id": it.id,
                    "title": it.ref_title_cache,
                    "stance": it.stance,
                    "chars": len(block_md),
                }
            )

    # User-drawn links on whiteboard
    valid_links: list[str] = []
    for lk in list(board.links_json or []):
        s_it = item_by_id.get(str(lk.get("source_item_id") or ""))
        t_it = item_by_id.get(str(lk.get("target_item_id") or ""))
        if s_it and t_it:
            rel = str(lk.get("relation") or "supports")
            lbl = f"（{lk['label']}）" if lk.get("label") else ""
            valid_links.append(f"- 《{s_it.ref_title_cache}》 --[{rel}]{lbl}--> 《{t_it.ref_title_cache}》")
    if valid_links or board_edges:
        lines.append("")
        lines.append("## 白板關聯與星圖交聯")
        lines.extend(valid_links)
        for ge in board_edges[:10]:
            lines.append(
                f"- [星圖:{ge['relation_type']}] 《{ge['source_title']}》 ↔ 《{ge['target_title']}》: {ge['explanation']}"
            )

    briefing_md = "\n".join(lines).strip()
    total_chars = len(briefing_md)
    estimated_tokens = max(1, round(total_chars / 2.2))

    return {
        "board_id": board.id,
        "title": board.title,
        "briefing_lens": lens,
        "handoff_note": board.handoff_note,
        "included_count": len(included_items),
        "excluded_count": excluded_count,
        "total_chars": total_chars,
        "estimated_tokens": estimated_tokens,
        "progressive_guide_map": progressive_guide_map,
        "items_breakdown": items_breakdown,
        "briefing_md": briefing_md,
    }


async def list_inbox_items(
    db: AsyncSession,
    user_id: str,
    *,
    board_id: str | None = None,
    status: str | None = None,
) -> list[dict[str, Any]]:
    stmt = select(BoardReturnInboxItem).where(BoardReturnInboxItem.user_id == user_id)
    if board_id:
        stmt = stmt.where(
            or_(
                BoardReturnInboxItem.board_id == board_id,
                BoardReturnInboxItem.board_id.is_(None),
            )
        )
    if status:
        stmt = stmt.where(BoardReturnInboxItem.status == status)
    rows = (
        await db.execute(stmt.order_by(BoardReturnInboxItem.created_at.desc()))
    ).scalars().all()
    return [_serialize_inbox_item(r) for r in rows]


async def create_inbox_item(
    db: AsyncSession,
    user_id: str,
    *,
    title: str,
    content_md: str = "",
    entry_type: str = "insight_draft",
    board_id: str | None = None,
    source_paper_ids: list[str] | None = None,
    suggested_paper_id: str | None = None,
    suggested_stance: str | None = None,
    source_agent: str = "external_agent",
) -> dict[str, Any]:
    if entry_type not in VALID_INBOX_TYPES:
        entry_type = "insight_draft"
    resolved_board_id = board_id
    if resolved_board_id:
        await _get_owned_board(db, user_id, resolved_board_id)
    else:
        active = await get_active_board(db, user_id)
        resolved_board_id = active.id if active else None

    clean_src_ids: list[str] = []
    if source_paper_ids:
        rows = (
            await db.execute(
                select(Paper.id).where(
                    Paper.user_id == user_id,
                    Paper.id.in_([str(x) for x in source_paper_ids if x]),
                )
            )
        ).scalars().all()
        clean_src_ids = list(rows)

    valid_suggested_pid: str | None = None
    if suggested_paper_id:
        p = (
            await db.execute(
                select(Paper.id).where(Paper.id == suggested_paper_id, Paper.user_id == user_id)
            )
        ).scalar_one_or_none()
        valid_suggested_pid = p

    entry = BoardReturnInboxItem(
        board_id=resolved_board_id,
        user_id=user_id,
        entry_type=entry_type,
        title=title.strip()[:255] or "未命名歸還項目",
        content_md=content_md.strip(),
        source_paper_ids=clean_src_ids,
        suggested_paper_id=valid_suggested_pid,
        suggested_stance=suggested_stance if suggested_stance in VALID_STANCES else None,
        source_agent=(source_agent or "external_agent").strip()[:120],
        status="pending",
    )
    db.add(entry)
    await db.commit()
    await db.refresh(entry)
    return _serialize_inbox_item(entry)


async def review_inbox_item(
    db: AsyncSession,
    user_id: str,
    inbox_id: str,
    *,
    action: str,
    target_board_id: str | None = None,
    target_paper_id: str | None = None,
) -> dict[str, Any]:
    entry = (
        await db.execute(
            select(BoardReturnInboxItem).where(
                BoardReturnInboxItem.id == inbox_id,
                BoardReturnInboxItem.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if entry is None:
        raise HTTPException(status_code=404, detail="Inbox item not found")

    result_detail: dict[str, Any] = {"action": action}

    if action == "dismiss":
        entry.status = "dismissed"
        entry.reviewed_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(entry)
        return {"inbox_item": _serialize_inbox_item(entry), **result_detail}

    if action == "approve_to_nebula":
        card = await insight_service.create_insight_card(
            db,
            user_id,
            title=entry.title,
            card_type="reading_insight",
            content_md=entry.content_md,
            content_json={"source": "board_return_inbox", "source_agent": entry.source_agent},
            source_paper_ids=list(entry.source_paper_ids or []),
        )
        entry.status = "approved"
        entry.reviewed_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(entry)
        result_detail["created_insight_card_id"] = card["card"]["id"]
        return {"inbox_item": _serialize_inbox_item(entry), **result_detail}

    if action == "approve_to_board":
        bid = target_board_id or entry.board_id
        if not bid:
            active = await get_active_board(db, user_id)
            if active is None:
                raise HTTPException(status_code=400, detail="No target board specified")
            bid = active.id
        if entry.suggested_paper_id:
            added = await add_board_item(
                db,
                user_id,
                bid,
                item_type="paper",
                ref_id=entry.suggested_paper_id,
                stance=entry.suggested_stance or "must_follow",
                user_note=entry.content_md[:500],
            )
            result_detail["added_board_item"] = added
        else:
            card = await insight_service.create_insight_card(
                db,
                user_id,
                title=entry.title,
                card_type="reading_insight",
                content_md=entry.content_md,
                content_json={"source": "board_return_inbox", "source_agent": entry.source_agent},
                source_paper_ids=list(entry.source_paper_ids or []),
            )
            created_card_id = card["card"]["id"]
            added = await add_board_item(
                db,
                user_id,
                bid,
                item_type="insight_card",
                ref_id=created_card_id,
                stance=entry.suggested_stance or "must_follow",
            )
            result_detail["created_insight_card_id"] = created_card_id
            result_detail["added_board_item"] = added

        entry.status = "approved"
        entry.reviewed_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(entry)
        return {"inbox_item": _serialize_inbox_item(entry), **result_detail}

    if action == "approve_to_paper_note":
        pid = target_paper_id or entry.suggested_paper_id or (
            entry.source_paper_ids[0] if entry.source_paper_ids else None
        )
        if not pid:
            raise HTTPException(status_code=400, detail="No target paper specified for note")
        paper = (
            await db.execute(select(Paper).where(Paper.id == pid, Paper.user_id == user_id))
        ).scalar_one_or_none()
        if paper is None:
            raise HTTPException(status_code=404, detail="Target paper not found")

        art = PaperArtifact(
            paper_id=paper.id,
            user_id=user_id,
            layer_type="qa_note",
            section_key="歸還筆記",
            content_json={"question": entry.title, "source": entry.source_agent},
            content_md=f"**{entry.title}**\n\n{entry.content_md}",
            model_used=entry.source_agent,
        )
        db.add(art)
        entry.status = "approved"
        entry.reviewed_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(entry)
        result_detail["created_artifact_id"] = art.id
        return {"inbox_item": _serialize_inbox_item(entry), **result_detail}

    raise HTTPException(status_code=400, detail=f"Unknown review action: {action}")
