import asyncio
import json
import logging
import random
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from pydantic import BaseModel
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.model_router import ModelConfigError, model_router
from app.models.discovery import DailyRecommendation, PublicCatalogPaper
from app.models.user import UserProfile
from app.prompts.phase2_prompts import (
    COLLECTOR_QUERY_PLAN_SYSTEM_PROMPT,
    build_collector_query_plan_prompt,
)

logger = logging.getLogger(__name__)

# Expanded diverse fallback pool used when LLM is unavailable (no API key yet)
HORIZON_DISCIPLINES: list[dict[str, str]] = [
    {"discipline": "Ecology & Swarm Systems", "query": "swarm foraging self-organization"},
    {"discipline": "Complex Systems & Statistical Physics", "query": "complex networks phase transition"},
    {"discipline": "Economics & Mechanism Design", "query": "mechanism design auction pricing"},
    {"discipline": "Neuroscience & Biological Control", "query": "predictive coding neural plasticity"},
    {"discipline": "Materials Physics & Thermodynamics", "query": "dissipative self-assembly materials"},
    {"discipline": "Operations Research & Control Theory", "query": "distributed feedback control scheduling"},
    {"discipline": "Evolutionary Biology & Immunology", "query": "immune network clonal selection"},
    {"discipline": "Fluid Mechanics & Turbulence", "query": "vortex dynamics energy cascade"},
    {"discipline": "Urban Science & Spatial Geography", "query": "urban scaling mobility networks"},
    {"discipline": "Epidemiology & Contagion Dynamics", "query": "network epidemic threshold intervention"},
    {"discipline": "Behavioral Psychology & Decision Science", "query": "bounded rationality heuristics"},
    {"discipline": "Acoustic Metamaterials & Photonics", "query": "waveguide topological metamaterial"},
    {"discipline": "Linguistics & Information Theory", "query": "zipf law information compression"},
    {"discipline": "Supply Chain & Resilience Engineering", "query": "cascading failure supply network"},
    {"discipline": "Geophysics & Earthquake Dynamics", "query": "self-organized criticality seismic"},
    {"discipline": "Bioinformatics & Metabolic Networks", "query": "metabolic flux robustness"},
    {"discipline": "Game Theory & Institutional Design", "query": "evolutionary game cooperation norms"},
    {"discipline": "Music Theory & Auditory Perception", "query": "harmonic entropy auditory stream"},
]

# Map Chinese Onboarding preset labels to concise English search terms for arXiv / OpenAlex
DISCIPLINE_QUERY_MAP: dict[str, str] = {
    "數學": "mathematics optimization",
    "物理": "physics dynamics",
    "化學": "chemistry molecular",
    "生物": "biology evolution",
    "醫學": "medicine clinical",
    "統計學": "statistical inference",
    "人工智慧": "artificial intelligence",
    "教育": "education learning",
    "哲學": "philosophy epistemology",
    "商學與管理": "management organization",
    "資訊工程": "distributed systems",
    "經濟學": "economics game theory",
    "心理學": "cognitive psychology",
    "政治學": "political governance",
    "文學": "literature computational",
    "歷史": "historical dynamics",
    "社會學": "social networks",
    "藝術與設計": "generative design",
    "音樂": "music acoustics",
    "語言學": "linguistics semantics",
    "地理學": "spatial geography",
    "環境科學": "climate ecology",
    "法律": "legal regulation",
    "天文學": "astrophysics cosmology",
}


class HorizonTopicPlan(BaseModel):
    discipline: str
    query: str


class MultilingualQueryPlan(BaseModel):
    language: str
    discipline: str
    query: str


class CollectorQueryPlanSchema(BaseModel):
    core_queries: list[str]
    horizon_topics: list[HorizonTopicPlan]
    english_broader_queries: list[str]
    multilingual_openalex_queries: list[MultilingualQueryPlan]


def _to_search_query(seed: str) -> str:
    s = seed.strip()
    if s in DISCIPLINE_QUERY_MAP:
        return DISCIPLINE_QUERY_MAP[s]
    ascii_words = re.findall(r"[a-zA-Z0-9-]{2,}", s)
    if ascii_words:
        return " ".join(ascii_words[:4])
    return s


def _reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str:
    if not inverted_index or not isinstance(inverted_index, dict):
        return ""
    pos_word: list[tuple[int, str]] = []
    for word, positions in inverted_index.items():
        if not isinstance(positions, list):
            continue
        for pos in positions:
            pos_word.append((int(pos), word))
    if not pos_word:
        return ""
    pos_word.sort(key=lambda x: x[0])
    return " ".join(w for _, w in pos_word)


async def fetch_openalex_works(
    query: str,
    discipline_label: str,
    *,
    pool_track: str = "horizon",
    per_page: int = 8,
    days_back: int = 365,
) -> list[dict[str, Any]]:
    since_date = (datetime.now(timezone.utc) - timedelta(days=days_back)).strftime("%Y-%m-%d")
    params: dict[str, Any] = {
        "search": query,
        "filter": f"from_publication_date:{since_date},has_abstract:true,type:article",
        "sort": "cited_by_count:desc",
        "per-page": min(max(1, per_page), 25),
    }
    if settings.OPENALEX_API_EMAIL:
        params["mailto"] = settings.OPENALEX_API_EMAIL

    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        resp = await client.get("https://api.openalex.org/works", params=params)
        resp.raise_for_status()
        data = resp.json()

    items: list[dict[str, Any]] = []
    for work in data.get("results", []):
        raw_id = str(work.get("id") or "").strip()
        short_id = raw_id.rstrip("/").split("/")[-1]
        if not short_id:
            continue
        title = re.sub(r"\s+", " ", str(work.get("title") or "")).strip()
        abstract = _reconstruct_openalex_abstract(work.get("abstract_inverted_index"))
        if not title or len(abstract) < 40:
            continue

        authors = []
        for auth in work.get("authorships", [])[:12]:
            name = (auth.get("author") or {}).get("display_name")
            if name:
                authors.append(str(name))

        doi = work.get("doi")
        if isinstance(doi, str):
            doi_clean = doi.replace("https://doi.org/", "").strip()
        else:
            doi_clean = None

        oa = work.get("open_access") or {}
        best_loc = work.get("best_oa_location") or {}
        primary_loc = work.get("primary_location") or {}
        pdf_url = best_loc.get("pdf_url") or oa.get("oa_url")
        source_url = (
            primary_loc.get("landing_page_url")
            or work.get("doi")
            or raw_id
        )
        venue = ((primary_loc.get("source") or {}).get("display_name")) or "OpenAlex"
        year = work.get("publication_year")
        primary_topic = ((work.get("primary_topic") or {}).get("display_name")) or discipline_label

        items.append(
            {
                "source_type": "openalex",
                "external_id": f"openalex:{short_id}",
                "doi": doi_clean[:160] if doi_clean else None,
                "source_url": str(source_url or raw_id),
                "pdf_url": str(pdf_url) if pdf_url else None,
                "title": title[:500],
                "authors": authors,
                "abstract": abstract,
                "published_year": int(year) if isinstance(year, int) else None,
                "venue": str(venue)[:250],
                "primary_discipline": str(primary_topic or discipline_label)[:120],
                "pool_track": pool_track,
                "citation_count": int(work.get("cited_by_count") or 0),
            }
        )
    return items


async def fetch_arxiv_recent(
    query: str,
    *,
    discipline_label: str = "Computer Science",
    pool_track: str = "core",
    max_results: int = 8,
) -> list[dict[str, Any]]:
    clean_q = re.sub(r"[^\w\s-]", " ", query).strip()
    terms = [t for t in clean_q.split() if len(t) >= 2][:4]
    if not terms:
        terms = ["distributed", "systems"]
    search_expr = " AND ".join(f"all:{t}" for t in terms)
    params = {
        "search_query": search_expr,
        "start": 0,
        "max_results": min(max(1, max_results), 25),
        "sortBy": "submittedDate",
        "sortOrder": "descending",
    }
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        resp = await client.get("https://export.arxiv.org/api/query", params=params)
        resp.raise_for_status()

    root = ET.fromstring(resp.text)
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    items: list[dict[str, Any]] = []
    for entry in root.findall("atom:entry", ns):
        entry_id = (entry.findtext("atom:id", default="", namespaces=ns) or "").strip()
        arxiv_id_m = re.search(r"(\d{4}\.\d{4,5}(?:v\d+)?)", entry_id)
        if not arxiv_id_m:
            continue
        raw_aid = arxiv_id_m.group(1)
        clean_aid = re.sub(r"v\d+$", "", raw_aid)
        title = re.sub(
            r"\s+", " ", entry.findtext("atom:title", default="", namespaces=ns) or ""
        ).strip()
        summary = re.sub(
            r"\s+", " ", entry.findtext("atom:summary", default="", namespaces=ns) or ""
        ).strip()
        if not title or len(summary) < 40:
            continue
        authors = [
            (a.findtext("atom:name", default="", namespaces=ns) or "").strip()
            for a in entry.findall("atom:author", ns)
        ]
        published = entry.findtext("atom:published", default="", namespaces=ns) or ""
        year = int(published[:4]) if len(published) >= 4 and published[:4].isdigit() else None
        cat_el = entry.find("atom:category", ns)
        cat_term = cat_el.attrib.get("term", discipline_label) if cat_el is not None else discipline_label

        items.append(
            {
                "source_type": "arxiv",
                "external_id": f"arxiv:{clean_aid}",
                "doi": None,
                "source_url": f"https://arxiv.org/abs/{clean_aid}",
                "pdf_url": f"https://arxiv.org/pdf/{clean_aid}.pdf",
                "title": title[:500],
                "authors": [a for a in authors if a],
                "abstract": summary,
                "published_year": year,
                "venue": "arXiv",
                "primary_discipline": str(cat_term or discipline_label)[:120],
                "pool_track": pool_track,
                "citation_count": 0,
            }
        )
    return items


async def prune_stale_catalog_papers(
    db: AsyncSession,
    *,
    max_entries: int = 10_000,
) -> int:
    """When catalog exceeds max_entries, prune oldest unused entries while protecting active/saved ones."""
    total = int((await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0)
    if total <= max_entries:
        return 0

    excess = total - max_entries
    recent_cutoff = datetime.now(timezone.utc).date() - timedelta(days=14)
    protected_subq = select(DailyRecommendation.catalog_paper_id).where(
        or_(
            DailyRecommendation.feedback_status.in_(("accepted", "saved")),
            DailyRecommendation.rec_date >= recent_cutoff,
        )
    )
    stale_ids = list(
        (
            await db.execute(
                select(PublicCatalogPaper.id)
                .where(PublicCatalogPaper.id.not_in(protected_subq))
                .order_by(PublicCatalogPaper.fetched_at.asc(), PublicCatalogPaper.citation_count.asc())
                .limit(excess)
            )
        )
        .scalars()
        .all()
    )
    if not stale_ids:
        return 0

    await db.execute(
        delete(PublicCatalogPaper).where(PublicCatalogPaper.id.in_(stale_ids))
    )
    await db.commit()
    return len(stale_ids)


async def _upsert_catalog_items(
    db: AsyncSession, candidates: list[dict[str, Any]]
) -> list[PublicCatalogPaper]:
    inserted: list[PublicCatalogPaper] = []
    seen_ext: set[str] = set()
    for item in candidates:
        ext_id = item["external_id"]
        if ext_id in seen_ext:
            continue
        seen_ext.add(ext_id)

        conditions = [PublicCatalogPaper.external_id == ext_id]
        if item.get("doi"):
            conditions.append(PublicCatalogPaper.doi == item["doi"])
        existing = (
            await db.execute(select(PublicCatalogPaper).where(or_(*conditions)).limit(1))
        ).scalar_one_or_none()
        if existing:
            continue

        row = PublicCatalogPaper(
            source_type=item["source_type"],
            external_id=ext_id,
            doi=item.get("doi"),
            source_url=item.get("source_url", ""),
            pdf_url=item.get("pdf_url"),
            title=item["title"],
            authors=item.get("authors", []),
            abstract=item.get("abstract", ""),
            published_year=item.get("published_year"),
            venue=item.get("venue", ""),
            primary_discipline=item.get("primary_discipline", "General"),
            pool_track=item.get("pool_track", "horizon"),
            citation_count=item.get("citation_count", 0),
        )
        db.add(row)
        inserted.append(row)

    if inserted:
        await db.commit()
        for row in inserted:
            await db.refresh(row)
    return inserted


def _interleave_lists(groups: list[list[dict[str, Any]]], limit: int) -> list[dict[str, Any]]:
    """Round-robin interleave unique items across groups so small limits stay discipline-diverse."""
    out: list[dict[str, Any]] = []
    seen_ext: set[str] = set()
    idx = 0
    while len(out) < limit:
        added_any = False
        for grp in groups:
            if idx < len(grp):
                item = grp[idx]
                ext_id = item.get("external_id", "")
                if ext_id not in seen_ext:
                    seen_ext.add(ext_id)
                    out.append(item)
                    if len(out) >= limit:
                        break
                added_any = True
        if not added_any:
            break
        idx += 1
    return out


async def _plan_collector_queries(
    db: AsyncSession | None,
    *,
    sampled_core_seeds: list[str],
    all_interest_domains: list[str],
    prefs: dict | None = None,
    user_id: str | None = None,
) -> dict[str, Any]:
    """Single lightweight LLM call to translate core seeds, generate 6 random cross-domain topics,
    and prepare English-broader + multilingual OpenAlex fallback queries (with deterministic fallback)."""
    fallback_core = [_to_search_query(s) for s in sampled_core_seeds]
    interest_low = " ".join(all_interest_domains).lower()
    eligible_horizon = [
        h
        for h in HORIZON_DISCIPLINES
        if h["discipline"].lower() not in interest_low
        and _to_search_query(h["discipline"]).lower() not in interest_low
    ]
    if len(eligible_horizon) < 6:
        eligible_horizon = list(HORIZON_DISCIPLINES)
    fallback_horizon = random.sample(eligible_horizon, min(6, len(eligible_horizon)))

    plan: dict[str, Any] = {
        "core_pairs": list(zip(sampled_core_seeds, fallback_core)),
        "horizon_topics": fallback_horizon,
        "english_broader": [
            "complex adaptive systems",
            "self-organization resilience",
            "decentralized optimization",
        ],
        "multilingual_openalex": [
            {"language": "ja", "discipline": "Systems & Control (JA)", "query": "自己組織化 制御"},
            {"language": "de", "discipline": "Complex Systems (DE)", "query": "Selbstorganisation Komplexität"},
        ],
    }

    if not prefs:
        return plan

    try:
        prompt = build_collector_query_plan_prompt(
            sampled_core_seeds=sampled_core_seeds,
            all_interest_domains=all_interest_domains,
        )
        res = await model_router.complete(
            task_type="macro_overview",
            prompt=prompt,
            system_prompt=COLLECTOR_QUERY_PLAN_SYSTEM_PROMPT,
            prefs=prefs,
            response_schema=CollectorQueryPlanSchema.model_json_schema(),
            db=db,
            user_id=user_id,
        )
        raw = res.text.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        parsed = json.loads(raw)

        ai_core = [str(q).strip() for q in (parsed.get("core_queries") or []) if str(q).strip()]
        if len(ai_core) >= len(sampled_core_seeds):
            plan["core_pairs"] = list(zip(sampled_core_seeds, ai_core[: len(sampled_core_seeds)]))

        ai_horizon = [
            {
                "discipline": str(h.get("discipline") or "").strip(),
                "query": str(h.get("query") or "").strip(),
            }
            for h in (parsed.get("horizon_topics") or [])
            if isinstance(h, dict) and str(h.get("discipline") or "").strip() and str(h.get("query") or "").strip()
        ]
        if len(ai_horizon) >= 3:
            plan["horizon_topics"] = ai_horizon[:6]

        ai_broader = [
            str(q).strip()
            for q in (parsed.get("english_broader_queries") or [])
            if str(q).strip()
        ]
        if ai_broader:
            plan["english_broader"] = ai_broader[:4]

        ai_multi = [
            {
                "language": str(m.get("language") or "multi").strip(),
                "discipline": str(m.get("discipline") or "Multilingual").strip(),
                "query": str(m.get("query") or "").strip(),
            }
            for m in (parsed.get("multilingual_openalex_queries") or [])
            if isinstance(m, dict) and str(m.get("query") or "").strip()
        ]
        if ai_multi:
            plan["multilingual_openalex"] = ai_multi[:3]
    except ModelConfigError as exc:
        logger.info("AI collector query planner skipped (no key): %s", exc)
    except Exception as exc:
        logger.warning("AI collector query planner fallback used: %s", exc)

    return plan


async def collect_dual_pools_for_platform(
    db: AsyncSession,
    *,
    interest_seeds: list[str] | None = None,
    limit_per_pool: int = 8,
    prefs: dict | None = None,
    user_id: str | None = None,
    max_catalog_entries: int = 10_000,
    progress_cb=None,
) -> dict[str, Any]:
    """Collect randomly sampled Core Pool (2 seeds) and AI-generated 6-discipline Horizon Pool,
    preferring English queries with broader-English then multilingual OpenAlex fallback."""
    seeds = [s.strip() for s in (interest_seeds or []) if s and s.strip()]
    if not seeds:
        prof_rows = (await db.execute(select(UserProfile.interest_domains))).scalars().all()
        for doms in prof_rows:
            if isinstance(doms, list):
                for d in doms:
                    if isinstance(d, str) and d.strip() and d.strip() not in seeds:
                        seeds.append(d.strip())
    if not seeds:
        seeds = ["Distributed Systems", "Machine Learning"]

    sampled_core = random.sample(seeds, min(2, len(seeds)))
    if progress_cb:
        progress_cb(
            "planning_queries",
            f"正在以「{'、'.join(sampled_core)}」規劃 6 個跨領域採集關鍵字...",
            10,
            0,
            0,
        )
    plan = await _plan_collector_queries(
        db,
        sampled_core_seeds=sampled_core,
        all_interest_domains=seeds,
        prefs=prefs,
        user_id=user_id,
    )

    sem = asyncio.Semaphore(4)

    async def _guarded(coro, label: str) -> list[dict[str, Any]]:
        async with sem:
            try:
                return await coro
            except Exception as exc:
                logger.warning("Collector fetch failed (%s): %s", label, exc)
                return []

    core_pairs: list[tuple[str, str]] = plan["core_pairs"]
    per_seed = max(2, limit_per_pool // max(1, len(core_pairs)))
    core_tasks = []
    for orig_seed, search_q in core_pairs:
        core_tasks.append(
            _guarded(
                fetch_arxiv_recent(
                    search_q, discipline_label=orig_seed, pool_track="core", max_results=per_seed
                ),
                f"arxiv:{orig_seed}",
            )
        )
        core_tasks.append(
            _guarded(
                fetch_openalex_works(
                    search_q, orig_seed, pool_track="core", per_page=per_seed, days_back=365
                ),
                f"openalex:{orig_seed}",
            )
        )

    horizon_topics: list[dict[str, str]] = plan["horizon_topics"]
    if progress_cb:
        progress_cb(
            "collecting_sources",
            f"正在向 arXiv 與 OpenAlex 採集雙軌候選（涵蓋 {len(horizon_topics)} 個跨界學科）...",
            22,
            0,
            len(horizon_topics),
        )
    per_disc = max(2, (limit_per_pool + len(horizon_topics) - 1) // max(1, len(horizon_topics)))
    horizon_tasks = [
        _guarded(
            fetch_openalex_works(
                entry["query"],
                entry["discipline"],
                pool_track="horizon",
                per_page=per_disc,
                days_back=730,
            ),
            f"horizon:{entry['discipline']}",
        )
        for entry in horizon_topics
    ]

    core_groups, horizon_groups = await asyncio.gather(
        asyncio.gather(*core_tasks),
        asyncio.gather(*horizon_tasks),
    )

    core_candidates = _interleave_lists(list(core_groups), limit_per_pool)
    horizon_candidates = _interleave_lists(list(horizon_groups), limit_per_pool)

    # Shortfall Fallback 1: Broader English queries if either pool is short
    if len(core_candidates) < limit_per_pool or len(horizon_candidates) < limit_per_pool:
        broader_qs = plan.get("english_broader") or []
        if broader_qs:
            if progress_cb:
                progress_cb(
                    "collecting_fallback",
                    "初步結果較少，正在執行寬泛英文關鍵字補抓...",
                    30,
                    len(core_candidates) + len(horizon_candidates),
                    limit_per_pool * 2,
                )
            fb_tasks = [
                _guarded(
                    fetch_openalex_works(
                        bq,
                        "Cross-Disciplinary Systems",
                        pool_track="horizon" if len(horizon_candidates) < limit_per_pool else "core",
                        per_page=3,
                        days_back=730,
                    ),
                    f"broader:{bq}",
                )
                for bq in broader_qs[:3]
            ]
            fb_groups = await asyncio.gather(*fb_tasks)
            if len(core_candidates) < limit_per_pool:
                core_candidates = _interleave_lists(
                    [core_candidates, *fb_groups], limit_per_pool
                )
            if len(horizon_candidates) < limit_per_pool:
                horizon_candidates = _interleave_lists(
                    [horizon_candidates, *fb_groups], limit_per_pool
                )

    # Shortfall Fallback 2: Multilingual OpenAlex-only queries if still insufficient
    if len(horizon_candidates) < limit_per_pool:
        multi_qs = plan.get("multilingual_openalex") or []
        if multi_qs:
            if progress_cb:
                progress_cb(
                    "collecting_fallback",
                    "正在透過多語關鍵字向 OpenAlex 補充跨領域論文...",
                    34,
                    len(core_candidates) + len(horizon_candidates),
                    limit_per_pool * 2,
                )
            multi_tasks = [
                _guarded(
                    fetch_openalex_works(
                        mq["query"],
                        mq.get("discipline") or f"Multilingual ({mq.get('language', 'int')})",
                        pool_track="horizon",
                        per_page=3,
                        days_back=1095,
                    ),
                    f"multi:{mq.get('language', 'int')}",
                )
                for mq in multi_qs[:2]
            ]
            multi_groups = await asyncio.gather(*multi_tasks)
            horizon_candidates = _interleave_lists(
                [horizon_candidates, *multi_groups], limit_per_pool
            )

    core_inserted = await _upsert_catalog_items(db, core_candidates)
    horizon_inserted = await _upsert_catalog_items(db, horizon_candidates)
    pruned_count = await prune_stale_catalog_papers(db, max_entries=max_catalog_entries)

    total_catalog = int(
        (await db.execute(select(func.count(PublicCatalogPaper.id)))).scalar() or 0
    )
    return {
        "core_added": len(core_inserted),
        "horizon_added": len(horizon_inserted),
        "pruned_count": pruned_count,
        "sampled_core_seeds": sampled_core,
        "horizon_disciplines": [h["discipline"] for h in horizon_topics],
        "inserted_ids": [p.id for p in [*core_inserted, *horizon_inserted]],
        "total_catalog": total_catalog,
    }
