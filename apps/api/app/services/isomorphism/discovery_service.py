import json
import logging
import re
from datetime import date
from typing import Any

import httpx
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.discovery import DailyRecommendation, PublicCatalogPaper
from app.models.event import InteractionEvent
from app.models.paper import Paper, PaperBlock, PaperSkeleton
from app.models.user import UserProfile, utcnow
from app.prompts.phase2_prompts import (
    build_catalog_preview_prompt,
    build_isomorphic_rerank_prompt,
    get_catalog_preview_system_prompt,
    get_rerank_system_prompt,
)
from app.services.collector.credibility import (
    is_safe_public_url,
    normalize_canonical_url,
    normalize_title_key,
)
from app.services.collector.source_config import load_discovery_source_config
from app.services.isomorphism.embedding_service import (
    cosine_similarity,
    embed_catalog_domains_only,
    embed_catalog_papers,
    embed_user_paper,
    get_configured_model_key,
    to_float_list,
)
from app.services.link_extractor import extract_html_content
from app.services.paper_service import _save_extracted_web_content, import_pdf_bytes
from app.services.mcp.workspace_service import (
    format_active_workspace_context,
    list_workspace_contexts,
)
from app.services.reading.reading_service import _build_user_context_str

logger = logging.getLogger(__name__)


class RerankItemSchema(BaseModel):
    catalog_id: str
    is_valid_match: bool
    bridge_label: str
    common_tension: str
    new_perspective: str
    core_breakthrough: str
    matched_paper_title: str


class RerankBatchSchema(BaseModel):
    items: list[RerankItemSchema]


class CatalogPreviewSchema(BaseModel):
    one_line_hook: str
    pain_point_story: str
    core_trick: str
    familiar_analogy: str
    worth_deep_reading_for: str


_DOI_RE = re.compile(r"(10\.\d{4,9}/[^\s?#\"'<>]+)", re.IGNORECASE)
_ARXIV_RE = re.compile(r"(?:arxiv[:/\s]+|/(?:abs|pdf)/)(\d{4}\.\d{4,5})(?:v\d+)?", re.IGNORECASE)


def _extract_doi_key(text: str | None) -> str:
    if not text:
        return ""
    m = _DOI_RE.search(str(text).strip())
    if not m:
        return ""
    return m.group(1).rstrip(".,;)]").lower()


def _extract_arxiv_id_key(text: str | None) -> str:
    if not text:
        return ""
    m = _ARXIV_RE.search(str(text).strip())
    return m.group(1).lower() if m else ""


def _canonical_url_key(url: str | None) -> str:
    if not url or not str(url).strip():
        return ""
    norm = normalize_canonical_url(str(url).strip())
    if not norm:
        return ""
    if norm.startswith("http://"):
        norm = "https://" + norm[7:]
    if norm.startswith("https://www."):
        norm = "https://" + norm[12:]
    return norm.lower()


def _title_fingerprint(title: str | None) -> str:
    key = normalize_title_key(title or "")
    return key if len(key) >= 12 else ""


async def build_user_library_index(db: AsyncSession, user_id: str) -> dict[str, dict[str, Paper]]:
    """Index user's personal library papers by external_id, DOI, arXiv ID, canonical URL, and normalized title."""
    papers = list(
        (await db.execute(select(Paper).where(Paper.user_id == user_id))).scalars().all()
    )
    by_ext_id: dict[str, Paper] = {}
    by_url: dict[str, Paper] = {}
    by_doi: dict[str, Paper] = {}
    by_arxiv: dict[str, Paper] = {}
    by_title: dict[str, Paper] = {}

    for p in papers:
        if p.external_id:
            ext_key = p.external_id.strip().lower()
            if ext_key:
                by_ext_id.setdefault(ext_key, p)
        for src in (p.external_id, p.source_url):
            doi_key = _extract_doi_key(src)
            if doi_key:
                by_doi.setdefault(doi_key, p)
            arxiv_key = _extract_arxiv_id_key(src)
            if arxiv_key:
                by_arxiv.setdefault(arxiv_key, p)
        url_key = _canonical_url_key(p.source_url)
        if url_key:
            by_url.setdefault(url_key, p)
        t_key = _title_fingerprint(p.title)
        if t_key:
            by_title.setdefault(t_key, p)

    return {
        "by_ext_id": by_ext_id,
        "by_url": by_url,
        "by_doi": by_doi,
        "by_arxiv": by_arxiv,
        "by_title": by_title,
    }


def match_catalog_in_library_index(
    cp: PublicCatalogPaper, idx: dict[str, dict[str, Paper]]
) -> Paper | None:
    """Return matching personal library Paper if catalog entry shares the same source or normalized identity."""
    if cp.external_id:
        ext_key = cp.external_id.strip().lower()
        if ext_key in idx["by_ext_id"]:
            return idx["by_ext_id"][ext_key]

    for src in (cp.doi, cp.external_id, cp.source_url):
        doi_key = _extract_doi_key(src)
        if doi_key and doi_key in idx["by_doi"]:
            return idx["by_doi"][doi_key]

    for src in (cp.external_id, cp.source_url, cp.pdf_url):
        arxiv_key = _extract_arxiv_id_key(src)
        if arxiv_key and arxiv_key in idx["by_arxiv"]:
            return idx["by_arxiv"][arxiv_key]

    for url in (cp.source_url, cp.pdf_url):
        url_key = _canonical_url_key(url)
        if url_key and url_key in idx["by_url"]:
            return idx["by_url"][url_key]

    t_key = _title_fingerprint(cp.title)
    if t_key and t_key in idx["by_title"]:
        return idx["by_title"][t_key]

    return None


async def find_existing_user_paper_for_catalog(
    db: AsyncSession, *, user_id: str, cp: PublicCatalogPaper
) -> Paper | None:
    """Find whether an article from the shared catalog already exists in the user's library."""
    idx = await build_user_library_index(db, user_id)
    return match_catalog_in_library_index(cp, idx)


def _new_fingerprint_sets() -> dict[str, set[str]]:
    return {
        "ext_ids": set(),
        "urls": set(),
        "dois": set(),
        "arxivs": set(),
        "titles": set(),
    }


def _add_catalog_fingerprints(cp: PublicCatalogPaper, fp_sets: dict[str, set[str]]) -> None:
    if cp.external_id and cp.external_id.strip():
        fp_sets["ext_ids"].add(cp.external_id.strip().lower())
    for src in (cp.doi, cp.external_id, cp.source_url):
        d = _extract_doi_key(src)
        if d:
            fp_sets["dois"].add(d)
    for src in (cp.external_id, cp.source_url, cp.pdf_url):
        a = _extract_arxiv_id_key(src)
        if a:
            fp_sets["arxivs"].add(a)
    for url in (cp.source_url, cp.pdf_url):
        u = _canonical_url_key(url)
        if u:
            fp_sets["urls"].add(u)
    t = _title_fingerprint(cp.title)
    if t:
        fp_sets["titles"].add(t)


def _matches_fingerprint_sets(cp: PublicCatalogPaper, fp_sets: dict[str, set[str]]) -> bool:
    if cp.external_id and cp.external_id.strip().lower() in fp_sets["ext_ids"]:
        return True
    for src in (cp.doi, cp.external_id, cp.source_url):
        d = _extract_doi_key(src)
        if d and d in fp_sets["dois"]:
            return True
    for src in (cp.external_id, cp.source_url, cp.pdf_url):
        a = _extract_arxiv_id_key(src)
        if a and a in fp_sets["arxivs"]:
            return True
    for url in (cp.source_url, cp.pdf_url):
        u = _canonical_url_key(url)
        if u and u in fp_sets["urls"]:
            return True
    t = _title_fingerprint(cp.title)
    if t and t in fp_sets["titles"]:
        return True
    return False


async def get_active_recommendations_for_user(
    db: AsyncSession,
    user_id: str,
    today: date | None = None,
) -> list[DailyRecommendation]:
    """Return all undismissed pending/accepted recommendations across dates plus today's saved cards."""
    active_date = today or date.today()
    rows = list(
        (
            await db.execute(
                select(DailyRecommendation)
                .where(DailyRecommendation.user_id == user_id)
                .order_by(DailyRecommendation.rec_date.desc(), DailyRecommendation.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        r
        for r in rows
        if r.feedback_status in ("pending", "accepted")
        or (r.feedback_status == "saved" and r.rec_date == active_date)
    ]


def _norm_discipline(d: str | None) -> str:
    return (d or "general").strip().lower()


def _is_same_or_interest_discipline(cand_disc: str, interest_domains: list[str]) -> bool:
    c_low = _norm_discipline(cand_disc)
    for dom in interest_domains:
        d_low = _norm_discipline(dom)
        if not d_low:
            continue
        if d_low in c_low or c_low in d_low:
            return True
    # Common CS arXiv prefixes vs CS interests
    if any("computer" in _norm_discipline(d) or "ai" in _norm_discipline(d) or "system" in _norm_discipline(d) for d in interest_domains):
        if c_low.startswith("cs.") or "computer" in c_low or "distributed" in c_low or "machine learning" in c_low:
            return True
    return False


def _lexical_overlap(text_a: str, text_b: str) -> float:
    toks_a = set(re.findall(r"[a-zA-Z0-9\u4e00-\u9fff]{2,}", (text_a or "").lower()))
    toks_b = set(re.findall(r"[a-zA-Z0-9\u4e00-\u9fff]{2,}", (text_b or "").lower()))
    if not toks_a or not toks_b:
        return 0.0
    return len(toks_a & toks_b) / max(1, min(len(toks_a), len(toks_b)))


def _compute_taste_match(cp: PublicCatalogPaper, profile: UserProfile | None) -> float:
    if not profile or not profile.taste_weights:
        return 0.0
    weights = profile.taste_weights
    score = 0.0
    pos_disc = weights.get("positive_disciplines") or {}
    neg_disc = weights.get("negative_disciplines") or {}
    if cp.primary_discipline in pos_disc:
        score += min(0.5, float(pos_disc[cp.primary_discipline]) * 0.05)
    if cp.primary_discipline in neg_disc:
        score -= min(0.5, float(neg_disc[cp.primary_discipline]) * 0.08)

    top_mechs = [str(m).lower() for m in (weights.get("top_mechanisms") or [])]
    if top_mechs:
        cp_txt = " ".join(
            [cp.core_tension, cp.mechanism_pattern, *(cp.keywords_de_domainized or [])]
        ).lower()
        hits = sum(1 for m in top_mechs if m and m in cp_txt)
        score += min(0.5, hits * 0.15)
    return score


async def _resolve_user_seed_vectors(
    db: AsyncSession,
    user_id: str,
    profile: UserProfile | None,
    prefs: dict,
    workspace_hint: str = "",
) -> tuple[list[dict[str, Any]], str, str]:
    """Resolve user query seeds with Cold-Start fallback: star/transformed -> stardust -> virtual seed."""
    dom_model_key = get_configured_model_key(prefs, "embedding_domain")
    str_model_key = get_configured_model_key(prefs, "embedding_structure")

    user_papers = list(
        (
            await db.execute(
                select(Paper)
                .where(Paper.user_id == user_id, Paper.parse_status == "ready")
                .order_by(Paper.updated_at.desc())
                .limit(20)
            )
        )
        .scalars()
        .all()
    )

    # Priority 1: star / transformed
    seeds = [p for p in user_papers if p.lifecycle_stage in ("star", "transformed")]
    # Cold-Start Fallback 1: stardust
    if not seeds:
        seeds = user_papers[:5]

    seed_items: list[dict[str, Any]] = []
    if seeds:
        skels = {
            s.paper_id: s
            for s in (
                await db.execute(
                    select(PaperSkeleton).where(PaperSkeleton.paper_id.in_([p.id for p in seeds]))
                )
            )
            .scalars()
            .all()
        }
        for p in seeds[:6]:
            if (
                not to_float_list(p.domain_embedding)
                or p.domain_embedding_model != dom_model_key
                or not to_float_list(p.structure_embedding)
                or p.structure_embedding_model != str_model_key
            ):
                await embed_user_paper(db, p, profile, spaces=("domain", "structure"), force=False)
            skel = skels.get(p.id)
            seed_items.append(
                {
                    "paper_id": p.id,
                    "title": p.title,
                    "discipline": p.primary_discipline,
                    "domain_vec": to_float_list(p.domain_embedding),
                    "domain_model": p.domain_embedding_model,
                    "structure_vec": to_float_list(p.structure_embedding),
                    "structure_model": p.structure_embedding_model,
                    "text_hint": f"{p.title} {p.abstract} {skel.core_tension if skel else ''}",
                }
            )
        return seed_items, dom_model_key, str_model_key

    # Cold-Start Fallback 2: Virtual seed synthesized from Onboarding profile
    interests = ", ".join(profile.interest_domains or ["Distributed Systems"]) if profile else "Distributed Systems"
    familiar = ", ".join(profile.familiar_domains or ["Software Engineering"]) if profile else "Software Engineering"
    bg_note = (profile.familiar_background_note or "") if profile else ""
    taste_md = (profile.taste_summary_md or "") if profile else ""

    virtual_dom_text = f"Research interests: {interests}. Background: {familiar}. {bg_note} {workspace_hint[:400]}".strip()
    virtual_str_text = (
        f"Core problem preferences: {interests}. {taste_md or bg_note or familiar}. "
        f"{workspace_hint[:400]} "
        "Seeking structural mechanisms, feedback loops, resource allocation, and resilience."
    ).strip()

    v_dom: list[float] | None = None
    v_str: list[float] | None = None
    try:
        r_dom = await model_router.embed(
            embed_type="embedding_domain",
            texts=[virtual_dom_text],
            prefs=prefs,
            db=db,
            user_id=user_id,
        )
        v_dom = r_dom.vectors[0] if r_dom.vectors else None
    except ModelConfigError:
        pass
    except Exception as exc:
        logger.warning("Virtual domain seed embed failed: %s", exc)

    try:
        r_str = await model_router.embed(
            embed_type="embedding_structure",
            texts=[virtual_str_text],
            prefs=prefs,
            db=db,
            user_id=user_id,
        )
        v_str = r_str.vectors[0] if r_str.vectors else None
    except ModelConfigError:
        pass
    except Exception as exc:
        logger.warning("Virtual structure seed embed failed: %s", exc)

    seed_items.append(
        {
            "paper_id": None,
            "title": f"探索雷達：{interests}",
            "discipline": (profile.interest_domains[0] if profile and profile.interest_domains else "General"),
            "domain_vec": v_dom,
            "domain_model": dom_model_key if v_dom else None,
            "structure_vec": v_str,
            "structure_model": str_model_key if v_str else None,
            "text_hint": f"{interests} {familiar} {bg_note} {taste_md}",
        }
    )
    return seed_items, dom_model_key, str_model_key


def _score_candidate_against_seeds(
    cp: PublicCatalogPaper,
    seeds: list[dict[str, Any]],
    profile: UserProfile | None,
    workspace_hint: str = "",
) -> dict[str, Any]:
    interest_domains = (profile.interest_domains or []) if profile else []
    cp_dom_vec = to_float_list(cp.domain_embedding)
    cp_str_vec = to_float_list(cp.structure_embedding)
    cp_text = f"{cp.title} {cp.abstract} {cp.core_tension} {cp.mechanism_pattern}"
    taste_match = _compute_taste_match(cp, profile)
    ws_boost = (0.35 * _lexical_overlap(workspace_hint, cp_text)) if workspace_hint else 0.0
    cred_bonus = (float(cp.credibility_score if cp.credibility_score is not None else 0.9) - 0.7) * 0.12

    best: dict[str, Any] | None = None
    for s in seeds:
        # Strictly verify model & dimension match before cosine similarity
        if (
            cp_str_vec
            and s["structure_vec"]
            and cp.structure_embedding_model
            and cp.structure_embedding_model == s["structure_model"]
            and len(cp_str_vec) == len(s["structure_vec"])
        ):
            s_sim = cosine_similarity(cp_str_vec, s["structure_vec"])
        else:
            s_sim = _lexical_overlap(
                f"{cp.core_tension} {cp.mechanism_pattern} {cp.abstract_analogy}",
                s["text_hint"],
            )

        if (
            cp_dom_vec
            and s["domain_vec"]
            and cp.domain_embedding_model
            and cp.domain_embedding_model == s["domain_model"]
            and len(cp_dom_vec) == len(s["domain_vec"])
        ):
            d_sim = cosine_similarity(cp_dom_vec, s["domain_vec"])
        else:
            d_sim = _lexical_overlap(cp_text, s["text_hint"])

        is_cross_disc = not _is_same_or_interest_discipline(cp.primary_discipline, interest_domains)
        if s["discipline"] and _norm_discipline(cp.primary_discipline) == _norm_discipline(s["discipline"]):
            is_cross_disc = False

        disc_bonus = 1.0 if is_cross_disc else 0.0
        # IsomorphicScore = alpha*cos(s_p, s_q) - beta*cos(d_p, d_q) + gamma*TasteMatch + delta*DisciplineBonus
        iso_score = (1.0 * s_sim) - (0.45 * d_sim) + (0.25 * taste_match) + (0.30 * disc_bonus) + ws_boost + cred_bonus
        core_score = (0.75 * d_sim) + (0.55 * s_sim) + (0.20 * taste_match) + ws_boost + cred_bonus

        entry = {
            "catalog": cp,
            "matched_seed": s,
            "structure_sim": round(s_sim, 4),
            "domain_sim": round(d_sim, 4),
            "isomorphic_score": round(iso_score, 4),
            "core_score": round(core_score, 4),
            "is_cross_discipline": is_cross_disc,
        }
        if best is None or entry["isomorphic_score"] > best["isomorphic_score"]:
            best = entry

    assert best is not None
    return best


async def _fetch_catalog_candidates_indexed(
    db: AsyncSession,
    *,
    seeds: list[dict[str, Any]],
    dom_model: str,
    str_model: str,
    excluded_cat_ids: set[str],
    allowed_categories: list[str] | None = None,
    max_tier: int | None = None,
) -> list[PublicCatalogPaper]:
    """Fetch candidate papers using PostgreSQL pgvector distance ordering when available,
    or indexed SQLite track/recency queries while excluding dismissed/saved IDs and respecting source/tier filters."""
    dialect_name = db.bind.dialect.name if getattr(db, "bind", None) is not None else "sqlite"
    by_id: dict[str, PublicCatalogPaper] = {}

    def _apply_exclusion(stmt):
        if excluded_cat_ids:
            stmt = stmt.where(PublicCatalogPaper.id.not_in(excluded_cat_ids))
        if allowed_categories:
            stmt = stmt.where(PublicCatalogPaper.source_category.in_(allowed_categories))
        if max_tier is not None:
            stmt = stmt.where(PublicCatalogPaper.credibility_tier <= max_tier)
        return stmt

    if dialect_name == "postgresql":
        primary_seed = seeds[0] if seeds else {}
        seed_str_vec = primary_seed.get("structure_vec")
        seed_dom_vec = primary_seed.get("domain_vec")

        if seed_str_vec and primary_seed.get("structure_model") == str_model:
            str_stmt = _apply_exclusion(
                select(PublicCatalogPaper)
                .where(PublicCatalogPaper.structure_embedding_model == str_model)
                .order_by(PublicCatalogPaper.structure_embedding.cosine_distance(seed_str_vec))
                .limit(40)
            )
            for cp in (await db.execute(str_stmt)).scalars().all():
                by_id[cp.id] = cp

        if seed_dom_vec and primary_seed.get("domain_model") == dom_model:
            dom_stmt = _apply_exclusion(
                select(PublicCatalogPaper)
                .where(PublicCatalogPaper.domain_embedding_model == dom_model)
                .order_by(PublicCatalogPaper.domain_embedding.cosine_distance(seed_dom_vec))
                .limit(40)
            )
            for cp in (await db.execute(dom_stmt)).scalars().all():
                by_id[cp.id] = cp

        recent_stmt = _apply_exclusion(
            select(PublicCatalogPaper)
            .order_by(PublicCatalogPaper.fetched_at.desc())
            .limit(40)
        )
        for cp in (await db.execute(recent_stmt)).scalars().all():
            by_id.setdefault(cp.id, cp)
    else:
        core_stmt = _apply_exclusion(
            select(PublicCatalogPaper)
            .where(PublicCatalogPaper.pool_track == "core")
            .order_by(PublicCatalogPaper.fetched_at.desc())
            .limit(80)
        )
        horizon_stmt = _apply_exclusion(
            select(PublicCatalogPaper)
            .where(PublicCatalogPaper.pool_track == "horizon")
            .order_by(PublicCatalogPaper.fetched_at.desc())
            .limit(120)
        )
        for cp in (await db.execute(core_stmt)).scalars().all():
            by_id[cp.id] = cp
        for cp in (await db.execute(horizon_stmt)).scalars().all():
            by_id.setdefault(cp.id, cp)

    if len(by_id) < 3:
        fallback_stmt = _apply_exclusion(
            select(PublicCatalogPaper)
            .order_by(PublicCatalogPaper.fetched_at.desc())
            .limit(40)
        )
        for cp in (await db.execute(fallback_stmt)).scalars().all():
            by_id.setdefault(cp.id, cp)

    return list(by_id.values())


async def generate_daily_recommendations_for_user(
    db: AsyncSession,
    user_id: str,
    *,
    rec_date: date | None = None,
    force_refresh: bool = False,
    progress_cb=None,
) -> list[DailyRecommendation]:
    today = rec_date or date.today()
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(user_id=user_id)
        db.add(profile)
        await db.commit()
        await db.refresh(profile)

    existing_today = list(
        (
            await db.execute(
                select(DailyRecommendation)
                .where(DailyRecommendation.user_id == user_id, DailyRecommendation.rec_date == today)
                .order_by(DailyRecommendation.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    if existing_today and not force_refresh:
        return await get_active_recommendations_for_user(db, user_id, today)

    prefs = get_effective_model_prefs(profile)

    # Exclude ALL catalog items previously recommended, saved, dismissed, or pending across all dates
    excluded_cat_ids = set(
        (
            await db.execute(
                select(DailyRecommendation.catalog_paper_id).where(
                    DailyRecommendation.user_id == user_id,
                )
            )
        )
        .scalars()
        .all()
    )
    seen_fingerprints = _new_fingerprint_sets()
    if excluded_cat_ids:
        seen_catalog_rows = (
            await db.execute(
                select(PublicCatalogPaper).where(PublicCatalogPaper.id.in_(excluded_cat_ids))
            )
        ).scalars().all()
        for seen_cp in seen_catalog_rows:
            _add_catalog_fingerprints(seen_cp, seen_fingerprints)

    library_index = await build_user_library_index(db, user_id)

    total_count = max(1, min(5, int(profile.daily_rec_count or 5)))
    ratio = max(0.0, min(1.0, float(profile.cross_domain_ratio if profile.cross_domain_ratio is not None else 0.3)))
    cross_count = round(total_count * ratio)
    if ratio > 0.0 and total_count >= 2 and cross_count == 0:
        cross_count = 1
    if ratio < 1.0 and total_count >= 2 and cross_count >= total_count:
        cross_count = total_count - 1
    core_count = max(0, total_count - cross_count)

    ws_contexts = await list_workspace_contexts(db, user_id, active_only=True)
    ws_hint = " ".join(
        f"{c.project_name} {' '.join(c.active_topics or [])} {c.current_challenges_md}"
        for c in ws_contexts[:3]
    ).strip()

    src_cfg = load_discovery_source_config()
    allowed_cats = [
        k for k, v in (src_cfg.get("enabled_categories") or {}).items() if v
    ]
    max_tier = int(src_cfg.get("min_credibility_tier", 4))

    seeds, dom_m, str_m = await _resolve_user_seed_vectors(
        db, user_id, profile, prefs, workspace_hint=ws_hint
    )
    raw_pool = await _fetch_catalog_candidates_indexed(
        db,
        seeds=seeds,
        dom_model=dom_m,
        str_model=str_m,
        excluded_cat_ids=excluded_cat_ids,
        allowed_categories=allowed_cats or None,
        max_tier=max_tier,
    )
    # Strict dedup: filter out any candidate already in user's library or matching seen article fingerprints
    pool: list[PublicCatalogPaper] = []
    batch_fp = _new_fingerprint_sets()
    for cp in raw_pool:
        if cp.id in excluded_cat_ids:
            continue
        if match_catalog_in_library_index(cp, library_index) is not None:
            continue
        if _matches_fingerprint_sets(cp, seen_fingerprints) or _matches_fingerprint_sets(cp, batch_fp):
            continue
        _add_catalog_fingerprints(cp, batch_fp)
        pool.append(cp)

    if not pool:
        return await get_active_recommendations_for_user(db, user_id, today)

    # Stage 1 (Cheap Funnel): Batch-embed domain vectors only (0 LLM skeleton calls) to pick a top shortlist
    if progress_cb:
        progress_cb(
            "stage1_domain_filter",
            f"階段一：正在對 {len(pool)} 篇候選計算領域向量並粗篩精選名單...",
            46,
            0,
            len(pool),
        )
    await embed_catalog_domains_only(db, pool[:40], prefs=prefs, user_id=user_id)
    stage1_scored = [
        _score_candidate_against_seeds(cp, seeds, profile, workspace_hint=ws_hint)
        for cp in pool
    ]

    shortlist_cap = min(len(pool), max(total_count + 3, 8))
    cross_quota = min(shortlist_cap, max(4, cross_count + 2)) if cross_count > 0 else 0
    core_quota = max(2, shortlist_cap - cross_quota) if core_count > 0 else 0

    shortlist: list[PublicCatalogPaper] = []
    shortlist_ids: set[str] = set()
    stage1_discs: set[str] = set()

    s1_cross = sorted(
        [s for s in stage1_scored if s["is_cross_discipline"] or s["catalog"].pool_track == "horizon"],
        key=lambda x: -(x["isomorphic_score"] + (0.2 if x["catalog"].core_tension else 0.0)),
    )
    for cand in s1_cross:
        if len(shortlist) >= cross_quota:
            break
        disc = _norm_discipline(cand["catalog"].primary_discipline)
        if disc not in stage1_discs:
            shortlist.append(cand["catalog"])
            shortlist_ids.add(cand["catalog"].id)
            stage1_discs.add(disc)
    for cand in s1_cross:
        if len(shortlist) >= cross_quota:
            break
        if cand["catalog"].id not in shortlist_ids:
            shortlist.append(cand["catalog"])
            shortlist_ids.add(cand["catalog"].id)

    s1_core = sorted(
        [
            s
            for s in stage1_scored
            if s["catalog"].id not in shortlist_ids
            and (not s["is_cross_discipline"] or s["catalog"].pool_track == "core")
        ],
        key=lambda x: -x["core_score"],
    )
    core_added = 0
    for cand in s1_core:
        if core_added >= core_quota or len(shortlist) >= shortlist_cap:
            break
        shortlist.append(cand["catalog"])
        shortlist_ids.add(cand["catalog"].id)
        core_added += 1

    for cand in sorted(stage1_scored, key=lambda x: -x["isomorphic_score"]):
        if len(shortlist) >= shortlist_cap:
            break
        if cand["catalog"].id not in shortlist_ids:
            shortlist.append(cand["catalog"])
            shortlist_ids.add(cand["catalog"].id)

    # Stage 2 (Targeted LLM Skeleton + Structure Embedding on shortlist only)
    await embed_catalog_papers(
        db, shortlist, prefs=prefs, user_id=user_id, progress_cb=progress_cb
    )

    # Stage 3: Final exact scoring on shortlisted candidates
    scored = [
        _score_candidate_against_seeds(cp, seeds, profile, workspace_hint=ws_hint)
        for cp in shortlist
    ]

    # Select Cross-Domain Isomorphic candidates (encourage multi-discipline diversity)
    cross_candidates = sorted(
        [s for s in scored if s["is_cross_discipline"] or s["catalog"].pool_track == "horizon"],
        key=lambda x: -x["isomorphic_score"],
    )
    selected_cross: list[dict[str, Any]] = []
    used_cat_ids: set[str] = set()
    used_disciplines: set[str] = set()

    # Pass 1: pick highest-scoring from distinct disciplines first
    for cand in cross_candidates:
        if len(selected_cross) >= cross_count:
            break
        disc = _norm_discipline(cand["catalog"].primary_discipline)
        if disc not in used_disciplines:
            selected_cross.append({**cand, "track_type": "cross_domain_isomorphic"})
            used_cat_ids.add(cand["catalog"].id)
            used_disciplines.add(disc)

    # Pass 2: fill remaining cross slots if needed
    for cand in cross_candidates:
        if len(selected_cross) >= cross_count:
            break
        if cand["catalog"].id not in used_cat_ids:
            selected_cross.append({**cand, "track_type": "cross_domain_isomorphic"})
            used_cat_ids.add(cand["catalog"].id)

    # Select Core Deep-Dive candidates
    core_candidates = sorted(
        [
            s
            for s in scored
            if s["catalog"].id not in used_cat_ids
            and (not s["is_cross_discipline"] or s["catalog"].pool_track == "core")
        ],
        key=lambda x: -x["core_score"],
    )
    selected_core: list[dict[str, Any]] = []
    for cand in core_candidates:
        if len(selected_core) >= core_count:
            break
        selected_core.append({**cand, "track_type": "core_deep_dive"})
        used_cat_ids.add(cand["catalog"].id)

    # Fill any shortfall from remaining pool while preserving natural cross/core track identity
    if len(selected_core) + len(selected_cross) < total_count:
        for cand in sorted(scored, key=lambda x: -x["core_score"]):
            if len(selected_core) + len(selected_cross) >= total_count:
                break
            if cand["catalog"].id not in used_cat_ids:
                if cand["is_cross_discipline"] or cand["catalog"].pool_track == "horizon":
                    selected_cross.append({**cand, "track_type": "cross_domain_isomorphic"})
                else:
                    selected_core.append({**cand, "track_type": "core_deep_dive"})
                used_cat_ids.add(cand["catalog"].id)

    combined = selected_core + selected_cross
    if not combined:
        return await get_active_recommendations_for_user(db, user_id, today)

    # LLM verification & plain-language reason card generation
    if progress_cb:
        progress_cb(
            "stage3_rerank",
            f"階段三：正在為最終 {len(combined)} 篇推薦進行同構驗證與撰寫白話橋樑卡...",
            92,
            len(combined),
            len(combined),
        )
    lang = resolve_user_lang(profile)
    llm_cards: dict[str, dict[str, Any]] = {}
    try:
        seed_digest = "\n".join(f"- 《{s['title']}》({s['discipline']})" for s in seeds[:4])
        cand_digest = "\n".join(
            f"- catalog_id={item['catalog'].id} | track={item['track_type']} | "
            f"discipline={item['catalog'].primary_discipline} | title=《{item['catalog'].title}》 | "
            f"matched_seed=《{item['matched_seed']['title']}》 | "
            f"core_tension={item['catalog'].core_tension or item['catalog'].abstract[:250]} | "
            f"mechanism={item['catalog'].mechanism_pattern}"
            for item in combined
        )
        ws_block = format_active_workspace_context(ws_contexts, lang=lang)
        user_ctx_full = _build_user_context_str(profile) + (f"\n{ws_block}" if ws_block else "")
        prompt = build_isomorphic_rerank_prompt(
            user_context=user_ctx_full,
            seed_digest=seed_digest,
            candidates_digest=cand_digest,
            lang=lang,
        )
        res = await model_router.complete(
            task_type="macro_overview",
            prompt=prompt,
            system_prompt=get_rerank_system_prompt(lang),
            prefs=prefs,
            response_schema=RerankBatchSchema.model_json_schema(),
            db=db,
            user_id=user_id,
        )
        raw = res.text.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        parsed = json.loads(raw)
        for it in parsed.get("items", []):
            cid = str(it.get("catalog_id") or "")
            if cid:
                llm_cards[cid] = it
    except ModelConfigError as exc:
        logger.info("LLM rerank skipped (no key), using skeleton fallback: %s", exc)
    except Exception as exc:
        logger.warning("LLM rerank fallback triggered: %s", exc)

    # Preserve all existing undismissed recommendations across refreshes & dates; only append unseen cards
    batch_recommended_at = utcnow()
    created_recs: list[DailyRecommendation] = []
    min_keep = min(len(combined), max(2, (total_count + 1) // 2))
    remaining_candidates = len(combined)
    for item in combined:
        remaining_candidates -= 1
        cp: PublicCatalogPaper = item["catalog"]
        if cp.id in excluded_cat_ids:
            continue
        seed = item["matched_seed"]
        card = llm_cards.get(cp.id, {})
        track = item["track_type"]

        # Skip explicit LLM false-positive rejection only if enough candidates remain to meet min_keep
        if (
            card.get("is_valid_match") is False
            and (len(created_recs) + remaining_candidates) >= min_keep
        ):
            continue

        matched_title = card.get("matched_paper_title") or seed["title"]
        if track == "cross_domain_isomorphic":
            bridge_label = (
                card.get("bridge_label")
                or f"🌉 跨領域橋樑：來自《{cp.primary_discipline}》→ 呼應你關注的《{matched_title}》"
            )
        else:
            bridge_label = (
                card.get("bridge_label")
                or f"🎯 核心深耕：{cp.primary_discipline} 前沿延伸"
            )

        plain_reason = {
            "bridge_label": bridge_label,
            "common_tension": card.get("common_tension")
            or cp.core_tension
            or "兩者都在有限資訊與資源下追求系統穩定與效率平衡。",
            "new_perspective": card.get("new_perspective")
            or cp.abstract_analogy
            or cp.mechanism_pattern
            or cp.abstract[:240],
            "core_breakthrough": card.get("core_breakthrough")
            or cp.mechanism_pattern
            or cp.abstract[:220],
            "matched_paper_title": matched_title,
            "source_discipline": cp.primary_discipline,
            "target_discipline": seed["discipline"],
        }

        rec = DailyRecommendation(
            user_id=user_id,
            rec_date=today,
            catalog_paper_id=cp.id,
            track_type=track,
            matched_user_paper_id=seed["paper_id"],
            isomorphic_score=item["isomorphic_score"],
            domain_sim=item["domain_sim"],
            structure_sim=item["structure_sim"],
            plain_reason_json=plain_reason,
            feedback_status="pending",
            created_at=batch_recommended_at,
        )
        db.add(rec)
        created_recs.append(rec)

    await db.commit()
    for rec in created_recs:
        await db.refresh(rec)

    return await get_active_recommendations_for_user(db, user_id, today)


async def generate_catalog_preview(
    db: AsyncSession,
    user_id: str,
    rec: DailyRecommendation,
) -> dict[str, Any]:
    """Generate and cache macro preview for a recommendation card without importing into papers."""
    cp = (
        await db.execute(select(PublicCatalogPaper).where(PublicCatalogPaper.id == rec.catalog_paper_id))
    ).scalar_one()
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    lang = resolve_user_lang(profile)
    use_en = is_english(lang)
    if rec.preview_json and (rec.preview_json.get("_lang") or "zh-TW") == lang:
        return rec.preview_json

    prefs = get_effective_model_prefs(profile)

    preview_data: dict[str, Any]
    model_used = "skeleton/fallback"
    ws_contexts = await list_workspace_contexts(db, user_id, active_only=True)
    ws_block = format_active_workspace_context(ws_contexts, lang=lang)
    user_ctx_full = _build_user_context_str(profile) + (f"\n{ws_block}" if ws_block else "")
    try:
        prompt = build_catalog_preview_prompt(
            user_context=user_ctx_full,
            title=cp.title,
            discipline=cp.primary_discipline,
            abstract=cp.abstract,
            core_tension=cp.core_tension,
            mechanism_pattern=cp.mechanism_pattern,
            lang=lang,
        )
        res = await model_router.complete(
            task_type="macro_overview",
            prompt=prompt,
            system_prompt=get_catalog_preview_system_prompt(lang),
            prefs=prefs,
            response_schema=CatalogPreviewSchema.model_json_schema(),
            db=db,
            user_id=user_id,
        )
        raw = res.text.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        parsed = json.loads(raw)
        preview_data = {
            "one_line_hook": str(parsed.get("one_line_hook") or ""),
            "pain_point_story": str(parsed.get("pain_point_story") or ""),
            "core_trick": str(parsed.get("core_trick") or ""),
            "familiar_analogy": str(parsed.get("familiar_analogy") or ""),
            "worth_deep_reading_for": str(parsed.get("worth_deep_reading_for") or ""),
            "model_used": f"{res.provider}/{res.model}",
            "_lang": lang,
        }
    except ModelConfigError:
        preview_data = {
            "one_line_hook": cp.core_tension or cp.title,
            "pain_point_story": cp.abstract[:320]
            or (
                "This paper addresses a structural bottleneck across domains."
                if use_en
                else "這篇論文探討一個跨領域結構性瓶頸。"
            ),
            "core_trick": cp.mechanism_pattern
            or (
                "Reorganizes system dynamics using a transferable mechanism."
                if use_en
                else "以去領域化機制重組系統動態。"
            ),
            "familiar_analogy": cp.abstract_analogy or (rec.plain_reason_json or {}).get("new_perspective", ""),
            "worth_deep_reading_for": cp.constraints_and_tradeoffs
            or (
                "Helpful for researchers seeking structural inspiration from other fields."
                if use_en
                else "適合希望從跨領域解法獲得架構靈感的研究者。"
            ),
            "model_used": model_used,
            "_lang": lang,
        }
    except Exception as exc:
        logger.warning("Preview generation fallback for rec %s: %s", rec.id, exc)
        preview_data = {
            "one_line_hook": cp.core_tension or cp.title,
            "pain_point_story": cp.abstract[:320],
            "core_trick": cp.mechanism_pattern or "",
            "familiar_analogy": cp.abstract_analogy or "",
            "worth_deep_reading_for": cp.constraints_and_tradeoffs or "",
            "model_used": model_used,
        }

    rec.preview_json = preview_data
    await db.commit()
    await db.refresh(rec)
    return preview_data


async def _create_abstract_fallback_paper(
    db: AsyncSession,
    *,
    user_id: str,
    cp: PublicCatalogPaper,
    fallback_note: str,
) -> Paper:
    paper = Paper(
        user_id=user_id,
        source_type=cp.source_type,
        external_id=cp.external_id,
        source_url=cp.source_url,
        title=cp.title[:500],
        authors=cp.authors or [],
        abstract=cp.abstract or "",
        published_year=cp.published_year,
        venue=cp.venue or "",
        primary_discipline=cp.primary_discipline or "General",
        lifecycle_stage="stardust",
        source_origin="system_recommended",
        pdf_storage_key=None,
        parse_status="ready",
        parse_error=fallback_note,
    )
    db.add(paper)
    await db.flush()

    blocks = [
        PaperBlock(
            paper_id=paper.id,
            block_index=0,
            block_type="heading",
            section_path="Abstract",
            page_number=1,
            content_md=f"# {cp.title}",
        ),
        PaperBlock(
            paper_id=paper.id,
            block_index=1,
            block_type="paragraph",
            section_path="Abstract",
            page_number=1,
            content_md=cp.abstract or cp.title,
        ),
        PaperBlock(
            paper_id=paper.id,
            block_index=2,
            block_type="paragraph",
            section_path="Source Note",
            page_number=1,
            content_md=f"> ℹ️ {fallback_note}（來源連結：{cp.source_url}）",
        ),
    ]
    for blk in blocks:
        db.add(blk)

    await db.commit()
    await db.refresh(paper)
    return paper


async def save_catalog_paper_to_library(
    db: AsyncSession,
    *,
    user_id: str,
    cp: PublicCatalogPaper,
    source_origin: str = "system_recommended",
) -> Paper:
    """Save a PublicCatalogPaper into user's library (stardust), reusing skeleton & compatible vectors."""
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    prefs = get_effective_model_prefs(profile)

    existing = await find_existing_user_paper_for_catalog(db, user_id=user_id, cp=cp)
    if existing:
        return existing

    paper: Paper | None = None
    fallback_note = ""
    if cp.pdf_url:
        try:
            async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
                resp = await client.get(cp.pdf_url)
            if resp.status_code == 200 and resp.content[:5] == b"%PDF-":
                paper = await import_pdf_bytes(
                    db,
                    user_id=user_id,
                    pdf_bytes=resp.content,
                    filename=f"{cp.external_id.replace(':', '_')}.pdf",
                    source_type=cp.source_type,
                    external_id=cp.external_id,
                    source_url=cp.source_url,
                    override_meta={
                        "title": cp.title,
                        "authors": cp.authors,
                        "abstract": cp.abstract,
                        "published_year": cp.published_year,
                        "venue": cp.venue,
                        "primary_discipline": cp.primary_discipline,
                    },
                )
                paper.source_origin = source_origin
            else:
                fallback_note = (
                    f"外部來源未提供公開免費全文 PDF（HTTP {resp.status_code}），"
                    "系統已保留論文摘要與骨架，你仍可進行 15 秒宏觀解析與降維追問。"
                )
        except Exception as exc:
            logger.info("OA PDF download fallback for %s: %s", cp.external_id, exc)
            fallback_note = (
                "目前無法直接抓取外部全文 PDF（可能受限於出版商存取權限），"
                "系統已保留論文摘要與骨架，你仍可進行宏觀解析與類比追問。"
            )
    elif (
        cp.source_url
        and is_safe_public_url(cp.source_url)
        and (
            cp.source_category in ("curated_rss", "web_search", "preprint_encyclopedia")
            or cp.source_type in ("rss", "web_search", "wikipedia", "doaj")
        )
    ):
        try:
            async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
                resp = await client.get(cp.source_url)
            ctype = str(resp.headers.get("content-type") or "").lower()
            if resp.status_code == 200 and ("html" in ctype or not ctype):
                extracted = extract_html_content(
                    resp.text, cp.source_url, cp.primary_discipline or "General"
                )
                extracted.external_id = cp.external_id
                extracted.source_type = cp.source_type
                if cp.venue:
                    extracted.venue = cp.venue
                if cp.authors and not extracted.authors:
                    extracted.authors = list(cp.authors)
                if cp.abstract and len(extracted.abstract) < 80:
                    extracted.abstract = cp.abstract
                paper = await _save_extracted_web_content(db, user_id=user_id, extracted=extracted)
                paper.source_origin = source_origin
            else:
                fallback_note = (
                    f"外部來源頁面回傳狀態碼 HTTP {resp.status_code}，無法抓取完整正文，"
                    "系統已保留摘要與去領域骨架供快速研讀。"
                )
        except Exception as exc:
            logger.info("Web article fetch fallback for %s: %s", cp.external_id, exc)
            fallback_note = (
                "目標網站暫時無法擷取完整正文（可能受限於動態載入或存取權限），"
                "系統已保留文章摘要與骨架，你仍可進行宏觀解析與類比追問。"
            )
    else:
        fallback_note = (
            "此外部來源條目未附帶公開免費全文連結，"
            "系統已保留完整摘要與去領域骨架供快速研讀。"
        )

    if paper is None:
        paper = await _create_abstract_fallback_paper(
            db, user_id=user_id, cp=cp, fallback_note=fallback_note
        )
        paper.source_origin = source_origin

    # Copy precomputed skeleton from PublicCatalogPaper to PaperSkeleton (save LLM tokens!)
    existing_skel = (
        await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id == paper.id))
    ).scalar_one_or_none()
    if not existing_skel and cp.core_tension.strip():
        db.add(
            PaperSkeleton(
                paper_id=paper.id,
                core_tension=cp.core_tension,
                mechanism_pattern=cp.mechanism_pattern,
                constraints_and_tradeoffs=cp.constraints_and_tradeoffs,
                abstract_analogy=cp.abstract_analogy,
                keywords_de_domainized=cp.keywords_de_domainized or [],
            )
        )

    # Copy dual embeddings ONLY if each model key matches the user's configured model
    user_dom_model = get_configured_model_key(prefs, "embedding_domain")
    user_str_model = get_configured_model_key(prefs, "embedding_structure")
    cp_dom_vec = to_float_list(cp.domain_embedding)
    cp_str_vec = to_float_list(cp.structure_embedding)
    if cp_dom_vec and cp.domain_embedding_model == user_dom_model:
        paper.domain_embedding = cp_dom_vec
        paper.domain_embedding_model = cp.domain_embedding_model
    if cp_str_vec and cp.structure_embedding_model == user_str_model:
        paper.structure_embedding = cp_str_vec
        paper.structure_embedding_model = cp.structure_embedding_model

    await db.commit()
    await db.refresh(paper)

    # Backfill any missing/incompatible embedding spaces cleanly (never raises on missing key)
    if not to_float_list(paper.domain_embedding) or not to_float_list(paper.structure_embedding):
        await embed_user_paper(db, paper, profile, spaces=("domain", "structure"), force=False)

    return paper


async def save_recommendation_to_library(
    db: AsyncSession,
    *,
    user_id: str,
    rec: DailyRecommendation,
) -> Paper:
    """Save recommended catalog paper into user's library (stardust), reusing skeleton & compatible vectors."""
    cp = (
        await db.execute(select(PublicCatalogPaper).where(PublicCatalogPaper.id == rec.catalog_paper_id))
    ).scalar_one()
    paper = await save_catalog_paper_to_library(db, user_id=user_id, cp=cp)
    rec.saved_paper_id = paper.id
    await db.commit()
    await db.refresh(paper)
    return paper
