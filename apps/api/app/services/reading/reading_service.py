import json
from collections.abc import AsyncGenerator
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.model_router import get_effective_model_prefs, model_router
from app.models.paper import Paper, PaperArtifact, PaperBlock
from app.models.user import UserProfile


class MacroOverviewSchema(BaseModel):
    one_line_hook: str
    pain_point_story: str
    core_trick: str
    familiar_analogy: str
    mermaid_diagram: str
    worth_deep_reading_for: str
    detected_discipline: str


def _build_user_context_str(profile: UserProfile | None) -> str:
    if not profile:
        return "熟悉背景：一般軟體工程與系統思維；興趣領域：跨學科探索。"
    familiar = ", ".join(profile.familiar_domains or []) or "一般工程與邏輯思維"
    interests = ", ".join(profile.interest_domains or []) or "跨學科研究"
    bg_note = profile.familiar_background_note or ""
    taste = profile.taste_summary_md or ""
    prefs = profile.reading_preferences or {}
    style = prefs.get("style", "intuition_first")
    return (
        f"使用者感興趣領域：{interests}\n"
        f"使用者最熟悉的背景領域（類比母語）：{familiar}\n"
        f"背景補充：{bg_note}\n"
        f"閱讀風格偏好：{style}\n"
        + (f"近期品味畫像：{taste}\n" if taste else "")
    )


def _extract_macro_context(paper: Paper, blocks: list[PaperBlock]) -> str:
    parts = [f"Title: {paper.title}"]
    if paper.abstract:
        parts.append(f"Abstract: {paper.abstract}")
    intro_chunks = []
    tail_chunks = []
    for blk in blocks:
        sec_low = (blk.section_path or "").lower()
        if any(k in sec_low for k in ("intro", "overview", "background", "motivation")):
            if len(" ".join(intro_chunks)) < 2500:
                intro_chunks.append(blk.content_md)
        elif any(k in sec_low for k in ("conclu", "summary", "discussion")):
            if len(" ".join(tail_chunks)) < 1500:
                tail_chunks.append(blk.content_md)
    if not intro_chunks:
        intro_chunks = [b.content_md for b in blocks[:8] if b.block_type == "paragraph"]
    if intro_chunks:
        parts.append("Key Opening Context:\n" + "\n".join(intro_chunks)[:2800])
    if tail_chunks:
        parts.append("Conclusion Context:\n" + "\n".join(tail_chunks)[:1600])
    return "\n\n".join(parts)


async def get_or_generate_macro(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None,
    force_refresh: bool = False,
) -> PaperArtifact:
    if not force_refresh:
        res = await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.paper_id == paper.id,
                PaperArtifact.user_id == paper.user_id,
                PaperArtifact.layer_type == "macro_overview",
            )
        )
        existing = res.scalar_one_or_none()
        if existing:
            return existing

    blocks_res = await db.execute(
        select(PaperBlock)
        .where(PaperBlock.paper_id == paper.id)
        .order_by(PaperBlock.block_index)
    )
    blocks = list(blocks_res.scalars().all())
    context_text = _extract_macro_context(paper, blocks)
    user_ctx = _build_user_context_str(profile)
    prefs = get_effective_model_prefs(profile)

    system_prompt = (
        "你是一位擅長跨領域『降維翻譯』的學術陪讀教練。"
        "請用繁體中文（專有名詞可保留英文原文括號註記）協助使用者在 15 秒內判斷這篇論文的靈魂與價值。"
        "務必結合使用者的『熟悉背景領域』做一個貼切且不失真的類比。"
        "mermaid_diagram 請輸出乾淨的 flowchart LR 或 flowchart TD 語法，節點文字使用雙引號包裹避免語法錯誤，不要包含 markdown code fence。"
    )
    prompt = f"""{user_ctx}

請閱讀以下論文摘要與首尾重點，產出宏觀意象層解析：
{context_text}
"""
    result = await model_router.complete(
        task_type="macro_overview",
        prompt=prompt,
        system_prompt=system_prompt,
        prefs=prefs,
        response_schema=MacroOverviewSchema.model_json_schema(),
        db=db,
        user_id=paper.user_id,
    )

    try:
        parsed = json.loads(result.text)
    except Exception:
        parsed = {
            "one_line_hook": result.text[:220],
            "pain_point_story": result.text,
            "core_trick": "",
            "familiar_analogy": "",
            "mermaid_diagram": "",
            "worth_deep_reading_for": "",
            "detected_discipline": paper.primary_discipline,
        }

    if parsed.get("detected_discipline") and paper.primary_discipline in ("General", "Auto-detect"):
        paper.primary_discipline = str(parsed["detected_discipline"])[:120]

    md_summary = (
        f"### 一句話抓重點\n{parsed.get('one_line_hook', '')}\n\n"
        f"### 核心痛點故事\n{parsed.get('pain_point_story', '')}\n\n"
        f"### 解題招式\n{parsed.get('core_trick', '')}\n\n"
        f"### 用你的背景來類比\n{parsed.get('familiar_analogy', '')}\n\n"
        f"### 誰適合深讀\n{parsed.get('worth_deep_reading_for', '')}"
    )

    # Remove old if force_refresh
    if force_refresh:
        old_res = await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.paper_id == paper.id,
                PaperArtifact.user_id == paper.user_id,
                PaperArtifact.layer_type == "macro_overview",
            )
        )
        for old in old_res.scalars().all():
            await db.delete(old)

    artifact = PaperArtifact(
        paper_id=paper.id,
        user_id=paper.user_id,
        layer_type="macro_overview",
        content_json=parsed,
        content_md=md_summary,
        model_used=f"{result.provider}/{result.model}",
    )
    db.add(artifact)
    await db.commit()
    await db.refresh(artifact)
    return artifact


async def generate_memory_anchors(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None,
) -> PaperArtifact:
    # Fetch other papers belonging to the same user
    others_res = await db.execute(
        select(Paper)
        .where(Paper.user_id == paper.user_id, Paper.id != paper.id)
        .order_by(Paper.updated_at.desc())
        .limit(12)
    )
    others = list(others_res.scalars().all())
    if not others:
        empty_json = {
            "anchors": [],
            "note": "這是最早匯入的種子論文之一！當你的文獻庫累積到 2 篇以上後，系統會自動標記新論文與你歷史已讀文獻之間的繼承、改良或跨界對立關係。",
        }
        artifact = PaperArtifact(
            paper_id=paper.id,
            user_id=paper.user_id,
            layer_type="memory_anchors",
            content_json=empty_json,
            content_md=empty_json["note"],
            model_used="system/seed",
        )
        return artifact

    prefs = get_effective_model_prefs(profile)
    others_digest = "\n".join(
        f"- [ID:{p.id}]《{p.title}》({p.primary_discipline}, 狀態:{p.lifecycle_stage}): {p.abstract[:350]}"
        for p in others
    )
    prompt = f"""目前正在閱讀的新論文：
《{paper.title}》({paper.primary_discipline})
摘要：{paper.abstract[:1200]}

使用者過去文獻庫裡的其他論文：
{others_digest}

請挑出最多 4 篇與當前論文最有實質概念對照價值的舊論文（包含跨領域的結構類比、方法繼承、改良或觀點對立）。
輸出 JSON 格式：{{"anchors": [{{"related_paper_id": "...", "related_title": "...", "relation": "繼承|改良|對立|跨界同構", "explanation": "用兩句白話說明為什麼這兩篇可以互相參照幫助記憶"}}]}}
若沒有明顯關聯，請回傳空的 anchors 陣列並說明原因。"""

    result = await model_router.complete(
        task_type="macro_overview",
        prompt=prompt,
        system_prompt="你是協助研究者建立長期知識錨點的學術記憶架構師。請務必只回傳合法 JSON。",
        prefs=prefs,
        response_schema={
            "type": "object",
            "properties": {
                "anchors": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "related_paper_id": {"type": "string"},
                            "related_title": {"type": "string"},
                            "relation": {"type": "string"},
                            "explanation": {"type": "string"},
                        },
                        "required": ["related_paper_id", "related_title", "relation", "explanation"],
                    },
                }
            },
            "required": ["anchors"],
        },
        db=db,
        user_id=paper.user_id,
    )
    try:
        parsed = json.loads(result.text)
    except Exception:
        parsed = {"anchors": [], "raw": result.text}

    lines = [
        f"- **[{a.get('relation', '關聯')}]** 《{a.get('related_title', '')}》：{a.get('explanation', '')}"
        for a in parsed.get("anchors", [])
    ]
    md = "\n".join(lines) if lines else "暫未偵測到與現有文獻庫的強烈關聯。"

    # Replace previous anchor cache
    old_res = await db.execute(
        select(PaperArtifact).where(
            PaperArtifact.paper_id == paper.id,
            PaperArtifact.user_id == paper.user_id,
            PaperArtifact.layer_type == "memory_anchors",
        )
    )
    for old in old_res.scalars().all():
        await db.delete(old)

    artifact = PaperArtifact(
        paper_id=paper.id,
        user_id=paper.user_id,
        layer_type="memory_anchors",
        content_json=parsed,
        content_md=md,
        model_used=f"{result.provider}/{result.model}",
    )
    db.add(artifact)
    await db.commit()
    await db.refresh(artifact)
    return artifact


async def stream_micro_section(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None,
    section_key: str,
) -> AsyncGenerator[str, None]:
    # Check cache first
    cache_res = await db.execute(
        select(PaperArtifact).where(
            PaperArtifact.paper_id == paper.id,
            PaperArtifact.user_id == paper.user_id,
            PaperArtifact.layer_type == "micro_section",
            PaperArtifact.section_key == section_key,
        )
    )
    cached = cache_res.scalar_one_or_none()
    if cached:
        yield cached.content_md
        return

    blocks_res = await db.execute(
        select(PaperBlock)
        .where(PaperBlock.paper_id == paper.id, PaperBlock.section_path == section_key)
        .order_by(PaperBlock.block_index)
    )
    sec_blocks = list(blocks_res.scalars().all())
    if not sec_blocks:
        # fallback: match partial section path
        all_res = await db.execute(
            select(PaperBlock)
            .where(PaperBlock.paper_id == paper.id)
            .order_by(PaperBlock.block_index)
        )
        sec_blocks = [
            b for b in all_res.scalars().all() if section_key.lower() in (b.section_path or "").lower()
        ][:20]

    sec_text = "\n\n".join(b.content_md for b in sec_blocks)[:9000]
    user_ctx = _build_user_context_str(profile)
    prefs = get_effective_model_prefs(profile)

    system_prompt = (
        "你是一位嚴謹但極具教學直覺的學術導師（微觀嚴謹層）。"
        "請用繁體中文對這一段論文章節做深度拆解，包含三個清晰區塊：\n"
        "1. **核心邏輯步驟拆解**（把抽象推導變成逐步因果）\n"
        "2. **關鍵公式與符號白話翻譯**（若有公式或變數，逐一解釋物理/系統意義；若無公式則整理核心演算法/參數定義）\n"
        "3. **批判性盲點與假設檢驗**（指出這段設計依賴了哪些隱含假設、實驗或邊界條件可能的盲點）"
    )
    prompt = f"{user_ctx}\n\n論文：《{paper.title}》\n章節：《{section_key}》\n\n原文內容：\n{sec_text}"

    chunks: list[str] = []
    async for piece in model_router.stream_complete(
        task_type="micro_rigor",
        prompt=prompt,
        system_prompt=system_prompt,
        prefs=prefs,
        db=db,
        user_id=paper.user_id,
    ):
        chunks.append(piece)
        yield piece

    full_md = "".join(chunks)
    if full_md.strip():
        cfg = prefs["task_configs"]["micro_rigor"]
        artifact = PaperArtifact(
            paper_id=paper.id,
            user_id=paper.user_id,
            layer_type="micro_section",
            section_key=section_key,
            content_md=full_md,
            model_used=f"{cfg['provider']}/{cfg['model']}",
        )
        db.add(artifact)
        await db.commit()


async def stream_analogy_chat(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None,
    selected_text: str,
    question: str,
    history: list[dict],
) -> AsyncGenerator[str, None]:
    user_ctx = _build_user_context_str(profile)
    prefs = get_effective_model_prefs(profile)

    history_str = ""
    if history:
        history_str = "\n".join(
            f"{'使用者' if m.get('role') == 'user' else '學術大腦'}: {m.get('content', '')}"
            for m in history[-6:]
        )

    system_prompt = (
        "你是一位專精『跨領域類比翻譯』的個人學術伴讀大腦。"
        "使用者框選了論文中的一段陌生內容，請務必使用他在個人檔案中填寫的『最熟悉背景領域』做結構精準的類比解釋，"
        "先給直覺核心，再對照原術語說明差異與界線，避免為了好懂而過度失真。使用繁體中文回答。"
    )
    prompt = f"""{user_ctx}

正在閱讀的論文：《{paper.title}》
摘要背景：{paper.abstract[:800]}

使用者框選的原文段落：
\"\"\"{selected_text}\"\"\"

{f'先前的追問脈絡：{history_str}' if history_str else ''}

使用者這次的問題：{question}"""

    async for piece in model_router.stream_complete(
        task_type="analogy_chat",
        prompt=prompt,
        system_prompt=system_prompt,
        prefs=prefs,
        db=db,
        user_id=paper.user_id,
    ):
        yield piece
