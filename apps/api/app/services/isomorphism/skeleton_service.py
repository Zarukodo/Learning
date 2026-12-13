import json
import logging
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.discovery import PublicCatalogPaper
from app.models.paper import Paper, PaperBlock, PaperSkeleton
from app.models.user import UserProfile
from app.prompts.phase2_prompts import (
    build_skeleton_extract_prompt,
    get_skeleton_system_prompt,
)

logger = logging.getLogger(__name__)


class SkeletonSchema(BaseModel):
    core_tension: str
    mechanism_pattern: str
    constraints_and_tradeoffs: str
    abstract_analogy: str
    keywords_de_domainized: list[str]


def _parse_json_payload(raw_text: str) -> dict:
    txt = raw_text.strip()
    if txt.startswith("```"):
        txt = txt.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    return json.loads(txt)


async def extract_skeleton_for_text(
    db: AsyncSession | None,
    *,
    title: str,
    abstract: str,
    discipline: str,
    prefs: dict,
    user_id: str | None = None,
    lang: str | None = "zh-TW",
) -> tuple[dict, str]:
    prompt = build_skeleton_extract_prompt(title, abstract or title, discipline, lang=lang)
    result = await model_router.complete(
        task_type="skeleton_extract",
        prompt=prompt,
        system_prompt=get_skeleton_system_prompt(lang),
        prefs=prefs,
        response_schema=SkeletonSchema.model_json_schema(),
        db=db,
        user_id=user_id,
    )
    try:
        parsed = _parse_json_payload(result.text)
    except Exception:
        parsed = {
            "core_tension": result.text[:300],
            "mechanism_pattern": "",
            "constraints_and_tradeoffs": "",
            "abstract_analogy": result.text[:500],
            "keywords_de_domainized": [],
        }

    keywords = parsed.get("keywords_de_domainized") or []
    if not isinstance(keywords, list):
        keywords = [str(keywords)]

    data = {
        "core_tension": str(parsed.get("core_tension", "")).strip(),
        "mechanism_pattern": str(parsed.get("mechanism_pattern", "")).strip(),
        "constraints_and_tradeoffs": str(parsed.get("constraints_and_tradeoffs", "")).strip(),
        "abstract_analogy": str(parsed.get("abstract_analogy", "")).strip(),
        "keywords_de_domainized": [str(k).strip() for k in keywords if str(k).strip()][:8],
    }
    return data, f"{result.provider}:{result.model}"


async def ensure_paper_skeleton(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None = None,
    *,
    force: bool = False,
) -> PaperSkeleton | None:
    existing = (
        await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id == paper.id))
    ).scalar_one_or_none()
    if existing and not force and existing.core_tension.strip():
        return existing

    abstract_text = (paper.abstract or "").strip()
    if len(abstract_text) < 30:
        blocks = list(
            (
                await db.execute(
                    select(PaperBlock)
                    .where(PaperBlock.paper_id == paper.id)
                    .order_by(PaperBlock.block_index)
                    .limit(6)
                )
            )
            .scalars()
            .all()
        )
        abstract_text = "\n".join(b.content_md for b in blocks)[:2500] or paper.title

    prefs = get_effective_model_prefs(profile)
    lang = resolve_user_lang(profile)
    try:
        data, _model_used = await extract_skeleton_for_text(
            db,
            title=paper.title,
            abstract=abstract_text,
            discipline=paper.primary_discipline,
            prefs=prefs,
            user_id=paper.user_id,
            lang=lang,
        )
    except ModelConfigError as exc:
        logger.info("Skipping skeleton extraction for paper %s: %s", paper.id, exc)
        return existing
    except Exception as exc:
        logger.warning("Skeleton extraction failed for paper %s: %s", paper.id, exc)
        return existing

    if existing:
        existing.core_tension = data["core_tension"]
        existing.mechanism_pattern = data["mechanism_pattern"]
        existing.constraints_and_tradeoffs = data["constraints_and_tradeoffs"]
        existing.abstract_analogy = data["abstract_analogy"]
        existing.keywords_de_domainized = data["keywords_de_domainized"]
        await db.commit()
        await db.refresh(existing)
        return existing

    skel = PaperSkeleton(
        paper_id=paper.id,
        core_tension=data["core_tension"],
        mechanism_pattern=data["mechanism_pattern"],
        constraints_and_tradeoffs=data["constraints_and_tradeoffs"],
        abstract_analogy=data["abstract_analogy"],
        keywords_de_domainized=data["keywords_de_domainized"],
    )
    db.add(skel)
    await db.commit()
    await db.refresh(skel)
    return skel


async def ensure_catalog_skeleton(
    db: AsyncSession,
    catalog_paper: PublicCatalogPaper,
    *,
    prefs: dict,
    user_id: str | None = None,
    force: bool = False,
) -> bool:
    if catalog_paper.core_tension.strip() and not force:
        return True

    try:
        data, model_used = await extract_skeleton_for_text(
            db,
            title=catalog_paper.title,
            abstract=catalog_paper.abstract or catalog_paper.title,
            discipline=catalog_paper.primary_discipline,
            prefs=prefs,
            user_id=user_id,
        )
    except ModelConfigError as exc:
        logger.info("Skipping catalog skeleton for %s: %s", catalog_paper.id, exc)
        return False
    except Exception as exc:
        logger.warning("Catalog skeleton failed for %s: %s", catalog_paper.id, exc)
        return False

    catalog_paper.core_tension = data["core_tension"]
    catalog_paper.mechanism_pattern = data["mechanism_pattern"]
    catalog_paper.constraints_and_tradeoffs = data["constraints_and_tradeoffs"]
    catalog_paper.abstract_analogy = data["abstract_analogy"]
    catalog_paper.keywords_de_domainized = data["keywords_de_domainized"]
    catalog_paper.skeleton_model = model_used
    await db.commit()
    await db.refresh(catalog_paper)
    return True
