import json
import logging
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.discovery import DailyRecommendation, PublicCatalogPaper
from app.models.event import InteractionEvent
from app.models.paper import Paper, PaperSkeleton
from app.models.user import UserProfile
from app.prompts.phase2_prompts import (
    build_taste_evolution_prompt,
    get_taste_evolution_system_prompt,
)

logger = logging.getLogger(__name__)

DEFAULT_DIMENSIONS: dict[str, float] = {
    "theoretical_rigor": 0.5,
    "systems_engineering": 0.6,
    "mathematical_formalism": 0.45,
    "cross_domain_curiosity": 0.65,
    "decentralized_emergence": 0.55,
}


class TasteDimensionsSchema(BaseModel):
    theoretical_rigor: float
    systems_engineering: float
    mathematical_formalism: float
    cross_domain_curiosity: float
    decentralized_emergence: float


class TasteEvolutionSchema(BaseModel):
    taste_summary_md: str
    dimensions: TasteDimensionsSchema
    top_mechanism_preferences: list[str]


def _clamp01(v: float) -> float:
    return round(max(0.05, min(1.0, float(v))), 3)


def _compute_heuristic_dimensions(
    *,
    profile: UserProfile | None,
    paper_scores: dict[str, float],
    papers_by_id: dict[str, Paper],
    skeletons_by_id: dict[str, PaperSkeleton],
    rec_feedbacks: list[DailyRecommendation],
    stats: dict[str, Any],
) -> tuple[dict[str, float], dict[str, float], dict[str, float], list[str]]:
    dims = dict(DEFAULT_DIMENSIONS)
    pos_disc: dict[str, float] = {}
    neg_disc: dict[str, float] = {}
    mech_counts: dict[str, int] = {}

    if profile and profile.reading_preferences:
        style = profile.reading_preferences.get("style", "")
        if style == "rigor_first":
            dims["theoretical_rigor"] += 0.15
            dims["mathematical_formalism"] += 0.15
        elif style == "intuition_first":
            dims["cross_domain_curiosity"] += 0.1

    for pid, score in paper_scores.items():
        p = papers_by_id.get(pid)
        if not p:
            continue
        disc = p.primary_discipline or "General"
        if score >= 0:
            pos_disc[disc] = round(pos_disc.get(disc, 0.0) + score, 2)
        else:
            neg_disc[disc] = round(neg_disc.get(disc, 0.0) + abs(score), 2)

        skel = skeletons_by_id.get(pid)
        if skel:
            for kw in skel.keywords_de_domainized or []:
                mech_counts[kw] = mech_counts.get(kw, 0) + 1
            txt = f"{skel.core_tension} {skel.mechanism_pattern}".lower()
            if any(w in txt for w in ("分散", "局部", "自組織", "decentral", "local", "emerg")):
                dims["decentralized_emergence"] += 0.06
            if any(w in txt for w in ("證明", "收斂", "最佳", "theorem", "bound", "optim")):
                dims["theoretical_rigor"] += 0.06
                dims["mathematical_formalism"] += 0.05
            if any(w in txt for w in ("排程", "快取", "吞吐", "系統", "架構", "latency", "system")):
                dims["systems_engineering"] += 0.06

    for rec in rec_feedbacks:
        if rec.track_type == "cross_domain_isomorphic" and rec.feedback_status in ("accepted", "saved"):
            dims["cross_domain_curiosity"] += 0.08
        elif rec.track_type == "cross_domain_isomorphic" and rec.feedback_status == "dismissed":
            dims["cross_domain_curiosity"] -= 0.06

    if stats.get("analogy_count", 0) > 0:
        dims["cross_domain_curiosity"] += min(0.15, stats["analogy_count"] * 0.03)
    if stats.get("highlight_count", 0) > 0:
        dims["theoretical_rigor"] += min(0.12, stats["highlight_count"] * 0.02)

    clamped = {k: _clamp01(v) for k, v in dims.items()}
    top_mechs = [k for k, _ in sorted(mech_counts.items(), key=lambda x: -x[1])[:5]]
    return clamped, pos_disc, neg_disc, top_mechs


async def evolve_user_taste(
    db: AsyncSession,
    user_id: str,
    *,
    force_llm: bool = False,
    trigger: str = "auto",
) -> UserProfile:
    """Aggregate interaction_events & recommendation feedback to evolve taste_weights and taste_summary_md."""
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(user_id=user_id)
        db.add(profile)
        await db.commit()
        await db.refresh(profile)

    events = list(
        (
            await db.execute(
                select(InteractionEvent)
                .where(InteractionEvent.user_id == user_id)
                .order_by(InteractionEvent.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    papers = list(
        (await db.execute(select(Paper).where(Paper.user_id == user_id))).scalars().all()
    )
    papers_by_id = {p.id: p for p in papers}

    paper_ids = list(papers_by_id.keys())
    skeletons_by_id: dict[str, PaperSkeleton] = {}
    if paper_ids:
        skel_rows = (
            await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id.in_(paper_ids)))
        ).scalars().all()
        skeletons_by_id = {s.paper_id: s for s in skel_rows}

    rec_feedbacks = list(
        (
            await db.execute(
                select(DailyRecommendation).where(
                    DailyRecommendation.user_id == user_id,
                    DailyRecommendation.feedback_status.in_(("accepted", "saved", "dismissed")),
                )
            )
        )
        .scalars()
        .all()
    )
    cat_ids = [r.catalog_paper_id for r in rec_feedbacks]
    catalog_by_id: dict[str, PublicCatalogPaper] = {}
    if cat_ids:
        cats = (
            await db.execute(select(PublicCatalogPaper).where(PublicCatalogPaper.id.in_(cat_ids)))
        ).scalars().all()
        catalog_by_id = {c.id: c for c in cats}

    dwell_by_paper: dict[str, int] = {}
    paper_scores: dict[str, float] = {}
    analogy_count = 0
    highlight_count = 0
    accepted_count = 0
    dismissed_count = 0
    dismiss_reasons: list[str] = []

    for ev in events:
        payload = ev.payload or {}
        pid = ev.paper_id
        et = ev.event_type

        if et == "dwell_heartbeat" and pid:
            secs = int(payload.get("seconds") or 30)
            dwell_by_paper[pid] = dwell_by_paper.get(pid, 0) + max(0, secs)
        elif et == "ask_analogy":
            analogy_count += 1
            if pid:
                paper_scores[pid] = paper_scores.get(pid, 0.0) + 2.0
        elif et in ("highlight_text", "save_note"):
            highlight_count += 1
            if pid:
                paper_scores[pid] = paper_scores.get(pid, 0.0) + 1.5
        elif et == "change_lifecycle" and pid:
            to_stage = payload.get("to")
            if to_stage == "star":
                paper_scores[pid] = paper_scores.get(pid, 0.0) + 3.0
            elif to_stage == "transformed":
                paper_scores[pid] = paper_scores.get(pid, 0.0) + 5.0
        elif et in ("recommendation_accepted", "recommendation_saved"):
            accepted_count += 1
        elif et == "recommendation_dismissed":
            dismissed_count += 1
            if payload.get("reason"):
                dismiss_reasons.append(str(payload["reason"]))

    deep_dwell_papers = 0
    total_dwell_seconds = sum(dwell_by_paper.values())
    for pid, total_secs in dwell_by_paper.items():
        if total_secs > 300:
            deep_dwell_papers += 1
            extra_blocks = min(3, (total_secs - 300) // 300)
            paper_scores[pid] = paper_scores.get(pid, 0.0) + 1.5 + 0.5 * extra_blocks

    # Also ensure star / transformed papers carry baseline signal even if lifecycle wasn't via event
    for p in papers:
        if p.lifecycle_stage == "star" and paper_scores.get(p.id, 0.0) < 3.0:
            paper_scores[p.id] = paper_scores.get(p.id, 0.0) + 3.0
        elif p.lifecycle_stage == "transformed" and paper_scores.get(p.id, 0.0) < 5.0:
            paper_scores[p.id] = paper_scores.get(p.id, 0.0) + 5.0

    for rec in rec_feedbacks:
        if rec.feedback_status in ("accepted", "saved"):
            accepted_count += 1
        elif rec.feedback_status == "dismissed":
            dismissed_count += 1
            if rec.feedback_reason:
                dismiss_reasons.append(rec.feedback_reason)

    stats = {
        "total_events": len(events),
        "total_dwell_seconds": total_dwell_seconds,
        "deep_dwell_papers": deep_dwell_papers,
        "analogy_count": analogy_count,
        "highlight_count": highlight_count,
        "accepted_count": accepted_count,
        "dismissed_count": dismissed_count,
    }

    dims, pos_disc, neg_disc, top_mechs = _compute_heuristic_dimensions(
        profile=profile,
        paper_scores=paper_scores,
        papers_by_id=papers_by_id,
        skeletons_by_id=skeletons_by_id,
        rec_feedbacks=rec_feedbacks,
        stats=stats,
    )

    prev_weights = dict(profile.taste_weights or {})
    prev_processed = int(prev_weights.get("processed_event_count", 0))
    new_event_delta = max(0, len(events) - prev_processed)
    should_call_llm = force_llm or new_event_delta >= 10 or (
        not (profile.taste_summary_md or "").strip() and (len(events) > 0 or len(papers) > 0)
    )

    summary_md = profile.taste_summary_md or ""
    if should_call_llm and (papers or events or rec_feedbacks):
        signal_lines = []
        for pid, sc in sorted(paper_scores.items(), key=lambda x: -x[1])[:8]:
            p = papers_by_id.get(pid)
            if not p:
                continue
            skel = skeletons_by_id.get(pid)
            skel_txt = f" | 骨架:{skel.core_tension[:120]}" if skel and skel.core_tension else ""
            dwell_min = round(dwell_by_paper.get(pid, 0) / 60.0, 1)
            signal_lines.append(
                f"- [權重 {sc:+.1f}, 停留 {dwell_min}m, 狀態 {p.lifecycle_stage}]《{p.title}》({p.primary_discipline}){skel_txt}"
            )
        for rec in rec_feedbacks[-6:]:
            cp = catalog_by_id.get(rec.catalog_paper_id)
            if cp:
                reason_txt = f" (原因: {rec.feedback_reason})" if rec.feedback_reason else ""
                signal_lines.append(
                    f"- [推薦回饋 {rec.feedback_status}]《{cp.title}》({cp.primary_discipline}){reason_txt}"
                )
        if dismiss_reasons:
            signal_lines.append(f"- 近期不感興趣原因：{'; '.join(dismiss_reasons[-5:])}")

        prefs = get_effective_model_prefs(profile)
        lang = resolve_user_lang(profile)
        try:
            prompt = build_taste_evolution_prompt(
                interest_domains=profile.interest_domains or [],
                familiar_domains=profile.familiar_domains or [],
                signals_digest="\n".join(signal_lines)
                or (
                    "No explicit events yet; infer an initial profile from interests and background."
                    if is_english(lang)
                    else "尚無具體事件，請依興趣與熟悉背景推估初始輪廓。"
                ),
                current_summary=summary_md,
                lang=lang,
            )
            res = await model_router.complete(
                task_type="macro_overview",
                prompt=prompt,
                system_prompt=get_taste_evolution_system_prompt(lang),
                prefs=prefs,
                response_schema=TasteEvolutionSchema.model_json_schema(),
                db=db,
                user_id=user_id,
            )
            raw = res.text.strip()
            if raw.startswith("```"):
                raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
            parsed = json.loads(raw)
            if parsed.get("taste_summary_md"):
                summary_md = str(parsed["taste_summary_md"]).strip()
            if isinstance(parsed.get("dimensions"), dict):
                for k in DEFAULT_DIMENSIONS:
                    if k in parsed["dimensions"]:
                        dims[k] = _clamp01(float(parsed["dimensions"][k]))
            if isinstance(parsed.get("top_mechanism_preferences"), list) and parsed["top_mechanism_preferences"]:
                top_mechs = [str(x).strip() for x in parsed["top_mechanism_preferences"] if str(x).strip()][:6]
        except ModelConfigError as exc:
            logger.info("LLM taste evolution skipped (missing config): %s", exc)
        except Exception as exc:
            logger.warning("LLM taste evolution fallback used: %s", exc)

    if not summary_md.strip():
        lang = resolve_user_lang(profile)
        if is_english(lang):
            dom_str = ", ".join(profile.interest_domains or ["cross-domain topics"])
            fam_str = ", ".join(profile.familiar_domains or ["everyday & engineering examples"])
            mech_str = f"; especially interested in {', '.join(top_mechs[:3])}" if top_mechs else ""
            summary_md = (
                f"You primarily explore {dom_str} and grasp unfamiliar concepts best through analogies grounded in {fam_str}{mech_str}. "
                f"(Tracked {round(total_dwell_seconds / 60, 1)} min reading, {analogy_count} questions, and {highlight_count} highlights)"
            )
        else:
            dom_str = "、".join(profile.interest_domains or ["各領域新知"])
            fam_str = "、".join(profile.familiar_domains or ["日常與工程實例"])
            mech_str = f"；特別喜歡看「{('、'.join(top_mechs[:3]))}」這類做法" if top_mechs else ""
            summary_md = (
                f"你平常主要對「{dom_str}」感興趣，遇到不熟的新主題時，最容易用「{fam_str}」的例子來聽懂{mech_str}。"
                f"（目前已累積閱讀 {round(total_dwell_seconds / 60, 1)} 分鐘、提問 {analogy_count} 次、畫線筆記 {highlight_count} 則）"
            )

    # Respect manual override if user explicitly locked a custom note in weights
    history = list(prev_weights.get("history") or [])
    now_iso = datetime.now(timezone.utc).isoformat()
    if not history or history[-1].get("summary") != summary_md or force_llm or new_event_delta >= 5:
        history.append(
            {
                "timestamp": now_iso,
                "trigger": trigger,
                "event_count": len(events),
                "summary": summary_md,
                "dimensions": dims,
            }
        )
        history = history[-12:]

    profile.taste_weights = {
        "dimensions": dims,
        "top_mechanisms": top_mechs,
        "positive_disciplines": pos_disc,
        "negative_disciplines": neg_disc,
        "signal_stats": stats,
        "processed_event_count": len(events),
        "history": history,
    }
    profile.taste_summary_md = summary_md
    profile.taste_updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(profile)
    return profile


async def override_user_taste(
    db: AsyncSession,
    user_id: str,
    *,
    taste_summary_md: str | None = None,
    dimensions: dict[str, float] | None = None,
    top_mechanisms: list[str] | None = None,
) -> UserProfile:
    """Allow user to manually correct/override inferred taste profile for transparent control."""
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(user_id=user_id)
        db.add(profile)
        await db.flush()

    weights = dict(profile.taste_weights or {})
    cur_dims = dict(weights.get("dimensions") or DEFAULT_DIMENSIONS)
    if dimensions:
        for k, v in dimensions.items():
            if k in DEFAULT_DIMENSIONS:
                cur_dims[k] = _clamp01(float(v))
    weights["dimensions"] = cur_dims

    if top_mechanisms is not None:
        weights["top_mechanisms"] = [m.strip() for m in top_mechanisms if m.strip()][:8]

    if taste_summary_md is not None and taste_summary_md.strip():
        profile.taste_summary_md = taste_summary_md.strip()

    history = list(weights.get("history") or [])
    history.append(
        {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "trigger": "manual_override",
            "event_count": int(weights.get("signal_stats", {}).get("total_events", 0)),
            "summary": profile.taste_summary_md,
            "dimensions": cur_dims,
        }
    )
    weights["history"] = history[-12:]
    weights["manual_override_at"] = datetime.now(timezone.utc).isoformat()

    profile.taste_weights = weights
    profile.taste_updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(profile)
    return profile
