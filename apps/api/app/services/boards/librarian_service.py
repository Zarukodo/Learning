from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.nebula import GraphEdge
from app.models.paper import Paper, PaperSkeleton
from app.models.user import UserProfile
from app.services.boards.board_service import (
    compile_board_briefing,
    get_board_detail,
    list_inbox_items,
    resolve_board_paper_ids,
)
from app.services.mcp.brain_service import search_papers_by_problem_structure


async def suggest_supplements(
    db: AsyncSession,
    user_id: str,
    board_id: str,
    *,
    query: str | None = None,
    top_k: int = 3,
) -> dict[str, Any]:
    """Standby AI Librarian: search personal library for helpful supplements missing from the board."""
    board = await get_board_detail(db, user_id, board_id)
    existing_pids = set(
        await resolve_board_paper_ids(db, user_id, board_id, included_only=False)
    )
    existing_stances = {it["stance"] for it in board["items"]}

    query_parts = [board["title"], board.get("description", ""), board.get("handoff_note", "")]
    if query:
        query_parts.append(query)
    for it in board["items"][:6]:
        if it.get("ref_title"):
            query_parts.append(it["ref_title"])
        if it.get("user_note"):
            query_parts.append(it["user_note"])
    combined_query = "\n".join(p for p in query_parts if p).strip() or board["title"]

    # Force full personal library search without external catalog to keep librarian grounded in user's books
    search_res = await search_papers_by_problem_structure(
        db,
        user_id,
        problem_description=combined_query,
        cross_domain_only=False,
        top_k=max(top_k + len(existing_pids) + 3, 8),
        include_catalog=False,
        scope="full_library",
    )

    suggestions: list[dict[str, Any]] = []
    needs_counter = "devils_advocate" not in existing_stances
    for r in search_res.get("results", []):
        pid = r.get("paper_id")
        if not pid or pid in existing_pids:
            continue
        rec_stance = "devils_advocate" if needs_counter else (
            "analogy_only" if r.get("structure_score", 0) > r.get("domain_score", 0) + 0.08 else "must_follow"
        )
        if rec_stance == "devils_advocate":
            needs_counter = False
        reason_parts = []
        if r.get("core_tension"):
            reason_parts.append(f"核心問題：{r['core_tension'][:120]}")
        if r.get("constraints_and_tradeoffs") and rec_stance == "devils_advocate":
            reason_parts.append(f"可補充限制／反例視角：{r['constraints_and_tradeoffs'][:100]}")
        elif r.get("mechanism_pattern"):
            reason_parts.append(f"解題思路：{r['mechanism_pattern'][:110]}")

        suggestions.append(
            {
                "paper_id": pid,
                "title": r.get("title", ""),
                "primary_discipline": r.get("primary_discipline", "General"),
                "score": r.get("score", 0.0),
                "recommended_stance": rec_stance,
                "reason": "；".join(reason_parts) or "與此白板主題在問題結構上相通，適合補上白板對照。",
            }
        )
        if len(suggestions) >= top_k:
            break

    return {
        "board_id": board_id,
        "board_title": board["title"],
        "suggestions": suggestions,
        "message": (
            f"我在你的書庫裡幫這張白板挑了 {len(suggestions)} 篇可能用得上的資料，可以一鍵貼上白板。"
            if suggestions
            else "你的書庫裡暫時沒有尚未貼上白板的相關文獻了，或是可以匯入新文章後再叫我。"
        ),
    }


async def audit_board(
    db: AsyncSession,
    user_id: str,
    board_id: str,
) -> dict[str, Any]:
    """Standby AI Librarian: check stance balance, contradictions, missing notes, and optional LLM review."""
    board = await get_board_detail(db, user_id, board_id)
    briefing = await compile_board_briefing(db, user_id, board_id)
    paper_ids = await resolve_board_paper_ids(db, user_id, board_id, included_only=True)

    checks: list[dict[str, str]] = []
    stances = [it["stance"] for it in board["items"] if it["included_in_briefing"]]

    if not board["items"]:
        checks.append(
            {
                "level": "warning",
                "title": "白板目前還是空的",
                "detail": "先從左側選書籃挑 2～5 篇相關資料貼上白板，就能開始整理與預覽。",
            }
        )
    else:
        if "devils_advocate" not in stances and len(stances) >= 2:
            checks.append(
                {
                    "level": "tip",
                    "title": "缺少反方檢核視角",
                    "detail": "目前的資料都偏向支持或參考基準，建議把其中一篇改標為「反方檢核」或請我幫你找反例，避免盲點。",
                }
            )
        if not board.get("handoff_note"):
            checks.append(
                {
                    "level": "tip",
                    "title": "還沒寫交辦備註",
                    "detail": "在白板上方補上一句這次最想解決的問題，外部助手會更清楚重點。",
                }
            )

        notes_missing = sum(
            1 for it in board["items"] if it["included_in_briefing"] and not it.get("user_note")
        )
        if notes_missing > 0:
            checks.append(
                {
                    "level": "info",
                    "title": f"有 {notes_missing} 張卡片尚未寫白板註記",
                    "detail": "為每張卡片補上一句「我為什麼選這篇」，能大幅減少外部助手誤讀。",
                }
            )

    if len(paper_ids) >= 2:
        contradicts = (
            await db.execute(
                select(GraphEdge).where(
                    GraphEdge.user_id == user_id,
                    GraphEdge.relation_type == "contradicts",
                    GraphEdge.source_node_type == "paper",
                    GraphEdge.target_node_type == "paper",
                    GraphEdge.source_node_id.in_(paper_ids),
                    GraphEdge.target_node_id.in_(paper_ids),
                )
            )
        ).scalars().all()
        if contradicts:
            checks.append(
                {
                    "level": "warning",
                    "title": f"偵測到 {len(contradicts)} 組已知觀點對立",
                    "detail": contradicts[0].explanation_md[:180]
                    or "你的知識星圖已標記這幾篇文獻之間存在對立觀點，討論時請特別留意前提條件。",
                }
            )

    if briefing["total_chars"] > 18000:
        checks.append(
            {
                "level": "tip",
                "title": "簡報包篇幅偏長",
                "detail": "部分輔助文獻可改為「僅用我的筆記」或「跨領域借鏡」，能讓工作助手更聚焦核心。",
            }
        )

    if not checks:
        checks.append(
            {
                "level": "ok",
                "title": "白板結構均衡且清晰",
                "detail": "材料角色清楚、份量適中，可以直接設為活躍白板或一鍵複製簡報包交給助手。",
            }
        )

    # Optional LLM deeper observation if user configured a model
    ai_note: str | None = None
    if board["items"]:
        profile = (
            await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
        ).scalar_one_or_none()
        lang = resolve_user_lang(profile)
        prefs = get_effective_model_prefs(profile)
        try:
            prompt_text = (
                f"以下是一張知識任務白板目前編譯後的簡報內容（請在 150 字內以繁體中文溫和、具體地指出："
                f"1) 還有哪個推論環節或前提需要確認；2) 下一步可以請外部助手優先比較什麼）：\n\n"
                f"{briefing['briefing_md'][:5000]}"
                if not is_english(lang)
                else f"Review this curated whiteboard briefing concisely (under 120 words), noting one potential blind spot and one helpful next comparison:\n\n{briefing['briefing_md'][:5000]}"
            )
            res = await model_router.complete(
                task_type="academic_brain_mcp",
                prompt=prompt_text,
                system_prompt="You are a polite, grounded standby AI librarian helping a researcher review their curated knowledge board without rewriting their notes.",
                prefs=prefs,
                db=db,
                user_id=user_id,
            )
            ai_note = res.text.strip()
        except ModelConfigError:
            ai_note = None
        except Exception:
            ai_note = None

    return {
        "board_id": board_id,
        "board_title": board["title"],
        "checks": checks,
        "ai_observation": ai_note,
    }


async def triage_inbox(
    db: AsyncSession,
    user_id: str,
    board_id: str | None = None,
) -> dict[str, Any]:
    """Standby AI Librarian: summarize pending items in Return Staging Inbox with next-step hints."""
    pending = await list_inbox_items(db, user_id, board_id=board_id, status="pending")
    items_summary: list[dict[str, Any]] = []
    for it in pending:
        if it["entry_type"] == "supplement_suggestion" and it.get("suggested_paper_id"):
            rec = "建議「貼上白板」：外部助手在討論中發現你需要這篇延伸參考。"
            rec_action = "approve_to_board"
        elif it["entry_type"] == "paper_note":
            rec = "建議「存為論文筆記」：可直接掛回該篇論文的問答筆記區。"
            rec_action = "approve_to_paper_note"
        else:
            rec = "建議「收入知識星圖」或「貼上白板」：這是外部協作後沉澱的結晶草稿。"
            rec_action = "approve_to_nebula"

        items_summary.append(
            {
                "inbox_id": it["id"],
                "title": it["title"],
                "entry_type": it["entry_type"],
                "source_agent": it["source_agent"],
                "recommendation": rec,
                "recommended_action": rec_action,
            }
        )

    return {
        "pending_count": len(pending),
        "items": items_summary,
        "message": (
            f"收件匣裡有 {len(pending)} 筆待你拍板的外部回饋，由你決定要不要寫回書庫。"
            if pending
            else "歸還收件匣目前乾乾淨淨，沒有待審項目。"
        ),
    }


async def chat_with_librarian(
    db: AsyncSession,
    user_id: str,
    *,
    board_id: str | None,
    message: str,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Interactive Q&A with the standby AI Librarian grounded in the active/selected board."""
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    lang = resolve_user_lang(profile)
    prefs = get_effective_model_prefs(profile)

    board_context = ""
    board_title = "個人書庫"
    if board_id:
        briefing = await compile_board_briefing(db, user_id, board_id)
        board_title = briefing["title"]
        board_context = briefing["briefing_md"][:6000]
    else:
        papers = (
            await db.execute(
                select(Paper.title, Paper.primary_discipline)
                .where(Paper.user_id == user_id)
                .order_by(Paper.created_at.desc())
                .limit(15)
            )
        ).all()
        board_context = "最近書庫藏書：\n" + "\n".join(
            f"- 《{t}》 ({d})" for t, d in papers
        )

    hist_lines = []
    for h in (history or [])[-6:]:
        role = h.get("role", "user")
        content = h.get("content", "")
        if content:
            hist_lines.append(f"{role}: {content[:400]}")
    hist_str = "\n".join(hist_lines)

    system_prompt = (
        "你是 LearningLibrary 書房裡的「AI 圖書管理員助手」，平時在旁待命，只有在使用者呼叫時才提供溫和、條理清晰的協助。\n"
        "請嚴格根據目前白板（或書庫）上的資料回答，明確標註文獻標題，不擅自替使用者改寫結論；若白板上資料不足，可主動建議使用者點「幫我從書庫補書」。"
        if not is_english(lang)
        else "You are the polite standby AI Librarian in LearningLibrary. Ground answers strictly in the current Knowledge Board context, cite titles clearly, and never overwrite user conclusions."
    )
    prompt = (
        f"【當前對象：{board_title}】\n{board_context}\n\n"
        + (f"【近期對話】\n{hist_str}\n\n" if hist_str else "")
        + f"【使用者提問】\n{message}"
    )

    try:
        res = await model_router.complete(
            task_type="analogy_chat",
            prompt=prompt,
            system_prompt=system_prompt,
            prefs=prefs,
            db=db,
            user_id=user_id,
        )
        return {
            "reply": res.text.strip(),
            "model_used": f"{res.provider}/{res.model}",
            "used_fallback": False,
        }
    except ModelConfigError:
        # Clean deterministic standby reply when user hasn't configured an LLM key yet
        if board_id:
            sup = await suggest_supplements(db, user_id, board_id, query=message, top_k=2)
            titles = "、".join(f"《{s['title']}》" for s in sup["suggestions"])
            fallback = (
                f"目前尚未設定對話 AI 模型金鑰，但我已用本機關鍵字與結構幫你檢查《{board_title}》："
                + (f"\n書庫裡有這幾篇跟你的問題相關：{titles}，你可以點擊上方「幫我從書庫補書」直接貼上白板。" if titles else "\n你可以先使用上方「體檢這張白板」或「一鍵複製簡報包」交給外部助手討論。")
            )
        else:
            fallback = "目前尚未設定對話 AI 模型金鑰；請先在「整理知識」建立或開啟一張玻璃白板，我就能在旁幫你檢索補書與體檢結構。"
        return {
            "reply": fallback,
            "model_used": "local-standby",
            "used_fallback": True,
        }
