import asyncio
import logging
from typing import Iterable

import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.discovery import PublicCatalogPaper
from app.models.paper import Paper, PaperBlock, PaperSkeleton
from app.models.user import UserProfile
from app.services.isomorphism.skeleton_service import (
    ensure_paper_skeleton,
    extract_skeleton_for_text,
)

logger = logging.getLogger(__name__)


def to_float_list(vec: object) -> list[float] | None:
    if vec is None:
        return None
    if isinstance(vec, np.ndarray):
        return [float(x) for x in vec.tolist()]
    if isinstance(vec, (list, tuple)):
        return [float(x) for x in vec]
    return None


def cosine_similarity(a: object, b: object) -> float:
    va = to_float_list(a)
    vb = to_float_list(b)
    if not va or not vb or len(va) != len(vb):
        return 0.0
    arr_a = np.asarray(va, dtype=np.float32)
    arr_b = np.asarray(vb, dtype=np.float32)
    na = float(np.linalg.norm(arr_a))
    nb = float(np.linalg.norm(arr_b))
    if na <= 1e-12 or nb <= 1e-12:
        return 0.0
    return float(np.dot(arr_a, arr_b) / (na * nb))


def get_configured_model_key(prefs: dict, embed_type: str) -> str:
    cfg = prefs.get("task_configs", {}).get(embed_type, {})
    return f"{cfg.get('provider', 'gemini')}:{cfg.get('model', 'gemini-embedding-001')}"


def build_domain_embed_text(title: str, abstract: str, fallback_text: str = "") -> str:
    body = (abstract or "").strip() or fallback_text.strip()
    return f"{title.strip()}\n\n{body}".strip()[:6000]


def build_structure_embed_text(
    core_tension: str,
    mechanism_pattern: str,
    abstract_analogy: str,
    constraints: str = "",
) -> str:
    parts = [core_tension.strip(), mechanism_pattern.strip(), abstract_analogy.strip(), constraints.strip()]
    return "\n".join(p for p in parts if p)[:6000]


async def _get_paper_fallback_text(db: AsyncSession, paper: Paper) -> str:
    blocks = list(
        (
            await db.execute(
                select(PaperBlock)
                .where(PaperBlock.paper_id == paper.id)
                .order_by(PaperBlock.block_index)
                .limit(5)
            )
        )
        .scalars()
        .all()
    )
    return "\n".join(b.content_md for b in blocks)[:3000]


async def embed_user_paper(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None = None,
    *,
    spaces: tuple[str, ...] = ("domain", "structure"),
    force: bool = False,
) -> dict[str, bool]:
    """Compute missing or stale dual embeddings for a single user paper, tracking each space independently."""
    prefs = get_effective_model_prefs(profile)
    status = {"domain": False, "structure": False}

    if "domain" in spaces:
        target_dom_model = get_configured_model_key(prefs, "embedding_domain")
        existing_dom = to_float_list(paper.domain_embedding)
        if force or not existing_dom or paper.domain_embedding_model != target_dom_model:
            fallback_txt = "" if (paper.abstract or "").strip() else await _get_paper_fallback_text(db, paper)
            text_dom = build_domain_embed_text(paper.title, paper.abstract, fallback_txt)
            try:
                res = await model_router.embed(
                    embed_type="embedding_domain",
                    texts=[text_dom],
                    prefs=prefs,
                    db=db,
                    user_id=paper.user_id,
                )
                if res.vectors:
                    if paper.domain_embedding_model and paper.domain_embedding_model != res.model_key:
                        paper.domain_space_version = (paper.domain_space_version or 1) + 1
                    paper.domain_embedding = res.vectors[0]
                    paper.domain_embedding_model = res.model_key
                    status["domain"] = True
            except ModelConfigError as exc:
                logger.info("Skipping domain embedding for paper %s: %s", paper.id, exc)
            except Exception as exc:
                logger.warning("Domain embedding failed for paper %s: %s", paper.id, exc)

    if "structure" in spaces:
        target_str_model = get_configured_model_key(prefs, "embedding_structure")
        existing_str = to_float_list(paper.structure_embedding)
        skel = await ensure_paper_skeleton(db, paper, profile, force=False)
        if skel and (force or not existing_str or paper.structure_embedding_model != target_str_model):
            text_str = build_structure_embed_text(
                skel.core_tension,
                skel.mechanism_pattern,
                skel.abstract_analogy,
                skel.constraints_and_tradeoffs,
            )
            if text_str:
                try:
                    res = await model_router.embed(
                        embed_type="embedding_structure",
                        texts=[text_str],
                        prefs=prefs,
                        db=db,
                        user_id=paper.user_id,
                    )
                    if res.vectors:
                        if paper.structure_embedding_model and paper.structure_embedding_model != res.model_key:
                            paper.structure_space_version = (paper.structure_space_version or 1) + 1
                        paper.structure_embedding = res.vectors[0]
                        paper.structure_embedding_model = res.model_key
                        status["structure"] = True
                except ModelConfigError as exc:
                    logger.info("Skipping structure embedding for paper %s: %s", paper.id, exc)
                except Exception as exc:
                    logger.warning("Structure embedding failed for paper %s: %s", paper.id, exc)

    if status["domain"] or status["structure"]:
        await db.commit()
        await db.refresh(paper)
    return status


async def ensure_user_papers_indexed(
    db: AsyncSession,
    user_id: str,
    profile: UserProfile | None = None,
    *,
    limit: int = 5,
) -> int:
    """Backfill any Phase 1 or unindexed ready papers belonging strictly to user_id."""
    papers = list(
        (
            await db.execute(
                select(Paper)
                .where(Paper.user_id == user_id, Paper.parse_status == "ready")
                .order_by(Paper.updated_at.desc())
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )
    updated = 0
    for paper in papers:
        res = await embed_user_paper(db, paper, profile, spaces=("domain", "structure"), force=False)
        if res["domain"] or res["structure"]:
            updated += 1
    return updated


async def reindex_user_papers(
    db: AsyncSession,
    user_id: str,
    profile: UserProfile | None,
    *,
    space: str = "both",
) -> int:
    """Force-rebuild requested embedding space(s) strictly for papers owned by user_id."""
    spaces: tuple[str, ...]
    if space == "domain":
        spaces = ("domain",)
    elif space == "structure":
        spaces = ("structure",)
    else:
        spaces = ("domain", "structure")

    papers = list(
        (
            await db.execute(
                select(Paper)
                .where(Paper.user_id == user_id, Paper.parse_status == "ready")
                .order_by(Paper.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    reindexed = 0
    for paper in papers:
        res = await embed_user_paper(db, paper, profile, spaces=spaces, force=True)
        if res["domain"] or res["structure"]:
            reindexed += 1
    return reindexed


async def embed_catalog_domains_only(
    db: AsyncSession,
    catalog_papers: Iterable[PublicCatalogPaper],
    *,
    prefs: dict,
    user_id: str | None = None,
) -> int:
    """Cheap Stage-1 batch domain embedding only (zero LLM skeleton_extract calls)."""
    dom_model_key = get_configured_model_key(prefs, "embedding_domain")
    items = list(catalog_papers)
    dom_targets = [
        cp
        for cp in items
        if not to_float_list(cp.domain_embedding) or cp.domain_embedding_model != dom_model_key
    ]
    if not dom_targets:
        return 0

    texts = [build_domain_embed_text(cp.title, cp.abstract) for cp in dom_targets]
    updated = 0
    try:
        res = await model_router.embed(
            embed_type="embedding_domain",
            texts=texts,
            prefs=prefs,
            db=db,
            user_id=user_id,
        )
        for cp, vec in zip(dom_targets, res.vectors):
            if cp.domain_embedding_model and cp.domain_embedding_model != res.model_key:
                cp.domain_space_version = (cp.domain_space_version or 1) + 1
            cp.domain_embedding = vec
            cp.domain_embedding_model = res.model_key
            updated += 1
        await db.commit()
    except ModelConfigError as exc:
        logger.info("Skipping catalog domain embedding: %s", exc)
    except Exception as exc:
        logger.warning("Catalog domain embedding failed: %s", exc)
    return updated


async def embed_catalog_papers(
    db: AsyncSession,
    catalog_papers: Iterable[PublicCatalogPaper],
    *,
    prefs: dict,
    user_id: str | None = None,
    progress_cb=None,
) -> int:
    """Ensure shortlisted catalog papers have de-domainized skeletons (bounded concurrency) and dual embeddings."""
    str_model_key = get_configured_model_key(prefs, "embedding_structure")
    items = list(catalog_papers)

    # Bounded concurrent skeleton extraction without concurrent writes on the shared AsyncSession
    skel_targets = [cp for cp in items if not cp.core_tension.strip()]
    if skel_targets:
        sem = asyncio.Semaphore(4)
        total_skel = len(skel_targets)
        done_skel = 0
        if progress_cb:
            progress_cb(
                "stage2_skeletons",
                f"正在為精選候選論文抽取去領域化問題骨架 (0/{total_skel} 篇)...",
                56,
                0,
                total_skel,
            )

        async def _extract_one(cp: PublicCatalogPaper):
            nonlocal done_skel
            async with sem:
                try:
                    data, model_used = await extract_skeleton_for_text(
                        None,
                        title=cp.title,
                        abstract=cp.abstract or cp.title,
                        discipline=cp.primary_discipline,
                        prefs=prefs,
                        user_id=user_id,
                    )
                    return cp, data, model_used
                except ModelConfigError as exc:
                    logger.info("Skipping catalog skeleton for %s: %s", cp.id, exc)
                    return cp, None, None
                except Exception as exc:
                    logger.warning("Catalog skeleton failed for %s: %s", cp.id, exc)
                    return cp, None, None
                finally:
                    done_skel += 1
                    if progress_cb:
                        pct = 56 + int((done_skel / total_skel) * 26)
                        progress_cb(
                            "stage2_skeletons",
                            f"正在抽取精選候選去領域化骨架 ({done_skel}/{total_skel} 篇完成)...",
                            pct,
                            done_skel,
                            total_skel,
                        )

        results = await asyncio.gather(*(_extract_one(cp) for cp in skel_targets))
        dirty_skel = False
        for cp, data, model_used in results:
            if data:
                cp.core_tension = data["core_tension"]
                cp.mechanism_pattern = data["mechanism_pattern"]
                cp.constraints_and_tradeoffs = data["constraints_and_tradeoffs"]
                cp.abstract_analogy = data["abstract_analogy"]
                cp.keywords_de_domainized = data["keywords_de_domainized"]
                cp.skeleton_model = model_used
                dirty_skel = True
        if dirty_skel:
            await db.commit()

    updated = await embed_catalog_domains_only(db, items, prefs=prefs, user_id=user_id)

    str_targets = [
        cp
        for cp in items
        if cp.core_tension.strip()
        and (
            not to_float_list(cp.structure_embedding)
            or cp.structure_embedding_model != str_model_key
        )
    ]
    if str_targets:
        if progress_cb:
            progress_cb(
                "stage2_structure_embed",
                f"正在計算 {len(str_targets)} 篇精選候選的結構向量空間...",
                86,
                len(str_targets),
                len(str_targets),
            )
        texts = [
            build_structure_embed_text(
                cp.core_tension,
                cp.mechanism_pattern,
                cp.abstract_analogy,
                cp.constraints_and_tradeoffs,
            )
            for cp in str_targets
        ]
        try:
            res = await model_router.embed(
                embed_type="embedding_structure",
                texts=texts,
                prefs=prefs,
                db=db,
                user_id=user_id,
            )
            for cp, vec in zip(str_targets, res.vectors):
                if cp.structure_embedding_model and cp.structure_embedding_model != res.model_key:
                    cp.structure_space_version = (cp.structure_space_version or 1) + 1
                cp.structure_embedding = vec
                cp.structure_embedding_model = res.model_key
                updated += 1
            await db.commit()
        except ModelConfigError as exc:
            logger.info("Skipping catalog structure embedding: %s", exc)
        except Exception as exc:
            logger.warning("Catalog structure embedding failed: %s", exc)

    return updated
