import json
from collections.abc import AsyncGenerator
import pymupdf
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import get_effective_model_prefs, model_router
from app.core.storage import storage_backend
from app.models.paper import Paper, PaperArtifact, PaperBlock
from app.models.user import UserProfile
from app.services.mcp.workspace_service import (
    format_active_workspace_context,
    list_workspace_contexts,
)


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


async def _build_user_context_with_workspace(
    db: AsyncSession,
    user_id: str,
    profile: UserProfile | None,
) -> str:
    base = _build_user_context_str(profile)
    contexts = await list_workspace_contexts(db, user_id, active_only=True)
    ws_str = format_active_workspace_context(contexts, lang=resolve_user_lang(profile))
    if not ws_str:
        return base
    return f"{base}\n{ws_str}\n"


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
    lang = resolve_user_lang(profile)
    use_en = is_english(lang)

    if not force_refresh:
        res = await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.paper_id == paper.id,
                PaperArtifact.user_id == paper.user_id,
                PaperArtifact.layer_type == "macro_overview",
            )
        )
        existing = res.scalar_one_or_none()
        if existing and ((existing.content_json or {}).get("_lang", "zh-TW") == lang):
            return existing

    blocks_res = await db.execute(
        select(PaperBlock)
        .where(PaperBlock.paper_id == paper.id)
        .order_by(PaperBlock.block_index)
    )
    blocks = list(blocks_res.scalars().all())
    context_text = _extract_macro_context(paper, blocks)
    user_ctx = await _build_user_context_with_workspace(db, paper.user_id, profile)
    prefs = get_effective_model_prefs(profile)

    if use_en:
        system_prompt = (
            "You are an academic reading coach skilled at translating dense papers across domains. "
            "Respond in clear, natural English so the reader grasps the soul and value of this paper in 15 seconds. "
            "Ground your analogy in the reader's familiar background domains without distorting technical truth. "
            "For mermaid_diagram, output valid flowchart LR or flowchart TD syntax with double-quoted node labels and no markdown code fences."
        )
        prompt = f"""{user_ctx}

Read the paper abstract and key opening/closing sections below and produce the 15-second macro overview JSON in English:
{context_text}
"""
    else:
        system_prompt = (
            "你是一位擅長跨領域『降維解析』的學術陪讀教練。"
            "請用繁體中文（專有名詞可保留英文原文括號註記）協助使用者在 15 秒內判斷這篇論文的靈魂與價值。"
            "務必結合使用者的『熟悉背景領域』做一個貼切且不失真的類比。"
            "mermaid_diagram 請輸出乾淨的 flowchart LR 或 flowchart TD 語法，節點文字使用雙引號包裹避免語法錯誤，不要包含 markdown code fence。"
        )
        prompt = f"""{user_ctx}

請閱讀以下論文摘要與首尾重點，產出白話總覽解析：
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

    parsed["_lang"] = lang
    if parsed.get("detected_discipline") and paper.primary_discipline in ("General", "Auto-detect"):
        paper.primary_discipline = str(parsed["detected_discipline"])[:120]

    if use_en:
        md_summary = (
            f"### Core Thesis\n{parsed.get('one_line_hook', '')}\n\n"
            f"### Pain Point Story\n{parsed.get('pain_point_story', '')}\n\n"
            f"### Core Mechanism\n{parsed.get('core_trick', '')}\n\n"
            f"### Familiar Analogy\n{parsed.get('familiar_analogy', '')}\n\n"
            f"### Worth Deep Reading For\n{parsed.get('worth_deep_reading_for', '')}"
        )
    else:
        md_summary = (
            f"### 一句話抓重點\n{parsed.get('one_line_hook', '')}\n\n"
            f"### 核心痛點故事\n{parsed.get('pain_point_story', '')}\n\n"
            f"### 解題招式\n{parsed.get('core_trick', '')}\n\n"
            f"### 用你的背景來類比\n{parsed.get('familiar_analogy', '')}\n\n"
            f"### 誰適合深讀\n{parsed.get('worth_deep_reading_for', '')}"
        )

    # Replace previous macro_overview cache so language switches stay clean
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
    lang = resolve_user_lang(profile)
    use_en = is_english(lang)
    others = list(others_res.scalars().all())
    if not others:
        empty_json = {
            "anchors": [],
            "note": (
                "This is one of your earliest seed papers! Once your library has 2+ papers, AI will connect shared ideas, extensions, or cross-domain contrasts automatically."
                if use_en
                else "這是最早匯入的種子論文之一！當你的文獻庫累積到 2 篇以上後，系統會自動標記新論文與你歷史已讀文獻之間的繼承、改良或跨界對立關係。"
            ),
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
    if use_en:
        prompt = f"""New paper currently open:
\"{paper.title}\" ({paper.primary_discipline})
Abstract: {paper.abstract[:1200]}

Other papers in the reader's library:
{others_digest}

Select up to 4 prior papers with meaningful conceptual connections (cross-domain structural analogy, method lineage, refinement, or contrast).
Output JSON in English: {{"anchors": [{{"related_paper_id": "...", "related_title": "...", "relation": "Builds On|Refines|Contrasts|Cross-Domain Analogy", "explanation": "Two plain English sentences explaining why comparing these two papers aids understanding"}}]}}
If there are no clear links, return an empty anchors array."""
        anchor_sys_prompt = "You are an academic knowledge architect helping readers build lasting conceptual anchors. Return valid JSON in English only."
    else:
        prompt = f"""目前正在閱讀的新論文：
《{paper.title}》({paper.primary_discipline})
摘要：{paper.abstract[:1200]}

使用者過去文獻庫裡的其他論文：
{others_digest}

請挑出最多 4 篇與當前論文最有實質概念對照價值的舊論文（包含跨領域的結構類比、方法繼承、改良或觀點對立）。
輸出 JSON 格式：{{"anchors": [{{"related_paper_id": "...", "related_title": "...", "relation": "繼承|改良|對立|跨界同構", "explanation": "用兩句白話說明為什麼這兩篇可以互相參照幫助記憶"}}]}}
若沒有明顯關聯，請回傳空的 anchors 陣列並說明原因。"""
        anchor_sys_prompt = "你是協助研究者建立長期知識錨點的學術記憶架構師。請務必只回傳合法 JSON。"

    result = await model_router.complete(
        task_type="macro_overview",
        prompt=prompt,
        system_prompt=anchor_sys_prompt,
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
    section_key: str | None = None,
    page_number: int | None = None,
) -> AsyncGenerator[str, None]:
    cache_key = f"page:{page_number}" if page_number is not None else (section_key or "Body")

    # Check cache first
    cache_res = await db.execute(
        select(PaperArtifact).where(
            PaperArtifact.paper_id == paper.id,
            PaperArtifact.user_id == paper.user_id,
            PaperArtifact.layer_type == "micro_section",
            PaperArtifact.section_key == cache_key,
        )
    )
    cached = cache_res.scalar_one_or_none()
    if cached:
        yield cached.content_md
        return

    if page_number is not None:
        blocks_res = await db.execute(
            select(PaperBlock)
            .where(PaperBlock.paper_id == paper.id, PaperBlock.page_number == page_number)
            .order_by(PaperBlock.block_index)
        )
        sec_blocks = list(blocks_res.scalars().all())
        target_label = f"第 {page_number} 頁"
    else:
        target_label = section_key or "Body"
        blocks_res = await db.execute(
            select(PaperBlock)
            .where(PaperBlock.paper_id == paper.id, PaperBlock.section_path == target_label)
            .order_by(PaperBlock.block_index)
        )
        sec_blocks = list(blocks_res.scalars().all())
        if not sec_blocks:
            all_res = await db.execute(
                select(PaperBlock)
                .where(PaperBlock.paper_id == paper.id)
                .order_by(PaperBlock.block_index)
            )
            sec_blocks = [
                b for b in all_res.scalars().all() if target_label.lower() in (b.section_path or "").lower()
            ][:25]

    sec_text = "\n\n".join(b.content_md for b in sec_blocks)[:10000]
    if not sec_text.strip():
        yield f"（{target_label} 未偵測到足夠的可解析文字，建議直接反白感興趣的內容進行追問。）"
        return

    user_ctx = await _build_user_context_with_workspace(db, paper.user_id, profile)
    prefs = get_effective_model_prefs(profile)
    use_en = is_english(resolve_user_lang(profile))

    if use_en:
        system_prompt = (
            "You are a rigorous yet deeply intuitive research tutor (Micro Rigor Layer). "
            "Break down this paper section or page in clear English with three distinct sections:\n"
            "1. **Step-by-Step Core Logic** (turn dense reasoning into explicit cause-and-effect steps)\n"
            "2. **Plain-Language Guide to Formulas & Variables** (explain the physical/system meaning of symbols or algorithm parameters)\n"
            "3. **Critical Blind Spots & Hidden Assumptions** (highlight unstated assumptions, boundary cases, or experimental caveats)"
        )
        prompt = f"{user_ctx}\n\nTitle: {paper.title}\nSection: {target_label}\n\nOriginal Content:\n{sec_text}"
    else:
        system_prompt = (
            "你是一位嚴謹但極具教學直覺的學術導師（微觀嚴謹層）。"
            "請用繁體中文對這一段論文章節或頁面做深度拆解，包含三個清晰區塊：\n"
            "1. **核心邏輯步驟拆解**（把抽象推導變成逐步因果）\n"
            "2. **關鍵公式與符號白話解析**（若有公式或變數，逐一解釋物理/系統意義；若無公式則整理核心演算法/參數定義）\n"
            "3. **批判性盲點與假設檢驗**（指出這段設計依賴了哪些隱含假設、實驗或邊界條件可能的盲點）"
        )
        prompt = f"{user_ctx}\n\n內容標題：《{paper.title}》\n區段：《{target_label}》\n\n原文內容：\n{sec_text}"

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
            section_key=cache_key,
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
    user_ctx = await _build_user_context_with_workspace(db, paper.user_id, profile)
    prefs = get_effective_model_prefs(profile)
    use_en = is_english(resolve_user_lang(profile))

    history_str = ""
    if history:
        history_str = "\n".join(
            f"{'User' if m.get('role') == 'user' else 'Tutor'}: {m.get('content', '')}"
            if use_en
            else f"{'使用者' if m.get('role') == 'user' else '學術大腦'}: {m.get('content', '')}"
            for m in history[-6:]
        )

    if use_en:
        system_prompt = (
            "You are a personal research tutor specializing in cross-domain analogies. "
            "The user highlighted an unfamiliar passage. Explain it using their familiar background domains "
            "with structurally accurate intuition first, then map back to the original terms and note where the analogy stops. "
            "Respond in clear, natural English."
        )
        prompt = f"""{user_ctx}

Current paper: \"{paper.title}\"
Abstract context: {paper.abstract[:800]}

Highlighted passage:
\"\"\"{selected_text}\"\"\"

{f'Previous conversation:\n{history_str}' if history_str else ''}

User's question: {question}"""
    else:
        system_prompt = (
            "你是一位專精『跨領域類比解析』的個人學術伴讀大腦。"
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


class TranslatedBlockItem(BaseModel):
    block_id: str
    translated_text: str


class PageTranslationSchema(BaseModel):
    items: list[TranslatedBlockItem]


def _get_pdf_page_dims(paper: Paper, page_number: int) -> tuple[float, float]:
    if not paper.pdf_storage_key:
        return 612.0, 792.0
    try:
        pdf_bytes = storage_backend.read_bytes(paper.pdf_storage_key)
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        try:
            idx = max(0, min(len(doc) - 1, page_number - 1))
            rect = doc[idx].rect
            return float(rect.width or 612.0), float(rect.height or 792.0)
        finally:
            doc.close()
    except Exception:
        return 612.0, 792.0


async def translate_paper_page(
    db: AsyncSession,
    paper: Paper,
    profile: UserProfile | None,
    page_number: int | None = None,
    section_key: str | None = None,
    target_language: str = "繁體中文",
    force: bool = False,
) -> PaperArtifact:
    if page_number is not None:
        scope_label = f"第 {page_number} 頁"
        cache_key = f"page:{page_number}:{target_language}"
    elif section_key:
        scope_label = f"章節《{section_key}》"
        cache_key = f"sec:{section_key}:{target_language}"
    else:
        scope_label = "全文"
        cache_key = f"all:{target_language}"

    if not force:
        res = await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.paper_id == paper.id,
                PaperArtifact.user_id == paper.user_id,
                PaperArtifact.layer_type == "page_translation",
                PaperArtifact.section_key == cache_key,
            )
        )
        existing = res.scalar_one_or_none()
        if existing:
            return existing

    stmt = select(PaperBlock).where(PaperBlock.paper_id == paper.id)
    if page_number is not None:
        stmt = stmt.where(PaperBlock.page_number == page_number)
    elif section_key:
        stmt = stmt.where(PaperBlock.section_path == section_key)
    stmt = stmt.order_by(PaperBlock.block_index)

    target_blocks = [
        b for b in (await db.execute(stmt)).scalars().all() if b.content_md and len(b.content_md.strip()) >= 2
    ]
    if not target_blocks:
        return PaperArtifact(
            id="empty",
            paper_id=paper.id,
            user_id=paper.user_id,
            layer_type="page_translation",
            section_key=cache_key,
            content_json={
                "page_number": page_number,
                "section_key": section_key,
                "cache_key": cache_key,
                "target_language": target_language,
                "items": [],
            },
            content_md="此區段無可翻譯的文字區塊。",
            model_used="system/none",
        )

    pw, ph = 612.0, 792.0
    if paper.pdf_storage_key and page_number is not None:
        first_bbox = next((b.bbox for b in target_blocks if b.bbox and "pw" in b.bbox), None)
        if first_bbox:
            pw = float(first_bbox["pw"])
            ph = float(first_bbox["ph"])
        else:
            pw, ph = _get_pdf_page_dims(paper, page_number)

    prefs = get_effective_model_prefs(profile)
    system_prompt = (
        f"你是一位精準的多語專業翻譯專家。請將提供的段落逐一翻譯為流暢自然的「{target_language}」。"
        "若目標語言為中文或非英文，請在必要時保留關鍵專有名詞英文於括號中以利對照；數學變數、時間戳 [mm:ss] 與公式維持原樣不可亂改。"
        "請嚴格回傳 JSON，每個輸入的 block_id 都要有一筆對應的 translated_text。"
    )

    # Batch blocks (25 per request) so long articles, videos, or EPUB chapters never truncate
    translated_map: dict[str, str] = {}
    last_model_used = "cloud"
    batch_size = 25
    for start_idx in range(0, len(target_blocks), batch_size):
        batch = target_blocks[start_idx : start_idx + batch_size]
        input_items = [
            {"block_id": b.id, "block_type": b.block_type, "text": b.content_md}
            for b in batch
        ]
        prompt = (
            f"作品：《{paper.title}》{scope_label}\n\n"
            f"請將以下 JSON 陣列中的每一個區塊翻譯為「{target_language}」：\n"
            f"{json.dumps(input_items, ensure_ascii=False)}"
        )
        result = await model_router.complete(
            task_type="macro_overview",
            prompt=prompt,
            system_prompt=system_prompt,
            prefs=prefs,
            response_schema=PageTranslationSchema.model_json_schema(),
            db=db,
            user_id=paper.user_id,
        )
        last_model_used = f"{result.provider}/{result.model}"
        try:
            raw_text = result.text.strip()
            if raw_text.startswith("```"):
                raw_text = raw_text.split("\n", 1)[-1].rsplit("```", 1)[0]
            parsed = json.loads(raw_text)
            for it in parsed.get("items", []):
                if it.get("block_id"):
                    translated_map[str(it["block_id"])] = str(it.get("translated_text", ""))
        except Exception:
            if len(batch) == 1:
                translated_map[batch[0].id] = result.text.strip()

    merged_items = []
    md_lines = []
    for b in target_blocks:
        tr = translated_map.get(b.id, "") or b.content_md
        norm_bbox = None
        if paper.pdf_storage_key and b.bbox and all(k in b.bbox for k in ("x0", "y0", "x1", "y1")):
            x0 = max(0.0, float(b.bbox["x0"]) / pw)
            y0 = max(0.0, float(b.bbox["y0"]) / ph)
            w = max(0.02, min(1.0 - x0, (float(b.bbox["x1"]) - float(b.bbox["x0"])) / pw))
            h = max(0.015, min(1.0 - y0, (float(b.bbox["y1"]) - float(b.bbox["y0"])) / ph))
            norm_bbox = {
                "x": round(x0, 4),
                "y": round(y0, 4),
                "w": round(w, 4),
                "h": round(h, 4),
            }
        merged_items.append(
            {
                "block_id": b.id,
                "block_type": b.block_type,
                "section_path": b.section_path,
                "page_number": b.page_number,
                "original": b.content_md,
                "translated": tr,
                "norm_bbox": norm_bbox,
            }
        )
        md_lines.append(f"**原文**：{b.content_md}\n\n**譯文**：{tr}")

    if force:
        old_res = await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.paper_id == paper.id,
                PaperArtifact.user_id == paper.user_id,
                PaperArtifact.layer_type == "page_translation",
                PaperArtifact.section_key == cache_key,
            )
        )
        for old in old_res.scalars().all():
            await db.delete(old)

    artifact = PaperArtifact(
        paper_id=paper.id,
        user_id=paper.user_id,
        layer_type="page_translation",
        section_key=cache_key,
        content_json={
            "page_number": page_number,
            "section_key": section_key,
            "cache_key": cache_key,
            "target_language": target_language,
            "items": merged_items,
        },
        content_md="\n\n---\n\n".join(md_lines),
        model_used=last_model_used,
    )
    db.add(artifact)
    await db.commit()
    await db.refresh(artifact)
    return artifact
