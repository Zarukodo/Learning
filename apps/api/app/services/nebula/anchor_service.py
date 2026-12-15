import json
import logging
import re
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.nebula import GraphEdge
from app.models.paper import Paper, PaperArtifact, PaperBlock, PaperSkeleton
from app.models.user import UserProfile
from app.prompts.phase3_prompts import (
    build_graph_anchor_verify_prompt,
    get_graph_anchor_verify_system_prompt,
)
from app.services.isomorphism.embedding_service import cosine_similarity

logger = logging.getLogger(__name__)

CORE_SECTION_KEYWORDS = (
    "intro",
    "overview",
    "background",
    "motiv",
    "method",
    "approach",
    "design",
    "model",
    "system",
    "architect",
    "algorithm",
    "discuss",
    "result",
    "eval",
    "conclu",
    "緒論",
    "引言",
    "背景",
    "方法",
    "架構",
    "設計",
    "討論",
    "結論",
)
SKIP_SECTION_KEYWORDS = ("reference", "bibliograph", "acknowledg", "appendix", "參考文獻", "致謝")


class VerifiedAnchorItem(BaseModel):
    pair_index: int
    is_relevant: bool
    relation_type: Literal["inherits", "improves", "contradicts", "isomorphic_to"]
    weight: float
    explanation_md: str


class GraphAnchorVerifyBatchSchema(BaseModel):
    items: list[VerifiedAnchorItem]


def _lexical_overlap(a: str, b: str) -> float:
    ta = set(re.findall(r"[a-zA-Z0-9\u4e00-\u9fff]{2,}", (a or "").lower()))
    tb = set(re.findall(r"[a-zA-Z0-9\u4e00-\u9fff]{2,}", (b or "").lower()))
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / max(1, min(len(ta), len(tb)))


def _select_candidate_blocks(blocks: list[PaperBlock], max_blocks: int = 16) -> list[PaperBlock]:
    strict: list[PaperBlock] = []
    body_long: list[PaperBlock] = []
    fallback: list[PaperBlock] = []

    for blk in blocks:
        txt = (blk.content_md or "").strip()
        sec = (blk.section_path or "").lower()
        if any(sk in sec for sk in SKIP_SECTION_KEYWORDS):
            continue
        if blk.block_type not in ("paragraph", "equation"):
            continue
        if len(txt) > 60:
            body_long.append(blk)
            if any(k in sec for k in CORE_SECTION_KEYWORDS):
                strict.append(blk)
        elif len(txt) >= 24:
            fallback.append(blk)

    pool = strict if strict else (body_long if body_long else fallback)
    if len(pool) <= max_blocks:
        return pool
    # Evenly sample across the paper so Intro, Method, and Discussion are represented
    step = len(pool) / max_blocks
    return [pool[int(i * step)] for i in range(max_blocks)]


def _relation_display(rel: str, use_en: bool) -> str:
    if use_en:
        return {
            "inherits": "Inherits",
            "improves": "Improves",
            "contradicts": "Contrasts",
            "isomorphic_to": "Isomorphic Idea",
        }.get(rel, rel)
    return {
        "inherits": "繼承",
        "improves": "改良",
        "contradicts": "對立",
        "isomorphic_to": "思路相通",
    }.get(rel, rel)


class GraphAnchorService:
    """Paragraph-level historical anchor matcher replacing Phase 1 basic summary anchors."""

    @staticmethod
    async def deep_scan_paper(
        db: AsyncSession,
        paper: Paper,
        profile: UserProfile | None = None,
        *,
        force: bool = False,
        raise_on_missing_key: bool = True,
    ) -> dict[str, Any]:
        lang = resolve_user_lang(profile)
        use_en = is_english(lang)

        if not force:
            existing_edges = list(
                (
                    await db.execute(
                        select(GraphEdge)
                        .where(
                            GraphEdge.user_id == paper.user_id,
                            GraphEdge.source_node_type == "paper",
                            GraphEdge.source_node_id == paper.id,
                            GraphEdge.relation_type.in_(
                                ("inherits", "improves", "contradicts", "isomorphic_to")
                            ),
                            GraphEdge.anchor_block_id.is_not(None),
                        )
                        .order_by(GraphEdge.weight.desc())
                    )
                )
                .scalars()
                .all()
            )
            if existing_edges:
                anchors = await get_paper_graph_anchors(db, paper.user_id, paper.id)
                return {
                    "paper_id": paper.id,
                    "scanned_blocks": len(anchors),
                    "anchors": anchors,
                    "note": "",
                }

        # Fetch historical read library (prioritize star / transformed; fall back only if explicitly empty notice)
        hist_papers = list(
            (
                await db.execute(
                    select(Paper)
                    .where(
                        Paper.user_id == paper.user_id,
                        Paper.id != paper.id,
                        Paper.parse_status == "ready",
                        Paper.lifecycle_stage.in_(("star", "transformed")),
                    )
                    .order_by(Paper.updated_at.desc())
                    .limit(20)
                )
            )
            .scalars()
            .all()
        )
        if not hist_papers:
            note = (
                "No historical papers are marked as Studying (star) or Learned (transformed) yet (newly imported papers default to Stardust). Mark any read paper as Studying or Learned and click Deep Paragraph Scan to match paragraphs—your highlights and Q&A notes make the links even sharper."
                if use_en
                else "目前書庫中尚無「正在研讀」或「已學會」的歷史文獻（新匯入文章預設為「待探索」）。將讀過的任何一篇切換成「正在研讀」或「已學會」後，再點「段落級深度掃描」即可找出跨篇段落關聯；若曾在舊文獻畫線或提問，比對會更精準。"
            )
            return {
                "paper_id": paper.id,
                "scanned_blocks": 0,
                "anchors": [],
                "note": note,
            }

        blocks = list(
            (
                await db.execute(
                    select(PaperBlock)
                    .where(PaperBlock.paper_id == paper.id)
                    .order_by(PaperBlock.block_index)
                )
            )
            .scalars()
            .all()
        )
        cand_blocks = _select_candidate_blocks(blocks, max_blocks=16)
        if not cand_blocks:
            note = (
                "No body paragraphs of sufficient length were detected in this document."
                if use_en
                else "本文件尚未解析出足夠長度的正文核心段落，無法進行段落級錨點比對。"
            )
            return {"paper_id": paper.id, "scanned_blocks": 0, "anchors": [], "note": note}

        hist_ids = [h.id for h in hist_papers]
        skels = {
            s.paper_id: s
            for s in (
                await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id.in_(hist_ids)))
            )
            .scalars()
            .all()
        }
        notes_rows = (
            await db.execute(
                select(PaperArtifact).where(
                    PaperArtifact.paper_id.in_(hist_ids),
                    PaperArtifact.user_id == paper.user_id,
                    PaperArtifact.layer_type.in_(("user_highlight", "qa_note")),
                )
            )
        ).scalars().all()
        notes_by_paper: dict[str, list[str]] = {}
        for nr in notes_rows:
            snippet = (nr.content_json or {}).get("quote") or nr.content_md or ""
            if snippet.strip():
                notes_by_paper.setdefault(nr.paper_id, []).append(snippet.strip()[:260])

        hist_digests: dict[str, str] = {}
        for h in hist_papers:
            sk = skels.get(h.id)
            hl_txt = " | ".join(notes_by_paper.get(h.id, [])[:3])
            skel_txt = (
                f"Core Tension: {sk.core_tension}. Mechanism: {sk.mechanism_pattern}."
                if sk and sk.core_tension
                else ""
            )
            hist_digests[h.id] = (
                f"{h.title}\n{h.abstract[:700]}\n{skel_txt}\nHighlights: {hl_txt}"
            ).strip()[:2000]

        prefs = get_effective_model_prefs(profile)
        block_texts = [b.content_md[:1200] for b in cand_blocks]
        hist_texts = [hist_digests[h.id] for h in hist_papers]

        block_vecs: list[list[float]] | None = None
        hist_vecs: list[list[float]] | None = None
        try:
            emb_res = await model_router.embed(
                embed_type="embedding_domain",
                texts=block_texts + hist_texts,
                prefs=prefs,
                db=db,
                user_id=paper.user_id,
            )
            if len(emb_res.vectors) == len(block_texts) + len(hist_texts):
                block_vecs = emb_res.vectors[: len(block_texts)]
                hist_vecs = emb_res.vectors[len(block_texts) :]
        except ModelConfigError:
            pass
        except Exception as exc:
            logger.info("Paragraph anchor embedding fallback to lexical: %s", exc)

        # Score all (candidate_block, historical_paper) pairs
        scored_pairs: list[dict[str, Any]] = []
        for b_idx, blk in enumerate(cand_blocks):
            for h_idx, hp in enumerate(hist_papers):
                if block_vecs is not None and hist_vecs is not None:
                    sim = cosine_similarity(block_vecs[b_idx], hist_vecs[h_idx])
                else:
                    sim = _lexical_overlap(blk.content_md, hist_digests[hp.id])
                scored_pairs.append(
                    {
                        "block": blk,
                        "hist_paper": hp,
                        "hist_digest": hist_digests[hp.id],
                        "sim": float(sim),
                    }
                )

        scored_pairs.sort(key=lambda x: -x["sim"])

        # Pick Top-5 diverse pairs (limit 2 per historical paper if >=3 historical papers exist)
        top_pairs: list[dict[str, Any]] = []
        seen_pairs: set[tuple[str, str]] = set()
        per_hist_count: dict[str, int] = {}
        max_per_hist = 2 if len(hist_papers) >= 3 else 5

        for item in scored_pairs:
            if len(top_pairs) >= 5:
                break
            bid = item["block"].id
            hid = item["hist_paper"].id
            if (bid, hid) in seen_pairs:
                continue
            if per_hist_count.get(hid, 0) >= max_per_hist:
                continue
            seen_pairs.add((bid, hid))
            per_hist_count[hid] = per_hist_count.get(hid, 0) + 1
            top_pairs.append(item)

        if not top_pairs:
            return {
                "paper_id": paper.id,
                "scanned_blocks": len(cand_blocks),
                "anchors": [],
                "note": "",
            }

        pairs_digest_lines = []
        for idx, p_item in enumerate(top_pairs):
            blk = p_item["block"]
            hp = p_item["hist_paper"]
            pairs_digest_lines.append(
                f"[pair_index={idx} | cos_sim={p_item['sim']:.3f}]\n"
                f"New Paragraph (section={blk.section_path}, page={blk.page_number}):\n"
                f"{blk.content_md[:600]}\n"
                f"Historical Paper [{hp.lifecycle_stage}] 《{hp.title}》({hp.primary_discipline}):\n"
                f"{p_item['hist_digest'][:700]}\n"
            )

        verified_items: list[dict[str, Any]] = []
        model_used = "system/cosine"
        try:
            res = await model_router.complete(
                task_type="macro_overview",
                prompt=build_graph_anchor_verify_prompt(
                    paper_title=paper.title,
                    paper_discipline=paper.primary_discipline,
                    pairs_digest="\n---\n".join(pairs_digest_lines),
                    lang=lang,
                ),
                system_prompt=get_graph_anchor_verify_system_prompt(lang),
                prefs=prefs,
                response_schema=GraphAnchorVerifyBatchSchema.model_json_schema(),
                db=db,
                user_id=paper.user_id,
            )
            model_used = f"{res.provider}/{res.model}"
            raw = res.text.strip()
            if raw.startswith("```"):
                raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
            parsed = json.loads(raw)
            for v in parsed.get("items", []):
                pidx = int(v.get("pair_index", -1))
                if 0 <= pidx < len(top_pairs) and v.get("is_relevant", True):
                    rel = str(v.get("relation_type", "isomorphic_to"))
                    if rel not in ("inherits", "improves", "contradicts", "isomorphic_to"):
                        rel = "isomorphic_to"
                    verified_items.append(
                        {
                            "pair": top_pairs[pidx],
                            "relation_type": rel,
                            "weight": max(0.2, min(1.0, float(v.get("weight", 0.8)))),
                            "explanation_md": str(v.get("explanation_md") or "").strip(),
                        }
                    )
        except ModelConfigError:
            if raise_on_missing_key:
                raise
            return {
                "paper_id": paper.id,
                "scanned_blocks": len(cand_blocks),
                "anchors": [],
                "note": "",
            }
        except Exception as exc:
            logger.warning("LLM graph anchor verify fallback triggered: %s", exc)
            for p_item in top_pairs[:2]:
                verified_items.append(
                    {
                        "pair": p_item,
                        "relation_type": "isomorphic_to",
                        "weight": max(0.5, min(0.95, p_item["sim"])),
                        "explanation_md": (
                            f"This paragraph aligns closely with '{p_item['hist_paper'].title}' in structure or problem context."
                            if use_en
                            else f"此段落與你先前研讀的《{p_item['hist_paper'].title}》在問題結構與解題邏輯上具有高度呼應。"
                        ),
                    }
                )

        # Remove previous AI-generated anchor edges for this paper while preserving user-verified manual edges
        await db.execute(
            delete(GraphEdge).where(
                GraphEdge.user_id == paper.user_id,
                GraphEdge.source_node_type == "paper",
                GraphEdge.source_node_id == paper.id,
                GraphEdge.is_user_verified.is_(False),
                GraphEdge.relation_type.in_(
                    ("inherits", "improves", "contradicts", "isomorphic_to")
                ),
            )
        )

        created_edges: list[tuple[GraphEdge, PaperBlock, Paper]] = []
        for v_item in verified_items:
            blk: PaperBlock = v_item["pair"]["block"]
            hp: Paper = v_item["pair"]["hist_paper"]
            edge = GraphEdge(
                user_id=paper.user_id,
                source_node_type="paper",
                source_node_id=paper.id,
                target_node_type="paper",
                target_node_id=hp.id,
                relation_type=v_item["relation_type"],
                anchor_block_id=blk.id,
                weight=round(float(v_item["weight"]), 3),
                explanation_md=v_item["explanation_md"],
                is_user_verified=False,
            )
            db.add(edge)
            created_edges.append((edge, blk, hp))

        await db.flush()

        # Also refresh PaperArtifact(layer_type="memory_anchors") so Phase 1 anchor views reflect paragraph anchors
        old_arts = (
            await db.execute(
                select(PaperArtifact).where(
                    PaperArtifact.paper_id == paper.id,
                    PaperArtifact.user_id == paper.user_id,
                    PaperArtifact.layer_type == "memory_anchors",
                )
            )
        ).scalars().all()
        for old_a in old_arts:
            await db.delete(old_a)

        artifact_anchors = []
        md_lines = []
        for edge, blk, hp in created_edges:
            rel_disp = _relation_display(edge.relation_type, use_en)
            excerpt = blk.content_md.strip()[:160]
            artifact_anchors.append(
                {
                    "edge_id": edge.id,
                    "anchor_block_id": blk.id,
                    "block_index": blk.block_index,
                    "page_number": blk.page_number,
                    "section_path": blk.section_path,
                    "block_excerpt": excerpt,
                    "related_paper_id": hp.id,
                    "related_title": hp.title,
                    "related_discipline": hp.primary_discipline,
                    "relation": rel_disp,
                    "relation_type": edge.relation_type,
                    "weight": edge.weight,
                    "explanation": edge.explanation_md,
                    "is_user_verified": edge.is_user_verified,
                }
            )
            md_lines.append(
                f"- **[{rel_disp}]** 《{hp.title}》（{blk.section_path}, p.{blk.page_number}）：{edge.explanation_md}"
            )

        empty_note = (
            "No strong conceptual links detected with your current read library yet."
            if use_en
            else "本次深度掃描暫未偵測到與已讀文獻庫的強烈實質關聯。"
        )
        db.add(
            PaperArtifact(
                paper_id=paper.id,
                user_id=paper.user_id,
                layer_type="memory_anchors",
                content_json={"anchors": artifact_anchors, "deep_scanned": True},
                content_md="\n".join(md_lines) if md_lines else empty_note,
                model_used=model_used,
            )
        )
        await db.commit()

        anchors_out = await get_paper_graph_anchors(db, paper.user_id, paper.id)
        return {
            "paper_id": paper.id,
            "scanned_blocks": len(cand_blocks),
            "anchors": anchors_out,
            "note": "" if anchors_out else empty_note,
        }


async def deep_scan_paper_anchors(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None = None,
    *,
    force: bool = True,
    raise_on_missing_key: bool = True,
) -> dict[str, Any]:
    return await GraphAnchorService.deep_scan_paper(
        db,
        paper,
        profile,
        force=force,
        raise_on_missing_key=raise_on_missing_key,
    )


async def get_paper_graph_anchors(
    db: AsyncSession,
    user_id: str,
    paper_id: str,
) -> list[dict[str, Any]]:
    """Fetch all paragraph-level and paper-level graph anchors connected to paper_id for user_id."""
    edges = list(
        (
            await db.execute(
                select(GraphEdge)
                .where(
                    GraphEdge.user_id == user_id,
                    GraphEdge.relation_type.in_(
                        ("inherits", "improves", "contradicts", "isomorphic_to")
                    ),
                    or_(
                        (GraphEdge.source_node_type == "paper")
                        & (GraphEdge.source_node_id == paper_id),
                        (GraphEdge.target_node_type == "paper")
                        & (GraphEdge.target_node_id == paper_id),
                    ),
                )
                .order_by(GraphEdge.weight.desc(), GraphEdge.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    if not edges:
        return []

    other_paper_ids = []
    block_ids = []
    for e in edges:
        other_id = e.target_node_id if e.source_node_id == paper_id else e.source_node_id
        other_paper_ids.append(other_id)
        if e.anchor_block_id:
            block_ids.append(e.anchor_block_id)

    papers_map = {
        p.id: p
        for p in (
            await db.execute(
                select(Paper).where(Paper.id.in_(other_paper_ids), Paper.user_id == user_id)
            )
        )
        .scalars()
        .all()
    }
    blocks_map: dict[str, PaperBlock] = {}
    if block_ids:
        blocks_map = {
            b.id: b
            for b in (
                await db.execute(select(PaperBlock).where(PaperBlock.id.in_(block_ids)))
            )
            .scalars()
            .all()
        }

    out: list[dict[str, Any]] = []
    for e in edges:
        other_id = e.target_node_id if e.source_node_id == paper_id else e.source_node_id
        other_p = papers_map.get(other_id)
        if not other_p:
            continue
        blk = blocks_map.get(e.anchor_block_id) if e.anchor_block_id else None
        # Only expose block location if that block actually belongs to the current paper
        belongs_here = blk is not None and blk.paper_id == paper_id
        out.append(
            {
                "edge_id": e.id,
                "anchor_block_id": blk.id if belongs_here else None,
                "block_index": blk.block_index if belongs_here else None,
                "page_number": blk.page_number if belongs_here else None,
                "section_path": blk.section_path if belongs_here else "",
                "block_excerpt": blk.content_md.strip()[:180] if belongs_here else "",
                "related_paper_id": other_p.id,
                "related_title": other_p.title,
                "related_discipline": other_p.primary_discipline,
                "relation_type": e.relation_type,
                "weight": e.weight,
                "explanation_md": e.explanation_md,
                "is_user_verified": e.is_user_verified,
            }
        )
    return out
