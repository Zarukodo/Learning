import json
import logging
from collections.abc import AsyncGenerator
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import (
    ModelConfigError,
    get_effective_model_prefs,
    model_router,
    resolve_provider_profile,
)
from app.models.event import InteractionEvent
from app.models.paper import Paper, PaperArtifact, PaperBlock, PaperSkeleton
from app.models.user import UserProfile
from app.prompts.phase3_prompts import (
    get_collision_step1_system_prompt,
    get_collision_step2_system_prompt,
    get_collision_step3_system_prompt,
    get_collision_step4_system_prompt,
)
from app.services.isomorphism.skeleton_service import ensure_paper_skeleton

logger = logging.getLogger(__name__)

CollisionDirection = Literal["a_to_b", "b_to_a", "bidirectional"]


class ResearchQuestionItem(BaseModel):
    title: str
    hypothesis: str
    metrics_and_baseline: str
    pilot_direction: str


class CollisionStep4Schema(BaseModel):
    suggested_title: str
    synthesis_takeaway: str
    conflicts_summary: list[str]
    questions: list[ResearchQuestionItem]


def _direction_label(direction: CollisionDirection, title_a: str, title_b: str, use_en: bool) -> str:
    if direction == "a_to_b":
        return (
            f"Apply A's mechanism ({title_a}) to B's problem ({title_b})"
            if use_en
            else f"將論文 A《{title_a}》的方法套用到論文 B《{title_b}》的問題"
        )
    if direction == "b_to_a":
        return (
            f"Apply B's mechanism ({title_b}) to A's problem ({title_a})"
            if use_en
            else f"將論文 B《{title_b}》的方法套用到論文 A《{title_a}》的問題"
        )
    return (
        f"Bidirectional synthesis between ({title_a}) and ({title_b})"
        if use_en
        else f"雙向對照與互補融合：《{title_a}》↔《{title_b}》"
    )


def _is_flagship_cloud_model(cfg: dict[str, str], prof: dict[str, Any]) -> bool:
    dep = cfg.get("deployment") or prof.get("deployment", "cloud")
    if dep != "cloud":
        return False
    mdl = (cfg.get("model") or "").lower()
    if any(tok in mdl for tok in ("lite", "nano", "8b", "7b", "3b", "1b")):
        return False
    return True


async def _load_paper_dossier(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None,
) -> str:
    skel = await ensure_paper_skeleton(db, paper, profile, force=False)
    blocks = list(
        (
            await db.execute(
                select(PaperBlock)
                .where(PaperBlock.paper_id == paper.id)
                .order_by(PaperBlock.block_index)
                .limit(24)
            )
        )
        .scalars()
        .all()
    )
    key_blocks = [
        b.content_md.strip()[:450]
        for b in blocks
        if b.block_type == "paragraph"
        and len((b.content_md or "").strip()) > 40
        and any(
            k in (b.section_path or "").lower()
            for k in ("method", "model", "design", "system", "intro", "discuss", "conclu", "方法", "架構")
        )
    ][:5]
    if not key_blocks:
        key_blocks = [b.content_md.strip()[:400] for b in blocks[:4] if len((b.content_md or "").strip()) > 25]

    notes = list(
        (
            await db.execute(
                select(PaperArtifact)
                .where(
                    PaperArtifact.paper_id == paper.id,
                    PaperArtifact.user_id == paper.user_id,
                    PaperArtifact.layer_type.in_(("user_highlight", "qa_note")),
                )
                .order_by(PaperArtifact.created_at.desc())
                .limit(4)
            )
        )
        .scalars()
        .all()
    )
    notes_txt = "\n".join(
        f"  * {((n.content_json or {}).get('quote') or n.content_md)[:220]}"
        for n in notes
    )
    skel_txt = (
        f"- Core Tension: {skel.core_tension}\n"
        f"- Mechanism Pattern: {skel.mechanism_pattern}\n"
        f"- Constraints & Trade-offs: {skel.constraints_and_tradeoffs}\n"
        f"- Abstract Analogy: {skel.abstract_analogy}\n"
        if skel and skel.core_tension
        else "- Skeleton: (derive directly from abstract and key mechanism blocks below)\n"
    )
    return (
        f"Title: {paper.title}\n"
        f"Discipline: {paper.primary_discipline} | Year: {paper.published_year or 'N/A'}\n"
        f"Abstract: {(paper.abstract or '')[:1400]}\n"
        f"{skel_txt}"
        + (f"Key Mechanism Excerpts:\n" + "\n".join(f"  - {kb}" for kb in key_blocks) + "\n" if key_blocks else "")
        + (f"User Highlights & Notes:\n{notes_txt}\n" if notes_txt else "")
    )


def _format_step4_markdown(parsed: dict[str, Any], use_en: bool) -> str:
    lines: list[str] = []
    takeaway = str(parsed.get("synthesis_takeaway") or "").strip()
    if takeaway:
        lines.append(f"**{'Core Synthesis' if use_en else '核心總結'}**：{takeaway}\n")

    questions = parsed.get("questions") or []
    for idx, q in enumerate(questions, start=1):
        title = str(q.get("title") or "").strip()
        hyp = str(q.get("hypothesis") or "").strip()
        metrics = str(q.get("metrics_and_baseline") or "").strip()
        pilot = str(q.get("pilot_direction") or "").strip()
        if use_en:
            lines.append(
                f"### Q{idx}. {title}\n"
                f"- **Hypothesis**: {hyp}\n"
                f"- **Verification Metrics & Baseline**: {metrics}\n"
                f"- **One-Line Pilot Direction**: {pilot}\n"
            )
        else:
            lines.append(
                f"### 子題 {idx}：{title}\n"
                f"- **可驗證假說**：{hyp}\n"
                f"- **驗證指標與對照基準**：{metrics}\n"
                f"- **一句話試作方向**：{pilot}\n"
            )
    return "\n".join(lines).strip()


async def run_dual_paper_collision_stream(
    db: AsyncSession,
    user_id: str,
    *,
    paper_a_id: str,
    paper_b_id: str,
    direction: CollisionDirection = "a_to_b",
    user_prompt: str = "",
) -> AsyncGenerator[dict[str, Any], None]:
    """Pure async generator executing the 4-step dual-paper collision reasoning pipeline."""
    if paper_a_id == paper_b_id:
        raise ValueError("請選擇兩篇不同的論文進行概念碰撞")

    paper_a = (
        await db.execute(select(Paper).where(Paper.id == paper_a_id, Paper.user_id == user_id))
    ).scalar_one_or_none()
    paper_b = (
        await db.execute(select(Paper).where(Paper.id == paper_b_id, Paper.user_id == user_id))
    ).scalar_one_or_none()
    if not paper_a or not paper_b:
        raise LookupError("找不到指定的論文或無權限存取")

    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    lang = resolve_user_lang(profile)
    use_en = is_english(lang)
    prefs = get_effective_model_prefs(profile)

    cfg = prefs.get("task_configs", {}).get("collision_synthesis", {})
    provider_id = cfg.get("provider", "gemini")
    model_name = cfg.get("model", "gemini-2.5-pro")
    prof = resolve_provider_profile(provider_id, prefs)
    is_flagship = _is_flagship_cloud_model(cfg, prof)

    yield {
        "event": "model_meta",
        "provider": provider_id,
        "provider_name": prof.get("name", provider_id),
        "model": model_name,
        "deployment": prof.get("deployment", cfg.get("deployment", "cloud")),
        "is_flagship_recommended": is_flagship,
        "advisory_note": (
            "Flagship cloud reasoning model active."
            if is_flagship and use_en
            else "已啟用雲端高階推理引擎進行多步驟結構嫁接與衝突審查。"
            if is_flagship
            else (
                "Consider switching collision_synthesis to a flagship cloud reasoning model in AI Settings for deeper conflict audits."
                if use_en
                else "提醒：雙論文碰撞屬於高價值深度推理，建議於「AI 設定」維持雲端旗艦推理模型以確保衝突檢查品質。"
            )
        ),
    }

    db.add(
        InteractionEvent(
            user_id=user_id,
            paper_id=paper_a.id,
            event_type="run_collision",
            payload={
                "paper_a_id": paper_a.id,
                "paper_b_id": paper_b.id,
                "direction": direction,
            },
        )
    )
    await db.commit()

    dossier_a = await _load_paper_dossier(db, paper_a, profile)
    dossier_b = await _load_paper_dossier(db, paper_b, profile)
    dir_desc = _direction_label(direction, paper_a.title, paper_b.title, use_en)
    user_focus = user_prompt.strip()

    step_titles = (
        {
            "structure_synthesis": "Step 1 — Core Structure Synthesis",
            "grafting_hypothesis": "Step 2 — Method Grafting Design",
            "conflict_audit": "Step 3 — Reviewer Conflict & Constraint Audit",
            "question_tree": "Step 4 — Falsifiable Research Question Tree",
        }
        if use_en
        else {
            "structure_synthesis": "Step 1 — 核心結構整理",
            "grafting_hypothesis": "Step 2 — 方法套用設計（Grafting Hypothesis）",
            "conflict_audit": "Step 3 — 衝突與限制審查（Conflict Audit）",
            "question_tree": "Step 4 — 延伸研究問題清單（Question Tree）",
        }
    )

    # Step 1: Core Structure Synthesis
    yield {
        "event": "step_start",
        "step_key": "structure_synthesis",
        "step_index": 1,
        "title": step_titles["structure_synthesis"],
    }
    step1_prompt = (
        f"Synthesis Direction: {dir_desc}\n"
        + (f"User Focus: {user_focus}\n\n" if user_focus else "\n")
        + f"=== PAPER A ===\n{dossier_a}\n\n=== PAPER B ===\n{dossier_b}\n\n"
        + (
            "Synthesize the structural mechanisms, assumptions, and constraints of Paper A and Paper B."
            if use_en
            else "請整理 A、B 兩篇論文的核心問題張力、關鍵機制設計與隱含假設／限制。"
        )
    )
    step1_chunks: list[str] = []
    async for delta in model_router.stream_complete(
        task_type="collision_synthesis",
        prompt=step1_prompt,
        system_prompt=get_collision_step1_system_prompt(lang),
        prefs=prefs,
        db=db,
        user_id=user_id,
    ):
        step1_chunks.append(delta)
        yield {"event": "step_delta", "step_key": "structure_synthesis", "delta": delta}
    step1_text = "".join(step1_chunks).strip()
    yield {"event": "step_complete", "step_key": "structure_synthesis", "content_md": step1_text}

    # Step 2: Grafting Hypothesis
    yield {
        "event": "step_start",
        "step_key": "grafting_hypothesis",
        "step_index": 2,
        "title": step_titles["grafting_hypothesis"],
    }
    step2_prompt = (
        f"Synthesis Direction: {dir_desc}\n"
        + (f"User Focus: {user_focus}\n\n" if user_focus else "\n")
        + f"=== PAPER A ===\n{dossier_a}\n\n=== PAPER B ===\n{dossier_b}\n\n"
        + f"=== STEP 1 STRUCTURE SYNTHESIS ===\n{step1_text}\n\n"
        + (
            "Design the concrete grafting hypothesis and system workflow."
            if use_en
            else "請依據上述結構與方向，提出具體的技術嫁接方案與新系統運作流程。"
        )
    )
    step2_chunks: list[str] = []
    async for delta in model_router.stream_complete(
        task_type="collision_synthesis",
        prompt=step2_prompt,
        system_prompt=get_collision_step2_system_prompt(lang),
        prefs=prefs,
        db=db,
        user_id=user_id,
    ):
        step2_chunks.append(delta)
        yield {"event": "step_delta", "step_key": "grafting_hypothesis", "delta": delta}
    step2_text = "".join(step2_chunks).strip()
    yield {"event": "step_complete", "step_key": "grafting_hypothesis", "content_md": step2_text}

    # Step 3: Conflict & Constraint Audit
    yield {
        "event": "step_start",
        "step_key": "conflict_audit",
        "step_index": 3,
        "title": step_titles["conflict_audit"],
    }
    step3_prompt = (
        f"Synthesis Direction: {dir_desc}\n"
        + (f"User Focus: {user_focus}\n\n" if user_focus else "\n")
        + f"=== PAPER A ===\n{dossier_a}\n\n=== PAPER B ===\n{dossier_b}\n\n"
        + f"=== STEP 2 GRAFTING HYPOTHESIS ===\n{step2_text}\n\n"
        + (
            "Act as a strict reviewer: pinpoint exact conflicts/failures under target domain constraints and design concrete adaptations."
            if use_en
            else "請扮演嚴苛審稿人，精準指出 Step 2 方案在目標領域約束下何處會失效或衝突，並設計化解機制。"
        )
    )
    step3_chunks: list[str] = []
    async for delta in model_router.stream_complete(
        task_type="collision_synthesis",
        prompt=step3_prompt,
        system_prompt=get_collision_step3_system_prompt(lang),
        prefs=prefs,
        db=db,
        user_id=user_id,
    ):
        step3_chunks.append(delta)
        yield {"event": "step_delta", "step_key": "conflict_audit", "delta": delta}
    step3_text = "".join(step3_chunks).strip()
    yield {"event": "step_complete", "step_key": "conflict_audit", "content_md": step3_text}

    # Step 4: Research Question Tree (Structured JSON -> Markdown + Interactive Cards)
    yield {
        "event": "step_start",
        "step_key": "question_tree",
        "step_index": 4,
        "title": step_titles["question_tree"],
    }
    step4_prompt = (
        f"Synthesis Direction: {dir_desc}\n"
        + (f"User Focus: {user_focus}\n\n" if user_focus else "\n")
        + f"=== STEP 1 ===\n{step1_text[:1800]}\n\n"
        + f"=== STEP 2 ===\n{step2_text[:2200]}\n\n"
        + f"=== STEP 3 CONFLICT AUDIT ===\n{step3_text[:2200]}\n\n"
        + (
            "Converge into 2-3 falsifiable research sub-questions with metrics and pilot directions."
            if use_en
            else "請收斂為 2～3 個具體可驗證的子研究問題、實驗指標與一句話試作方向。"
        )
    )
    step4_res = await model_router.complete(
        task_type="collision_synthesis",
        prompt=step4_prompt,
        system_prompt=get_collision_step4_system_prompt(lang),
        prefs=prefs,
        response_schema=CollisionStep4Schema.model_json_schema(),
        db=db,
        user_id=user_id,
    )
    try:
        raw = step4_res.text.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        parsed_s4 = json.loads(raw)
    except Exception:
        parsed_s4 = {
            "suggested_title": f"{paper_a.title[:28]} × {paper_b.title[:28]}",
            "synthesis_takeaway": step4_res.text[:300],
            "conflicts_summary": [],
            "questions": [
                {
                    "title": "Cross-Domain Mechanism Pilot",
                    "hypothesis": step4_res.text[:300],
                    "metrics_and_baseline": "Compare against baseline from target paper.",
                    "pilot_direction": "Run small-scale prototype on synthetic benchmark.",
                }
            ],
        }

    step4_md = _format_step4_markdown(parsed_s4, use_en)
    yield {"event": "step_delta", "step_key": "question_tree", "delta": step4_md}
    yield {"event": "step_complete", "step_key": "question_tree", "content_md": step4_md}

    suggested_title = (
        str(parsed_s4.get("suggested_title") or "").strip()
        or f"{paper_a.title[:24]} × {paper_b.title[:24]}"
    )
    full_md = (
        f"# {suggested_title}\n\n"
        f"> **{dir_desc}**\n\n"
        f"## {step_titles['structure_synthesis']}\n\n{step1_text}\n\n"
        f"## {step_titles['grafting_hypothesis']}\n\n{step2_text}\n\n"
        f"## {step_titles['conflict_audit']}\n\n{step3_text}\n\n"
        f"## {step_titles['question_tree']}\n\n{step4_md}\n"
    )
    result_payload = {
        "suggested_title": suggested_title,
        "paper_a": {"id": paper_a.id, "title": paper_a.title, "primary_discipline": paper_a.primary_discipline},
        "paper_b": {"id": paper_b.id, "title": paper_b.title, "primary_discipline": paper_b.primary_discipline},
        "direction": direction,
        "source_paper_ids": [paper_a.id, paper_b.id],
        "model_used": f"{provider_id}/{model_name}",
        "steps": {
            "structure_synthesis": step1_text,
            "grafting_hypothesis": step2_text,
            "conflict_audit": step3_text,
            "question_tree": step4_md,
        },
        "conflicts_summary": parsed_s4.get("conflicts_summary") or [],
        "question_tree": parsed_s4.get("questions") or [],
        "synthesis_takeaway": parsed_s4.get("synthesis_takeaway") or "",
        "content_md": full_md,
    }
    yield {"event": "collision_result", "result": result_payload}
    yield {"event": "done"}


async def run_dual_paper_collision(
    db: AsyncSession,
    user_id: str,
    *,
    paper_a_id: str,
    paper_b_id: str,
    direction: CollisionDirection = "a_to_b",
    user_prompt: str = "",
) -> dict[str, Any]:
    """Non-streaming wrapper returning final collision result dict (useful for Phase 4 MCP tools & tests)."""
    final_result: dict[str, Any] = {}
    async for ev in run_dual_paper_collision_stream(
        db,
        user_id,
        paper_a_id=paper_a_id,
        paper_b_id=paper_b_id,
        direction=direction,
        user_prompt=user_prompt,
    ):
        if ev.get("event") == "collision_result":
            final_result = ev["result"]
    return final_result
