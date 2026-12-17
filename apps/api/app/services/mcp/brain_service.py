import re
from datetime import datetime
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.discovery import PublicCatalogPaper
from app.models.nebula import GraphEdge, InsightCard
from app.models.paper import Paper, PaperArtifact, PaperBlock, PaperSkeleton
from app.models.user import UserProfile
from app.services.isomorphism.embedding_service import (
    cosine_similarity,
    get_configured_model_key,
    to_float_list,
)
from app.services.mcp.token_service import (
    McpNotFoundError,
    get_effective_mcp_prefs,
)
from app.services.mcp.workspace_service import (
    format_active_workspace_context,
    list_workspace_contexts,
)
from app.services.nebula import insight_service


def _lexical_overlap(text_a: str, text_b: str) -> float:
    toks_a = set(re.findall(r"[a-zA-Z0-9\u4e00-\u9fff]{2,}", (text_a or "").lower()))
    toks_b = set(re.findall(r"[a-zA-Z0-9\u4e00-\u9fff]{2,}", (text_b or "").lower()))
    if not toks_a or not toks_b:
        return 0.0
    return len(toks_a & toks_b) / max(1, min(len(toks_a), len(toks_b)))


async def _get_user_profile(db: AsyncSession, user_id: str) -> UserProfile | None:
    return (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()


async def _get_owned_paper(db: AsyncSession, user_id: str, paper_id: str) -> Paper:
    paper = (
        await db.execute(
            select(Paper).where(Paper.id == paper_id, Paper.user_id == user_id)
        )
    ).scalar_one_or_none()
    if not paper:
        raise McpNotFoundError(f"Paper '{paper_id}' not found in your library.")
    return paper


async def get_library_index(db: AsyncSession, user_id: str) -> dict[str, Any]:
    papers = list(
        (
            await db.execute(
                select(Paper)
                .where(Paper.user_id == user_id)
                .order_by(Paper.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    paper_ids = [p.id for p in papers]
    hooks: dict[str, str] = {}
    if paper_ids:
        macro_rows = (
            await db.execute(
                select(PaperArtifact).where(
                    PaperArtifact.user_id == user_id,
                    PaperArtifact.paper_id.in_(paper_ids),
                    PaperArtifact.layer_type == "macro_overview",
                )
            )
        ).scalars().all()
        for art in macro_rows:
            hook = (art.content_json or {}).get("one_line_hook")
            if hook:
                hooks[art.paper_id] = str(hook)

    items = [
        {
            "paper_id": p.id,
            "title": p.title,
            "primary_discipline": p.primary_discipline,
            "lifecycle_stage": p.lifecycle_stage,
            "source_type": p.source_type,
            "published_year": p.published_year,
            "venue": p.venue or "",
            "one_line_hook": hooks.get(p.id) or (p.abstract[:200] if p.abstract else ""),
            "created_at": p.created_at.isoformat() if p.created_at else None,
        }
        for p in papers
    ]
    return {"total": len(items), "papers": items}


async def get_paper_multiscale(db: AsyncSession, user_id: str, paper_id: str) -> dict[str, Any]:
    paper = await _get_owned_paper(db, user_id, paper_id)
    artifacts = list(
        (
            await db.execute(
                select(PaperArtifact)
                .where(
                    PaperArtifact.paper_id == paper.id,
                    PaperArtifact.user_id == user_id,
                )
                .order_by(PaperArtifact.created_at.asc())
            )
        )
        .scalars()
        .all()
    )

    macro_overview: dict[str, Any] | None = None
    micro_sections: list[dict[str, Any]] = []
    memory_anchors: dict[str, Any] | None = None
    notes_and_highlights: list[dict[str, Any]] = []

    for art in artifacts:
        if art.layer_type == "macro_overview":
            macro_overview = {
                "content_json": art.content_json or {},
                "content_md": art.content_md or "",
                "model_used": art.model_used,
            }
        elif art.layer_type == "micro_section":
            micro_sections.append(
                {
                    "section_key": art.section_key or "Body",
                    "content_md": art.content_md or "",
                    "model_used": art.model_used,
                }
            )
        elif art.layer_type == "memory_anchors":
            memory_anchors = {
                "content_json": art.content_json or {},
                "content_md": art.content_md or "",
            }
        elif art.layer_type in ("user_highlight", "qa_note"):
            notes_and_highlights.append(
                {
                    "id": art.id,
                    "layer_type": art.layer_type,
                    "target_block_id": art.target_block_id,
                    "section_key": art.section_key,
                    "content_json": art.content_json or {},
                    "content_md": art.content_md or "",
                    "created_at": art.created_at.isoformat() if art.created_at else None,
                }
            )

    return {
        "paper": {
            "id": paper.id,
            "title": paper.title,
            "authors": paper.authors or [],
            "abstract": paper.abstract or "",
            "primary_discipline": paper.primary_discipline,
            "lifecycle_stage": paper.lifecycle_stage,
            "published_year": paper.published_year,
            "venue": paper.venue or "",
            "source_url": paper.source_url,
        },
        "macro_overview": macro_overview,
        "micro_sections": micro_sections,
        "memory_anchors": memory_anchors,
        "notes_and_highlights": notes_and_highlights,
    }


async def get_paper_skeleton(db: AsyncSession, user_id: str, paper_id: str) -> dict[str, Any]:
    paper = await _get_owned_paper(db, user_id, paper_id)
    skel = (
        await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id == paper.id))
    ).scalar_one_or_none()
    return {
        "paper_id": paper.id,
        "title": paper.title,
        "primary_discipline": paper.primary_discipline,
        "has_skeleton": skel is not None,
        "core_tension": skel.core_tension if skel else "",
        "mechanism_pattern": skel.mechanism_pattern if skel else "",
        "constraints_and_tradeoffs": skel.constraints_and_tradeoffs if skel else "",
        "abstract_analogy": skel.abstract_analogy if skel else "",
        "keywords_de_domainized": list(skel.keywords_de_domainized or []) if skel else [],
    }


async def get_nebula_neighbors(db: AsyncSession, user_id: str, paper_id: str) -> dict[str, Any]:
    paper = await _get_owned_paper(db, user_id, paper_id)
    edges = list(
        (
            await db.execute(
                select(GraphEdge)
                .where(
                    GraphEdge.user_id == user_id,
                    or_(
                        (GraphEdge.source_node_type == "paper") & (GraphEdge.source_node_id == paper.id),
                        (GraphEdge.target_node_type == "paper") & (GraphEdge.target_node_id == paper.id),
                    ),
                )
                .order_by(GraphEdge.weight.desc())
            )
        )
        .scalars()
        .all()
    )

    neighbor_paper_ids: set[str] = set()
    neighbor_card_ids: set[str] = set()
    anchor_block_ids: set[str] = {e.anchor_block_id for e in edges if e.anchor_block_id}

    for e in edges:
        if not (e.source_node_type == "paper" and e.source_node_id == paper.id):
            if e.source_node_type == "paper":
                neighbor_paper_ids.add(e.source_node_id)
            elif e.source_node_type == "insight_card":
                neighbor_card_ids.add(e.source_node_id)
        if not (e.target_node_type == "paper" and e.target_node_id == paper.id):
            if e.target_node_type == "paper":
                neighbor_paper_ids.add(e.target_node_id)
            elif e.target_node_type == "insight_card":
                neighbor_card_ids.add(e.target_node_id)

    papers_by_id: dict[str, Paper] = {}
    if neighbor_paper_ids:
        rows = (
            await db.execute(
                select(Paper).where(Paper.user_id == user_id, Paper.id.in_(neighbor_paper_ids))
            )
        ).scalars().all()
        papers_by_id = {p.id: p for p in rows}

    cards_by_id: dict[str, InsightCard] = {}
    if neighbor_card_ids:
        rows = (
            await db.execute(
                select(InsightCard).where(
                    InsightCard.user_id == user_id, InsightCard.id.in_(neighbor_card_ids)
                )
            )
        ).scalars().all()
        cards_by_id = {c.id: c for c in rows}

    blocks_by_id: dict[str, PaperBlock] = {}
    if anchor_block_ids:
        rows = (
            await db.execute(select(PaperBlock).where(PaperBlock.id.in_(anchor_block_ids)))
        ).scalars().all()
        blocks_by_id = {b.id: b for b in rows}

    neighbors: list[dict[str, Any]] = []
    for e in edges:
        if e.source_node_type == "paper" and e.source_node_id == paper.id:
            other_type, other_id, direction = e.target_node_type, e.target_node_id, "outgoing"
        else:
            other_type, other_id, direction = e.source_node_type, e.source_node_id, "incoming"

        title = other_id
        discipline = ""
        if other_type == "paper" and other_id in papers_by_id:
            title = papers_by_id[other_id].title
            discipline = papers_by_id[other_id].primary_discipline
        elif other_type == "insight_card" and other_id in cards_by_id:
            title = cards_by_id[other_id].title
            discipline = cards_by_id[other_id].card_type

        blk = blocks_by_id.get(e.anchor_block_id) if e.anchor_block_id else None
        neighbors.append(
            {
                "edge_id": e.id,
                "direction": direction,
                "relation_type": e.relation_type,
                "weight": e.weight,
                "is_user_verified": e.is_user_verified,
                "explanation_md": e.explanation_md,
                "neighbor_type": other_type,
                "neighbor_id": other_id,
                "neighbor_title": title,
                "neighbor_discipline": discipline,
                "anchor_block_id": e.anchor_block_id,
                "anchor_section": blk.section_path if blk else None,
                "anchor_page_number": blk.page_number if blk else None,
                "anchor_excerpt": blk.content_md[:400] if blk else None,
            }
        )

    return {
        "paper_id": paper.id,
        "paper_title": paper.title,
        "total_neighbors": len(neighbors),
        "neighbors": neighbors,
    }


async def get_insights_list(db: AsyncSession, user_id: str) -> dict[str, Any]:
    cards = await insight_service.list_insight_cards(db, user_id)
    serialized = []
    for c in cards:
        serialized.append(
            {
                "id": c["id"],
                "title": c["title"],
                "card_type": c["card_type"],
                "content_md": c["content_md"],
                "source_paper_ids": c.get("source_paper_ids", []),
                "created_at": c["created_at"].isoformat() if c.get("created_at") else None,
            }
        )
    return {"total": len(serialized), "insights": serialized}


async def get_taste_profile(db: AsyncSession, user_id: str) -> dict[str, Any]:
    profile = await _get_user_profile(db, user_id)
    contexts = await list_workspace_contexts(db, user_id, active_only=True)
    if not profile:
        return {
            "interest_domains": [],
            "familiar_domains": [],
            "familiar_background_note": "",
            "taste_summary_md": "",
            "dimensions": {},
            "top_mechanisms": [],
            "active_workspaces": [],
        }
    tw = profile.taste_weights or {}
    return {
        "interest_domains": list(profile.interest_domains or []),
        "familiar_domains": list(profile.familiar_domains or []),
        "familiar_background_note": profile.familiar_background_note or "",
        "taste_summary_md": profile.taste_summary_md or "",
        "dimensions": tw.get("dimensions", {}),
        "top_mechanisms": list(tw.get("top_mechanisms") or []),
        "positive_disciplines": tw.get("positive_disciplines", {}),
        "active_workspaces": [
            {
                "id": c.id,
                "project_name": c.project_name,
                "active_topics": list(c.active_topics or []),
                "current_challenges_md": c.current_challenges_md,
            }
            for c in contexts
        ],
    }


async def _embed_query_texts(
    db: AsyncSession,
    user_id: str,
    profile: UserProfile | None,
    query_text: str,
) -> tuple[list[float] | None, str, list[float] | None, str]:
    prefs = get_effective_model_prefs(profile)
    str_model_key = get_configured_model_key(prefs, "embedding_structure")
    dom_model_key = get_configured_model_key(prefs, "embedding_domain")
    q_str_vec: list[float] | None = None
    q_dom_vec: list[float] | None = None

    try:
        r_str = await model_router.embed(
            embed_type="embedding_structure",
            texts=[query_text[:4000]],
            prefs=prefs,
            db=db,
            user_id=user_id,
        )
        q_str_vec = r_str.vectors[0] if r_str.vectors else None
        if r_str.model_key:
            str_model_key = r_str.model_key
    except (ModelConfigError, Exception):
        pass

    try:
        r_dom = await model_router.embed(
            embed_type="embedding_domain",
            texts=[query_text[:4000]],
            prefs=prefs,
            db=db,
            user_id=user_id,
        )
        q_dom_vec = r_dom.vectors[0] if r_dom.vectors else None
        if r_dom.model_key:
            dom_model_key = r_dom.model_key
    except (ModelConfigError, Exception):
        pass

    return q_str_vec, str_model_key, q_dom_vec, dom_model_key


async def _resolve_active_board_scope(
    db: AsyncSession,
    user_id: str,
    scope: str | None,
) -> tuple[str, str | None, str | None, list[str]]:
    """Resolve active-board scoping cleanly without breaking full-library fallback."""
    from app.services.boards.board_service import get_active_board, resolve_board_paper_ids

    eff = scope if scope in ("auto", "active_board", "full_library") else "auto"
    if eff == "full_library":
        return "full_library", None, None, []

    active = await get_active_board(db, user_id)
    if active is None:
        return "full_library", None, None, []

    board_pids = await resolve_board_paper_ids(db, user_id, active.id, included_only=True)
    if eff == "active_board":
        return "active_board", active.id, active.title, board_pids
    if board_pids:
        return "active_board", active.id, active.title, board_pids
    return "full_library", active.id, active.title, []


async def get_active_board_guide(db: AsyncSession, user_id: str) -> dict[str, Any]:
    from app.services.boards.board_service import compile_board_briefing, get_active_board

    active = await get_active_board(db, user_id)
    if active is None:
        return {
            "has_active_board": False,
            "message": "No active knowledge board set. Currently operating in full_library mode.",
        }
    briefing = await compile_board_briefing(db, user_id, active.id)
    return {
        "has_active_board": True,
        "board_id": briefing["board_id"],
        "title": briefing["title"],
        "briefing_lens": briefing["briefing_lens"],
        "handoff_note": briefing["handoff_note"],
        "included_count": briefing["included_count"],
        "total_chars": briefing["total_chars"],
        "estimated_tokens": briefing["estimated_tokens"],
        "progressive_guide_map": briefing["progressive_guide_map"],
        "briefing_md": briefing["briefing_md"],
    }


async def get_boards_list_for_mcp(db: AsyncSession, user_id: str) -> dict[str, Any]:
    from app.services.boards.board_service import list_boards

    boards = await list_boards(db, user_id)
    return {"total": len(boards), "boards": boards}


async def search_papers_by_problem_structure(
    db: AsyncSession,
    user_id: str,
    *,
    problem_description: str,
    cross_domain_only: bool = False,
    lifecycle_filter: list[str] | None = None,
    top_k: int = 5,
    include_catalog: bool | None = None,
    scope: str | None = None,
) -> dict[str, Any]:
    profile = await _get_user_profile(db, user_id)
    mcp_prefs = get_effective_mcp_prefs(profile)

    if not mcp_prefs["allow_catalog_search"]:
        effective_catalog = False
    elif include_catalog is None:
        effective_catalog = bool(mcp_prefs["include_catalog_default"])
    else:
        effective_catalog = bool(include_catalog)

    scope_used, active_board_id, active_board_title, board_pids = (
        await _resolve_active_board_scope(db, user_id, scope)
    )

    k = max(1, min(20, int(top_k or 5)))
    q_str_vec, str_model_key, q_dom_vec, dom_model_key = await _embed_query_texts(
        db, user_id, profile, problem_description
    )

    stmt = select(Paper).where(Paper.user_id == user_id)
    if scope_used == "active_board":
        if not board_pids:
            user_papers = []
        else:
            stmt = stmt.where(Paper.id.in_(board_pids))
            if lifecycle_filter:
                clean_stages = [str(s).strip() for s in lifecycle_filter if str(s).strip()]
                if clean_stages:
                    stmt = stmt.where(Paper.lifecycle_stage.in_(clean_stages))
            user_papers = list((await db.execute(stmt)).scalars().all())
    else:
        if lifecycle_filter:
            clean_stages = [str(s).strip() for s in lifecycle_filter if str(s).strip()]
            if clean_stages:
                stmt = stmt.where(Paper.lifecycle_stage.in_(clean_stages))
        user_papers = list((await db.execute(stmt)).scalars().all())

    paper_ids = [p.id for p in user_papers]
    skeletons_by_id: dict[str, PaperSkeleton] = {}
    hooks_by_id: dict[str, str] = {}
    if paper_ids:
        skel_rows = (
            await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id.in_(paper_ids)))
        ).scalars().all()
        skeletons_by_id = {s.paper_id: s for s in skel_rows}

        macro_rows = (
            await db.execute(
                select(PaperArtifact).where(
                    PaperArtifact.user_id == user_id,
                    PaperArtifact.paper_id.in_(paper_ids),
                    PaperArtifact.layer_type == "macro_overview",
                )
            )
        ).scalars().all()
        for art in macro_rows:
            hook = (art.content_json or {}).get("one_line_hook")
            if hook:
                hooks_by_id[art.paper_id] = str(hook)

    familiar_lows = [d.strip().lower() for d in (profile.familiar_domains or [])] if profile else []

    def _score_item(
        *,
        str_vec: list[float] | None,
        str_model: str | None,
        dom_vec: list[float] | None,
        dom_model: str | None,
        str_text: str,
        dom_text: str,
        discipline: str,
    ) -> tuple[float, float, float]:
        if (
            q_str_vec
            and str_vec
            and str_model == str_model_key
            and len(q_str_vec) == len(str_vec)
        ):
            s_sim = cosine_similarity(q_str_vec, str_vec)
        else:
            s_sim = _lexical_overlap(problem_description, str_text)

        if (
            q_dom_vec
            and dom_vec
            and dom_model == dom_model_key
            and len(q_dom_vec) == len(dom_vec)
        ):
            d_sim = cosine_similarity(q_dom_vec, dom_vec)
        else:
            d_sim = _lexical_overlap(problem_description, dom_text)

        if cross_domain_only:
            disc_low = (discipline or "").lower()
            is_familiar = any(f and (f in disc_low or disc_low in f) for f in familiar_lows)
            penalty = 0.25 if is_familiar else 0.0
            final = (1.0 * s_sim) - (0.35 * d_sim) - penalty + (0.2 if not is_familiar else 0.0)
        else:
            final = (0.72 * s_sim) + (0.28 * d_sim)
        return round(s_sim, 4), round(d_sim, 4), round(final, 4)

    candidates: list[dict[str, Any]] = []
    for p in user_papers:
        skel = skeletons_by_id.get(p.id)
        str_txt = (
            f"{skel.core_tension} {skel.mechanism_pattern} {skel.abstract_analogy} "
            f"{' '.join(skel.keywords_de_domainized or [])}"
            if skel
            else f"{p.title} {p.abstract}"
        )
        dom_txt = f"{p.primary_discipline} {p.title} {p.abstract}"
        s_sim, d_sim, score = _score_item(
            str_vec=to_float_list(p.structure_embedding),
            str_model=p.structure_embedding_model,
            dom_vec=to_float_list(p.domain_embedding),
            dom_model=p.domain_embedding_model,
            str_text=str_txt,
            dom_text=dom_txt,
            discipline=p.primary_discipline,
        )
        candidates.append(
            {
                "paper_id": p.id,
                "source": "personal_library",
                "title": p.title,
                "primary_discipline": p.primary_discipline,
                "lifecycle_stage": p.lifecycle_stage,
                "structure_score": s_sim,
                "domain_score": d_sim,
                "score": score,
                "core_tension": skel.core_tension if skel else "",
                "mechanism_pattern": skel.mechanism_pattern if skel else "",
                "constraints_and_tradeoffs": skel.constraints_and_tradeoffs if skel else "",
                "abstract_analogy": skel.abstract_analogy if skel else "",
                "one_line_hook": hooks_by_id.get(p.id) or (p.abstract[:220] if p.abstract else ""),
            }
        )

    if effective_catalog:
        cat_rows = (
            await db.execute(
                select(PublicCatalogPaper)
                .order_by(PublicCatalogPaper.fetched_at.desc())
                .limit(120)
            )
        ).scalars().all()
        for cp in cat_rows:
            str_txt = (
                f"{cp.core_tension} {cp.mechanism_pattern} {cp.abstract_analogy} "
                f"{' '.join(cp.keywords_de_domainized or [])}"
            )
            dom_txt = f"{cp.primary_discipline} {cp.title} {cp.abstract}"
            s_sim, d_sim, score = _score_item(
                str_vec=to_float_list(cp.structure_embedding),
                str_model=cp.structure_embedding_model,
                dom_vec=to_float_list(cp.domain_embedding),
                dom_model=cp.domain_embedding_model,
                str_text=str_txt,
                dom_text=dom_txt,
                discipline=cp.primary_discipline,
            )
            candidates.append(
                {
                    "paper_id": cp.id,
                    "source": "public_catalog",
                    "title": cp.title,
                    "primary_discipline": cp.primary_discipline,
                    "lifecycle_stage": "catalog_preview",
                    "structure_score": s_sim,
                    "domain_score": d_sim,
                    "score": score,
                    "core_tension": cp.core_tension or "",
                    "mechanism_pattern": cp.mechanism_pattern or "",
                    "constraints_and_tradeoffs": cp.constraints_and_tradeoffs or "",
                    "abstract_analogy": cp.abstract_analogy or "",
                    "one_line_hook": cp.core_tension or (cp.abstract[:220] if cp.abstract else ""),
                }
            )

    candidates.sort(key=lambda item: (-item["score"], -item["structure_score"]))
    results = candidates[:k]
    return {
        "query": problem_description,
        "scope_used": scope_used,
        "active_board_id": active_board_id,
        "active_board_title": active_board_title,
        "include_catalog_used": effective_catalog,
        "allow_catalog_search": bool(mcp_prefs["allow_catalog_search"]),
        "cross_domain_only": cross_domain_only,
        "total_matched": len(results),
        "results": results,
    }


async def get_paper_details_and_notes(
    db: AsyncSession,
    user_id: str,
    *,
    paper_id: str,
    include_blocks: bool = True,
    section_filter: str | None = None,
) -> dict[str, Any]:
    profile = await _get_user_profile(db, user_id)
    mcp_prefs = get_effective_mcp_prefs(profile)
    max_chars = int(mcp_prefs.get("max_context_chars", 24000))

    multiscale = await get_paper_multiscale(db, user_id, paper_id)
    skeleton = await get_paper_skeleton(db, user_id, paper_id)
    neighbors = await get_nebula_neighbors(db, user_id, paper_id)

    blocks_out: list[dict[str, Any]] = []
    if include_blocks:
        stmt = (
            select(PaperBlock)
            .where(PaperBlock.paper_id == paper_id)
            .order_by(PaperBlock.block_index.asc())
        )
        rows = list((await db.execute(stmt)).scalars().all())
        sec_low = (section_filter or "").strip().lower()
        used_chars = 0
        for blk in rows:
            if sec_low and sec_low not in (blk.section_path or "").lower():
                continue
            txt = blk.content_md or ""
            if used_chars + len(txt) > max_chars:
                remaining = max(0, max_chars - used_chars)
                if remaining > 80:
                    blocks_out.append(
                        {
                            "block_id": blk.id,
                            "block_index": blk.block_index,
                            "block_type": blk.block_type,
                            "section_path": blk.section_path,
                            "page_number": blk.page_number,
                            "content_md": txt[:remaining] + "...[truncated]",
                        }
                    )
                break
            used_chars += len(txt)
            blocks_out.append(
                {
                    "block_id": blk.id,
                    "block_index": blk.block_index,
                    "block_type": blk.block_type,
                    "section_path": blk.section_path,
                    "page_number": blk.page_number,
                    "content_md": txt,
                }
            )

    return {
        **multiscale,
        "skeleton": skeleton,
        "graph_neighbors": neighbors["neighbors"],
        "blocks": blocks_out,
    }


async def consult_academic_brain(
    db: AsyncSession,
    user_id: str,
    *,
    project_context: str,
    question: str,
    referenced_paper_ids: list[str] | None = None,
    mode: str | None = None,
    scope: str | None = None,
) -> dict[str, Any]:
    profile = await _get_user_profile(db, user_id)
    mcp_prefs = get_effective_mcp_prefs(profile)
    effective_mode = mode if mode in ("retrieval_only", "deep_consult") else mcp_prefs["default_consult_mode"]
    max_chars = int(mcp_prefs.get("max_context_chars", 24000))

    scope_used, active_board_id, active_board_title, board_pids = (
        await _resolve_active_board_scope(db, user_id, scope)
    )

    target_paper_ids: list[str] = []
    if referenced_paper_ids:
        clean_ids = list(dict.fromkeys(str(pid).strip() for pid in referenced_paper_ids if str(pid).strip()))
        owned_rows = (
            await db.execute(
                select(Paper.id).where(Paper.user_id == user_id, Paper.id.in_(clean_ids))
            )
        ).scalars().all()
        target_paper_ids = list(owned_rows)
    else:
        search_res = await search_papers_by_problem_structure(
            db,
            user_id,
            problem_description=f"{project_context}\n{question}",
            cross_domain_only=False,
            top_k=5,
            include_catalog=False,
            scope=scope,
        )
        target_paper_ids = [r["paper_id"] for r in search_res["results"] if r.get("source") == "personal_library"]
        if not target_paper_ids and scope_used == "active_board" and board_pids:
            target_paper_ids = board_pids[:5]

    evidence_packs: list[dict[str, Any]] = []
    char_budget = max_chars
    per_paper_budget = max(1200, char_budget // max(1, len(target_paper_ids)))

    for pid in target_paper_ids:
        details = await get_paper_details_and_notes(
            db,
            user_id,
            paper_id=pid,
            include_blocks=True,
        )
        paper_info = details["paper"]
        skel = details["skeleton"]
        macro = details["macro_overview"] or {}
        notes = details["notes_and_highlights"][:8]
        neighbors = details["graph_neighbors"][:6]

        excerpt_chunks: list[str] = []
        used = 0
        for blk in details["blocks"]:
            txt = blk["content_md"]
            if used + len(txt) > per_paper_budget // 2:
                break
            excerpt_chunks.append(f"[{blk['section_path']} p.{blk['page_number']}] {txt}")
            used += len(txt)

        evidence_packs.append(
            {
                "paper_id": pid,
                "title": paper_info["title"],
                "primary_discipline": paper_info["primary_discipline"],
                "lifecycle_stage": paper_info["lifecycle_stage"],
                "one_line_hook": (macro.get("content_json") or {}).get("one_line_hook", ""),
                "core_tension": skel.get("core_tension", ""),
                "mechanism_pattern": skel.get("mechanism_pattern", ""),
                "constraints_and_tradeoffs": skel.get("constraints_and_tradeoffs", ""),
                "personal_notes": [
                    {
                        "type": n["layer_type"],
                        "content": n["content_md"][:400],
                    }
                    for n in notes
                ],
                "graph_connections": [
                    {
                        "relation": nb["relation_type"],
                        "neighbor_title": nb["neighbor_title"],
                        "explanation": nb["explanation_md"][:300],
                    }
                    for nb in neighbors
                ],
                "key_excerpts": excerpt_chunks,
            }
        )

    if effective_mode == "retrieval_only":
        return {
            "mode": "retrieval_only",
            "scope_used": scope_used,
            "active_board_id": active_board_id,
            "active_board_title": active_board_title,
            "tokens_used": 0,
            "model_used": None,
            "referenced_paper_ids": target_paper_ids,
            "project_context": project_context,
            "question": question,
            "evidence_packs": evidence_packs,
            "guidance": (
                "Zero extra LLM tokens spent. Synthesize your recommendation strictly grounded in the "
                "returned evidence_packs, citing exact paper titles/IDs and personal notes, and consider "
                "calling save_insight_card once you finalize a design decision."
            ),
        }

    # deep_consult mode via ModelRouter (TaskType: academic_brain_mcp)
    lang = resolve_user_lang(profile)
    use_en = is_english(lang)
    prefs = get_effective_model_prefs(profile)
    ws_contexts = await list_workspace_contexts(db, user_id, active_only=True)
    ws_str = format_active_workspace_context(ws_contexts, lang=lang)

    evidence_lines: list[str] = []
    for pack in evidence_packs:
        notes_str = "\n  ".join(f"- ({n['type']}) {n['content']}" for n in pack["personal_notes"]) or "無"
        edges_str = "\n  ".join(
            f"- [{g['relation']}] 《{g['neighbor_title']}》: {g['explanation']}"
            for g in pack["graph_connections"]
        ) or "無"
        excerpts_str = "\n  ".join(pack["key_excerpts"][:5]) or pack["one_line_hook"]
        evidence_lines.append(
            f"### Paper ID={pack['paper_id']} 《{pack['title']}》 ({pack['primary_discipline']})\n"
            f"- Core Tension: {pack['core_tension']}\n"
            f"- Mechanism: {pack['mechanism_pattern']}\n"
            f"- Tradeoffs: {pack['constraints_and_tradeoffs']}\n"
            f"- User Notes:\n  {notes_str}\n"
            f"- Graph Anchors:\n  {edges_str}\n"
            f"- Key Excerpts:\n  {excerpts_str}"
        )
    evidence_digest = ("\n\n".join(evidence_lines))[:max_chars]
    if not evidence_digest:
        evidence_digest = "(No matching papers found in the user's personal library yet.)"

    if use_en:
        system_prompt = (
            "You are the user's built-in Academic Brain collaborating with an external coding/research agent via MCP.\n"
            "Ground every recommendation strictly in the user's retrieved papers, skeletons, and personal notes.\n"
            "Output structured Markdown with:\n"
            "1. **Theory-to-Practice Mapping** (explicitly cite paper titles/IDs and note snippets)\n"
            "2. **Option Comparison Table** (Trade-offs, Complexity, Applicability)\n"
            "3. **Risk Warnings & Boundary Conditions**\n"
            "4. **Actionable Next Steps**"
        )
        prompt = (
            f"{ws_str}\n\n" if ws_str else ""
        ) + (
            f"[External Project Context]\n{project_context[:4000]}\n\n"
            f"[Question]\n{question[:2000]}\n\n"
            f"[Retrieved Library Evidence]\n{evidence_digest}"
        )
    else:
        system_prompt = (
            "你是使用者個人書庫內建的『文獻大腦（Academic Brain）』，正透過 MCP 協助外部程式開發／研究代理。\n"
            "請嚴格根據以下檢索到的個人已讀論文、問題骨架、畫線筆記與星圖交聯提出建議，"
            "**每個核心論點都必須明確標註來自哪一篇論文（標題與 ID）或哪段筆記**，禁止憑空捏造出處。\n"
            "請以結構化繁體中文 Markdown 回覆：\n"
            "1. **理論對照實務建議**（清楚標註文獻與筆記出處）\n"
            "2. **架構／方案對比表**（比較各方案原理、優缺點、實作代價）\n"
            "3. **邊界條件與風險警示**（指出論文前提假設與實際落地的落差）\n"
            "4. **具體實作與下一步建議**"
        )
        prompt = (
            f"{ws_str}\n\n" if ws_str else ""
        ) + (
            f"【外部專案背景】\n{project_context[:4000]}\n\n"
            f"【請教問題】\n{question[:2000]}\n\n"
            f"【個人書庫檢索依據】\n{evidence_digest}"
        )

    res = await model_router.complete(
        task_type="academic_brain_mcp",
        prompt=prompt,
        system_prompt=system_prompt,
        prefs=prefs,
        db=db,
        user_id=user_id,
    )
    tokens_used = int(res.input_tokens or 0) + int(res.output_tokens or 0)
    return {
        "mode": "deep_consult",
        "scope_used": scope_used,
        "active_board_id": active_board_id,
        "active_board_title": active_board_title,
        "tokens_used": tokens_used,
        "model_used": f"{res.provider}/{res.model}",
        "referenced_paper_ids": target_paper_ids,
        "advice_md": res.text,
        "evidence_summary": [
            {"paper_id": p["paper_id"], "title": p["title"], "core_tension": p["core_tension"]}
            for p in evidence_packs
        ],
    }


def _json_safe(obj: Any) -> Any:
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, dict):
        return {k: _json_safe(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_json_safe(v) for v in obj]
    return obj


async def save_insight_card_via_mcp(
    db: AsyncSession,
    user_id: str,
    *,
    title: str,
    content_md: str,
    source_paper_ids: list[str] | None = None,
    external_project_name: str | None = None,
) -> dict[str, Any]:
    content_json: dict[str, Any] = {
        "source": "mcp_external_agent",
    }
    if external_project_name and external_project_name.strip():
        content_json["external_project_name"] = external_project_name.strip()[:200]

    created = await insight_service.create_insight_card(
        db,
        user_id,
        title=title,
        card_type="reading_insight",
        content_md=content_md,
        content_json=content_json,
        source_paper_ids=source_paper_ids or [],
    )
    return _json_safe(created)


async def request_librarian_supplement_via_mcp(
    db: AsyncSession,
    user_id: str,
    *,
    gap_description: str,
    top_k: int = 3,
    save_to_inbox: bool = True,
    can_write: bool = False,
) -> dict[str, Any]:
    """External agent asks the standby AI Librarian to search the full personal library beyond the active board."""
    from app.services.boards.board_service import (
        create_inbox_item,
        get_active_board,
        resolve_board_paper_ids,
    )

    active = await get_active_board(db, user_id)
    exclude_ids: set[str] = set()
    if active:
        exclude_ids = set(
            await resolve_board_paper_ids(db, user_id, active.id, included_only=False)
        )

    k = max(1, min(8, int(top_k or 3)))
    search_res = await search_papers_by_problem_structure(
        db,
        user_id,
        problem_description=gap_description,
        cross_domain_only=False,
        top_k=k + len(exclude_ids) + 3,
        include_catalog=False,
        scope="full_library",
    )

    candidates = []
    for r in search_res.get("results", []):
        pid = r.get("paper_id")
        if not pid or pid in exclude_ids:
            continue
        candidates.append(r)
        if len(candidates) >= k:
            break

    staged_inbox_ids: list[str] = []
    if save_to_inbox and can_write and candidates:
        for c in candidates:
            entry = await create_inbox_item(
                db,
                user_id,
                title=f"補書建議：《{c['title']}》",
                content_md=(
                    f"外部助手在針對問題「{gap_description[:200]}」討論時，請求管理員從書庫找出的延伸文獻。\n\n"
                    f"- **領域**：{c.get('primary_discipline', '')}\n"
                    f"- **核心問題**：{c.get('core_tension') or c.get('one_line_hook', '')}"
                ),
                entry_type="supplement_suggestion",
                board_id=active.id if active else None,
                source_paper_ids=[c["paper_id"]],
                suggested_paper_id=c["paper_id"],
                suggested_stance="analogy_only",
                source_agent="librarian_mcp",
            )
            staged_inbox_ids.append(entry["id"])

    return {
        "active_board_id": active.id if active else None,
        "active_board_title": active.title if active else None,
        "gap_description": gap_description,
        "candidates": candidates,
        "staged_to_inbox_ids": staged_inbox_ids,
        "guidance": (
            "These candidates come from the user's wider library outside the current board. "
            "Inform the user clearly which candidate papers were found and ask whether to pin them onto the board."
        ),
    }


async def submit_to_return_inbox_via_mcp(
    db: AsyncSession,
    user_id: str,
    *,
    title: str,
    content_md: str,
    entry_type: str = "insight_draft",
    source_paper_ids: list[str] | None = None,
    board_id: str | None = None,
    source_agent: str = "external_agent",
) -> dict[str, Any]:
    from app.services.boards.board_service import create_inbox_item

    return await create_inbox_item(
        db,
        user_id,
        title=title,
        content_md=content_md,
        entry_type=entry_type,
        board_id=board_id,
        source_paper_ids=source_paper_ids,
        source_agent=source_agent,
    )
