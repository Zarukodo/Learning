import json
import logging
import re
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.models.paper import Paper, PaperArtifact, PaperSkeleton
from app.models.user import UserProfile
from app.services.mcp.brain_service import search_papers_by_problem_structure

logger = logging.getLogger(__name__)


class _LlmChatMatchSchema(BaseModel):
    paper_id: str
    reason: str


class _LlmChatSearchSchema(BaseModel):
    reply: str
    matches: list[_LlmChatMatchSchema]


def _extract_search_terms(query: str) -> list[str]:
    q = (query or "").strip().lower()
    if not q:
        return []
    terms: list[str] = []
    # Alphanumeric words (2+ chars)
    for tok in re.findall(r"[a-z0-9_.\-]{2,}", q):
        if tok not in terms:
            terms.append(tok)
    # CJK sequences & 2-char bigrams for better Chinese matching
    for seq in re.findall(r"[\u4e00-\u9fff]{2,}", q):
        if seq not in terms:
            terms.append(seq)
        if len(seq) > 2:
            for i in range(len(seq) - 1):
                bg = seq[i : i + 2]
                if bg not in terms:
                    terms.append(bg)
    return terms


def _compute_lexical_boost(
    query: str,
    terms: list[str],
    paper: Paper,
    hook: str,
    skel: PaperSkeleton | None,
    notes_text: str,
) -> tuple[float, list[str]]:
    title_low = (paper.title or "").lower()
    disc_low = (paper.primary_discipline or "").lower()
    abs_low = (paper.abstract or "").lower()
    hook_low = (hook or "").lower()
    venue_low = (paper.venue or "").lower()
    authors_low = " ".join(str(a) for a in (paper.authors or [])).lower()
    skel_low = (
        f"{skel.core_tension} {skel.mechanism_pattern} {skel.abstract_analogy} "
        f"{' '.join(skel.keywords_de_domainized or [])}"
        if skel
        else ""
    ).lower()
    notes_low = (notes_text or "").lower()

    score = 0.0
    matched_areas: list[str] = []
    q_low = (query or "").strip().lower()

    if q_low and len(q_low) >= 2:
        if q_low in title_low:
            score += 0.95
            matched_areas.append("title")
        elif q_low in hook_low or q_low in abs_low or q_low in skel_low:
            score += 0.65
            matched_areas.append("summary")
        elif q_low in notes_low:
            score += 0.55
            matched_areas.append("notes")

    if not terms:
        return score, matched_areas

    hit_count = 0
    for term in terms:
        matched_this = False
        if term in title_low:
            score += 0.36
            matched_this = True
            if "title" not in matched_areas:
                matched_areas.append("title")
        if term in disc_low or term in venue_low or term in authors_low:
            score += 0.24
            matched_this = True
            if "metadata" not in matched_areas:
                matched_areas.append("metadata")
        if term in hook_low or term in abs_low or term in skel_low:
            score += 0.18
            matched_this = True
            if "summary" not in matched_areas:
                matched_areas.append("summary")
        if term in notes_low:
            score += 0.16
            matched_this = True
            if "notes" not in matched_areas:
                matched_areas.append("notes")
        if matched_this:
            hit_count += 1

    if hit_count > 1:
        score += min(0.4, (hit_count - 1) * 0.08)

    return round(score, 4), matched_areas


def _stage_label(stage: str, use_en: bool) -> str:
    if use_en:
        return {"stardust": "To Explore", "star": "Studying", "transformed": "Finished"}.get(
            stage, stage
        )
    return {"stardust": "待探索", "star": "正在研讀", "transformed": "已學會"}.get(stage, stage)


async def chat_search_user_library(
    db: AsyncSession,
    user_id: str,
    *,
    query: str,
    history: list[dict[str, str]] | None = None,
    top_k: int = 5,
) -> dict[str, Any]:
    """Conversational AI search across the user's personal library."""
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    lang = resolve_user_lang(profile)
    use_en = is_english(lang)
    prefs = get_effective_model_prefs(profile)

    papers = list(
        (
            await db.execute(
                select(Paper)
                .where(Paper.user_id == user_id)
                .order_by(Paper.updated_at.desc())
            )
        )
        .scalars()
        .all()
    )

    if not papers:
        return {
            "reply": (
                "Your personal library is currently empty. Import a PDF, web article, or save a book from the Shared Pool first, then ask me to help find it!"
                if use_en
                else "你的個人藏書庫目前還是空的。先匯入 PDF、文章連結，或從共用探索池收藏幾本書，我就能幫你對話找文章！"
            ),
            "matches": [],
            "used_llm": False,
            "model_used": "",
        }

    papers_by_id = {p.id: p for p in papers}
    paper_ids = [p.id for p in papers]

    skels_by_id: dict[str, PaperSkeleton] = {
        s.paper_id: s
        for s in (
            await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id.in_(paper_ids)))
        )
        .scalars()
        .all()
    }

    hooks_by_id: dict[str, str] = {}
    notes_by_id: dict[str, list[str]] = {}
    art_rows = (
        await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.user_id == user_id,
                PaperArtifact.paper_id.in_(paper_ids),
                PaperArtifact.layer_type.in_(("macro_overview", "user_highlight", "qa_note")),
            )
        )
    ).scalars().all()
    for art in art_rows:
        if art.layer_type == "macro_overview" and art.content_json:
            hook = art.content_json.get("one_line_hook")
            if hook:
                hooks_by_id[art.paper_id] = str(hook)
        elif art.layer_type in ("user_highlight", "qa_note") and art.content_md:
            notes_by_id.setdefault(art.paper_id, []).append(art.content_md[:300])

    # Combine recent user turns with current query for contextual follow-ups
    hist_list = history or []
    recent_user_turns = [
        str(m.get("content", "")).strip()
        for m in hist_list[-6:]
        if m.get("role") == "user" and str(m.get("content", "")).strip()
    ][-3:]
    combined_query = "\n".join([*recent_user_turns, query.strip()]).strip()

    # Semantic + structural retrieval from personal library only
    sem_scores: dict[str, float] = {}
    try:
        sem_res = await search_papers_by_problem_structure(
            db,
            user_id,
            problem_description=combined_query,
            cross_domain_only=False,
            top_k=min(len(papers), 20),
            include_catalog=False,
            scope="full_library",
        )
        for item in sem_res.get("results", []):
            pid = str(item.get("paper_id") or "")
            if pid:
                sem_scores[pid] = float(item.get("score") or 0.0)
    except Exception as exc:
        logger.warning("Semantic library search fallback: %s", exc)

    terms = _extract_search_terms(combined_query)
    scored: list[dict[str, Any]] = []
    for p in papers:
        hook = hooks_by_id.get(p.id, "")
        skel = skels_by_id.get(p.id)
        notes_text = " ".join(notes_by_id.get(p.id, []))
        lex_boost, areas = _compute_lexical_boost(
            query, terms, p, hook, skel, notes_text
        )
        sem = max(0.0, sem_scores.get(p.id, 0.0))
        total_score = round(lex_boost + sem * 0.85, 4)
        scored.append(
            {
                "paper": p,
                "hook": hook,
                "skel": skel,
                "notes_text": notes_text,
                "areas": areas,
                "lex_boost": lex_boost,
                "sem_score": sem,
                "score": total_score,
            }
        )

    scored.sort(key=lambda x: (-x["score"], -x["lex_boost"], x["paper"].title.lower()))
    shortlist = scored[: min(12, len(scored))]

    # Prepare candidate digest for conversational LLM selection
    digest_lines: list[str] = []
    for item in shortlist:
        p: Paper = item["paper"]
        skel: PaperSkeleton | None = item["skel"]
        notes_preview = item["notes_text"][:220].replace("\n", " ")
        digest_lines.append(
            f"- paper_id: {p.id}\n"
            f"  title: {p.title}\n"
            f"  discipline: {p.primary_discipline} | stage: {_stage_label(p.lifecycle_stage, use_en)} | "
            f"year: {p.published_year or 'N/A'} | venue: {p.venue or 'N/A'}\n"
            f"  hook: {item['hook'] or (p.abstract[:220] if p.abstract else '')}\n"
            f"  skeleton: {(skel.core_tension + ' / ' + skel.mechanism_pattern)[:220] if skel else ''}\n"
            f"  notes_excerpt: {notes_preview}"
        )

    history_lines = "\n".join(
        f"{'User' if m.get('role') == 'user' else 'Assistant'}: {str(m.get('content', ''))[:400]}"
        for m in hist_list[-6:]
        if m.get("content")
    )

    k = max(1, min(10, int(top_k)))
    try:
        sys_prompt = (
            "You are a warm, helpful personal library assistant helping the user locate specific articles in their own collection. "
            "ONLY select paper_id values from the provided candidate list. Never invent papers or IDs. "
            "Reply naturally in English, explain concisely why each matched article fits what they described, and return up to top_k matches ordered by relevance."
            if use_en
            else "你是一位親切、敏銳的個人書房管理員，協助用戶從自己的藏書庫中找到特定文章。"
            "你只能從提供的候選清單中挑選真實存在的 paper_id，絕不可捏造不存在的文章或 ID。"
            "請用自然、簡潔的繁體中文回覆（像聊天一樣），挑出最符合描述的文章（最多 top_k 篇），並說明每篇為何符合用戶描述。"
        )
        prompt = (
            f"Conversation history:\n{history_lines or '(none)'}\n\n"
            f"Current user message: {query}\n"
            f"Requested max matches (top_k): {k}\n\n"
            f"Candidate papers from the user's personal library ({len(papers)} total in library):\n"
            + "\n".join(digest_lines)
        )
        res = await model_router.complete(
            task_type="qa_chat",
            prompt=prompt,
            system_prompt=sys_prompt,
            prefs=prefs,
            response_schema=_LlmChatSearchSchema.model_json_schema(),
            db=db,
            user_id=user_id,
        )
        raw = res.text.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        parsed = json.loads(raw)

        matches_out: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        score_lookup = {it["paper"].id: it["score"] for it in shortlist}
        for m in parsed.get("matches", []):
            pid = str(m.get("paper_id") or "").strip()
            if not pid or pid in seen_ids or pid not in papers_by_id:
                continue
            seen_ids.add(pid)
            p = papers_by_id[pid]
            matches_out.append(
                {
                    "paper_id": p.id,
                    "title": p.title,
                    "primary_discipline": p.primary_discipline,
                    "lifecycle_stage": p.lifecycle_stage,
                    "source_type": p.source_type,
                    "published_year": p.published_year,
                    "venue": p.venue or "",
                    "macro_hook": hooks_by_id.get(p.id),
                    "reason": str(m.get("reason") or "").strip(),
                    "score": score_lookup.get(p.id, 0.0),
                }
            )
            if len(matches_out) >= k:
                break

        reply_text = str(parsed.get("reply") or "").strip()
        if not reply_text:
            reply_text = (
                f"I found {len(matches_out)} matching article(s) in your library."
                if use_en
                else f"我在你的藏書庫裡找到了 {len(matches_out)} 篇符合你描述的文章："
            )

        return {
            "reply": reply_text,
            "matches": matches_out,
            "used_llm": True,
            "model_used": f"{res.provider}/{res.model}",
        }
    except (ModelConfigError, Exception) as exc:
        logger.info("Library chat search deterministic fallback: %s", exc)

    # Deterministic fallback when no LLM key is configured or on transient error
    positive = [it for it in shortlist if it["score"] > 0.05]
    chosen = (positive or shortlist)[:k]

    def _build_reason(it: dict[str, Any]) -> str:
        p: Paper = it["paper"]
        areas = it["areas"]
        if use_en:
            if "title" in areas:
                return f"Title matches your query ({p.primary_discipline})."
            if "notes" in areas:
                return f"Matches terms inside your highlights or Q&A notes ({p.primary_discipline})."
            if "summary" in areas or it["hook"]:
                return it["hook"] or f"Summary/abstract relates to your description ({p.primary_discipline})."
            return f"Closest semantic match in {p.primary_discipline}."
        if "title" in areas:
            return f"標題直接吻合你的關鍵描述（{p.primary_discipline}）。"
        if "notes" in areas:
            return f"你的畫線或問答筆記中包含相關內容（{p.primary_discipline}）。"
        if "summary" in areas or it["hook"]:
            return it["hook"] or f"摘要與核心問題結構最貼近你的描述（{p.primary_discipline}）。"
        return f"依據語意與學科關聯度從「{p.primary_discipline}」找到的最相近文章。"

    matches_fb = [
        {
            "paper_id": it["paper"].id,
            "title": it["paper"].title,
            "primary_discipline": it["paper"].primary_discipline,
            "lifecycle_stage": it["paper"].lifecycle_stage,
            "source_type": it["paper"].source_type,
            "published_year": it["paper"].published_year,
            "venue": it["paper"].venue or "",
            "macro_hook": it["hook"] or None,
            "reason": _build_reason(it),
            "score": it["score"],
        }
        for it in chosen
    ]

    if positive:
        reply_fb = (
            f"I searched your {len(papers)} saved items and found {len(matches_fb)} strong match(es) for \"{query}\":"
            if use_en
            else f"我幫你翻找了書庫裡的 {len(papers)} 篇文章，找到 {len(matches_fb)} 篇最貼近「{query}」的收藏："
        )
    else:
        reply_fb = (
            f"I didn't see an exact keyword match for \"{query}\" across your {len(papers)} items, so here are the closest candidates in your library:"
            if use_en
            else f"書庫的 {len(papers)} 篇文章裡沒有完全字面吻合「{query}」的標題，先為你列出最接近的幾篇參考（設定 AI 金鑰後可啟用更精準的語意對話篩選）："
        )

    return {
        "reply": reply_fb,
        "matches": matches_fb,
        "used_llm": False,
        "model_used": "local/hybrid",
    }
