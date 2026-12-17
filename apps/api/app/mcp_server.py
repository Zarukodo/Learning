import argparse
import asyncio
import json
import logging
import os
import re
import sys
import time
from contextvars import ContextVar
from pathlib import Path
from typing import Any

import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.lowlevel.helper_types import ReadResourceContents
from mcp.server.stdio import stdio_server
from sqlalchemy import select

import app.models  # noqa: F401 - register all ORM tables
from app.core import database as db_mod
from app.core.model_router import ModelConfigError
from app.models.user import UserProfile
from app.services.mcp import (
    McpAuthError,
    McpNotFoundError,
    McpPermissionError,
    McpPrincipal,
    McpRateLimitError,
    authenticate_mcp_token,
    check_rate_limit,
    consult_academic_brain,
    get_active_board_guide,
    get_boards_list_for_mcp,
    get_effective_mcp_prefs,
    get_insights_list,
    get_library_index,
    get_nebula_neighbors,
    get_paper_details_and_notes,
    get_paper_multiscale,
    get_paper_skeleton,
    get_taste_profile,
    record_audit_log,
    request_librarian_supplement_via_mcp,
    require_scope,
    save_insight_card_via_mcp,
    search_papers_by_problem_structure,
    submit_to_return_inbox_via_mcp,
    sync_workspace_context,
)

logger = logging.getLogger("app.mcp_server")

current_principal: ContextVar[McpPrincipal | None] = ContextVar(
    "mcp_current_principal", default=None
)
current_transport: ContextVar[str] = ContextVar("mcp_current_transport", default="stdio")
current_client_name: ContextVar[str] = ContextVar("mcp_current_client_name", default="")

_PAPER_MULTISCALE_RE = re.compile(r"^nebula://paper/([^/]+)/multiscale$")
_PAPER_SKELETON_RE = re.compile(r"^nebula://paper/([^/]+)/skeleton$")
_NEBULA_NEIGHBORS_RE = re.compile(r"^nebula://nebula/neighbors/([^/]+)$")


def configure_mcp_logging(log_dir: Path | None = None) -> None:
    """Route all logging to stderr and data/mcp.log so stdout stays pure JSON-RPC."""
    target_dir = log_dir or Path("data")
    target_dir.mkdir(parents=True, exist_ok=True)
    log_path = target_dir / "mcp.log"

    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)

    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    file_handler = logging.FileHandler(log_path, encoding="utf-8")
    file_handler.setFormatter(fmt)
    root.addHandler(file_handler)

    if sys.stderr is not None:
        err_handler = logging.StreamHandler(sys.stderr)
        err_handler.setFormatter(fmt)
        root.addHandler(err_handler)

    root.setLevel(logging.INFO)


async def _get_prefs(db, user_id: str) -> dict[str, Any]:
    prof = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    return get_effective_mcp_prefs(prof)


def _require_principal() -> McpPrincipal:
    principal = current_principal.get()
    if principal is None:
        raise McpAuthError("Unauthenticated MCP context: valid NEBULA_MCP_TOKEN required.")
    return principal


def create_mcp_server() -> Server:
    server = Server("learning-library-nebula")

    @server.list_resources()
    async def handle_list_resources() -> list[types.Resource]:
        return [
            types.Resource(
                uri="nebula://board/active",
                name="Active Knowledge Whiteboard Briefing",
                description="取得目前活躍玻璃白板（「整理知識」）的導覽地圖、角色標籤、交辦備註與透明簡報包",
                mimeType="application/json",
            ),
            types.Resource(
                uri="nebula://boards/list",
                name="Knowledge Boards List",
                description="取得使用者的所有整理知識任務白板清單",
                mimeType="application/json",
            ),
            types.Resource(
                uri="nebula://library/index",
                name="Personal Library Index",
                description="個人文獻庫索引（含標題、領域、進度 stardust/star/transformed、一句話摘要與建立時間）",
                mimeType="application/json",
            ),
            types.Resource(
                uri="nebula://insights/list",
                name="Insight Cards List",
                description="使用者的想法卡片清單（雙論文概念碰撞結晶、研究問題樹與閱讀洞見）",
                mimeType="application/json",
            ),
            types.Resource(
                uri="nebula://taste/profile",
                name="Researcher Taste Profile",
                description="使用者的興趣範圍、熟悉背景領域、五維閱讀品味摘要與當前外部工作區任務",
                mimeType="application/json",
            ),
        ]

    @server.list_resource_templates()
    async def handle_list_resource_templates() -> list[types.ResourceTemplate]:
        return [
            types.ResourceTemplate(
                uriTemplate="nebula://paper/{paper_id}/multiscale",
                name="Paper Multiscale Content",
                description="取得指定論文完整分層內容（白話總覽 macro_overview、章節解析快取與畫線／問答筆記）",
                mimeType="application/json",
            ),
            types.ResourceTemplate(
                uriTemplate="nebula://paper/{paper_id}/skeleton",
                name="Paper Problem Skeleton",
                description="取得指定論文抽離專有名詞的問題骨架 JSON（core_tension、mechanism_pattern 等）",
                mimeType="application/json",
            ),
            types.ResourceTemplate(
                uriTemplate="nebula://nebula/neighbors/{paper_id}",
                name="Nebula Graph Neighbors",
                description="取得指定論文在知識星圖上的鄰居、段落交聯摘錄與語意關係類型",
                mimeType="application/json",
            ),
        ]

    @server.read_resource()
    async def handle_read_resource(uri: Any) -> list[ReadResourceContents]:
        uri_str = str(uri)
        principal = _require_principal()
        transport = current_transport.get()
        client_name = current_client_name.get()
        t0 = time.perf_counter()
        status = "ok"
        ref_ids: list[str] = []

        async with db_mod.AsyncSessionLocal() as db:
            try:
                require_scope(principal, "read:library")
                prefs = await _get_prefs(db, principal.user_id)
                await check_rate_limit(db, principal, prefs, is_deep_consult=False)

                if uri_str == "nebula://board/active":
                    payload = await get_active_board_guide(db, principal.user_id)
                elif uri_str == "nebula://boards/list":
                    payload = await get_boards_list_for_mcp(db, principal.user_id)
                elif uri_str == "nebula://library/index":
                    payload = await get_library_index(db, principal.user_id)
                elif uri_str == "nebula://insights/list":
                    payload = await get_insights_list(db, principal.user_id)
                elif uri_str == "nebula://taste/profile":
                    payload = await get_taste_profile(db, principal.user_id)
                elif m := _PAPER_MULTISCALE_RE.match(uri_str):
                    pid = m.group(1)
                    ref_ids = [pid]
                    payload = await get_paper_multiscale(db, principal.user_id, pid)
                elif m := _PAPER_SKELETON_RE.match(uri_str):
                    pid = m.group(1)
                    ref_ids = [pid]
                    payload = await get_paper_skeleton(db, principal.user_id, pid)
                elif m := _NEBULA_NEIGHBORS_RE.match(uri_str):
                    pid = m.group(1)
                    ref_ids = [pid]
                    payload = await get_nebula_neighbors(db, principal.user_id, pid)
                elif name == "request_librarian_supplement":
                    require_scope(principal, "read:library")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    gap = str(arguments.get("gap_description") or "").strip()
                    summary = f"librarian_supplement: {gap[:220]}"
                    can_write = "write:insights" in set(principal.scopes or [])
                    res = await request_librarian_supplement_via_mcp(
                        db,
                        principal.user_id,
                        gap_description=gap,
                        top_k=int(arguments.get("top_k", 3) or 3),
                        save_to_inbox=bool(arguments.get("save_to_inbox", True)),
                        can_write=can_write,
                    )
                    ref_ids = [
                        str(c.get("paper_id"))
                        for c in res.get("candidates", [])
                        if c.get("paper_id")
                    ]

                elif name == "submit_to_return_inbox":
                    require_scope(principal, "write:insights")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    title = str(arguments.get("title") or "").strip()
                    src_ids = [str(x) for x in (arguments.get("source_paper_ids") or []) if x]
                    ref_ids = src_ids
                    summary = f"inbox_submit: {title[:220]}"
                    res = await submit_to_return_inbox_via_mcp(
                        db,
                        principal.user_id,
                        title=title,
                        content_md=str(arguments.get("content_md") or ""),
                        entry_type=str(arguments.get("entry_type") or "insight_draft"),
                        source_paper_ids=src_ids,
                        board_id=arguments.get("board_id"),
                        source_agent=str(arguments.get("source_agent") or client_name or "external_agent"),
                    )

                else:
                    raise McpNotFoundError(f"Unknown resource URI: {uri_str}")

                return [
                    ReadResourceContents(
                        content=json.dumps(payload, ensure_ascii=False, indent=2),
                        mime_type="application/json",
                    )
                ]
            except McpPermissionError:
                status = "denied"
                raise
            except McpRateLimitError:
                status = "rate_limited"
                raise
            except Exception:
                status = "error"
                raise
            finally:
                latency_ms = int((time.perf_counter() - t0) * 1000)
                try:
                    await record_audit_log(
                        db,
                        user_id=principal.user_id,
                        token_id=principal.token_id,
                        transport=transport,
                        client_name=client_name,
                        method_or_tool=f"resource:{uri_str}",
                        request_summary=uri_str,
                        referenced_paper_ids=ref_ids,
                        status=status,
                        tokens_used=0,
                        latency_ms=latency_ms,
                    )
                except Exception as log_exc:
                    logger.warning("Failed to record resource audit log: %s", log_exc)

    @server.list_tools()
    async def handle_list_tools() -> list[types.Tool]:
        return [
            types.Tool(
                name="search_papers_by_problem_structure",
                description=(
                    "輸入目前手頭上遇到的「工程／研究問題描述」，使用雙向量空間（結構骨架與領域語意）"
                    "搜尋個人書庫（及依使用者偏好決定是否納入探索池）中解題邏輯相通的論文。"
                ),
                inputSchema={
                    "type": "object",
                    "properties": {
                        "problem_description": {
                            "type": "string",
                            "description": "當前遇到的工程瓶頸、架構難題或研究問題描述",
                        },
                        "cross_domain_only": {
                            "type": "boolean",
                            "default": False,
                            "description": "是否優先尋找跨領域同構解法",
                        },
                        "lifecycle_filter": {
                            "type": ["array", "null"],
                            "items": {"type": "string", "enum": ["stardust", "star", "transformed"]},
                            "description": "篩選生命週期階段（stardust / star / transformed）",
                        },
                        "top_k": {
                            "type": "integer",
                            "default": 5,
                            "minimum": 1,
                            "maximum": 20,
                        },
                        "include_catalog": {
                            "type": ["boolean", "null"],
                            "description": "可選是否連同搜尋公共探索池（未指定時依使用者 MCP 設定決定）",
                        },
                        "scope": {
                            "type": ["string", "null"],
                            "enum": ["auto", "active_board", "full_library", None],
                            "description": "檢索範圍：auto（有活躍白板時優先鎖定白板切片）/ active_board / full_library",
                        },
                    },
                    "required": ["problem_description"],
                },
            ),
            types.Tool(
                name="get_paper_details_and_notes",
                description="精準拉取個人書庫中某篇論文的特定章節原文、細節解析快取、段落交聯與個人畫線／問答筆記。",
                inputSchema={
                    "type": "object",
                    "properties": {
                        "paper_id": {"type": "string", "description": "論文 UUID"},
                        "include_blocks": {"type": "boolean", "default": True},
                        "section_filter": {
                            "type": ["string", "null"],
                            "description": "章節關鍵字篩選（不分大小寫子字串比對）",
                        },
                    },
                    "required": ["paper_id"],
                },
            ),
            types.Tool(
                name="consult_academic_brain",
                description=(
                    "將當前專案背景與架構／理論問題傳入個人文獻大腦。\n"
                    "支援雙模式：\n"
                    "- retrieval_only（預設省 Token）：零額外 LLM 呼叫，打包相關論文骨架、原文段落、筆記與交聯回傳給外部 Agent 自行推理。\n"
                    "- deep_consult：呼叫 APP 內建模型產出帶明確出處標註的「理論對照實務」結構化建議、對比表與風險警示。"
                ),
                inputSchema={
                    "type": "object",
                    "properties": {
                        "project_context": {"type": "string", "description": "外部專案背景與當前實作限制"},
                        "question": {"type": "string", "description": "想請教的架構／理論問題"},
                        "referenced_paper_ids": {
                            "type": ["array", "null"],
                            "items": {"type": "string"},
                            "description": "指定參考論文 UUID 清單；省略則自動檢索最相關 3～5 篇個人論文",
                        },
                        "mode": {
                            "type": ["string", "null"],
                            "enum": ["retrieval_only", "deep_consult", None],
                            "description": "諮詢模式（未指定時使用使用者預設偏好）",
                        },
                        "scope": {
                            "type": ["string", "null"],
                            "enum": ["auto", "active_board", "full_library", None],
                            "description": "文獻範圍：auto（有活躍白板時優先鎖定白板切片）/ active_board / full_library",
                        },
                    },
                    "required": ["project_context", "question"],
                },
            ),
            types.Tool(
                name="save_insight_card",
                description="將外部討論定案的結晶寫回知識星圖（/nebula），建立菱形想法卡片與 collided_from 關聯邊。",
                inputSchema={
                    "type": "object",
                    "properties": {
                        "title": {"type": "string", "description": "想法卡片標題"},
                        "content_md": {"type": "string", "description": "Markdown 格式結論與設計筆記"},
                        "source_paper_ids": {
                            "type": "array",
                            "items": {"type": "string"},
                            "default": [],
                            "description": "引用的來源論文 UUID 清單",
                        },
                        "external_project_name": {
                            "type": ["string", "null"],
                            "description": "外部專案名稱（可選）",
                        },
                    },
                    "required": ["title", "content_md"],
                },
            ),
            types.Tool(
                name="sync_external_workspace_context",
                description="回報使用者目前正在開發／研究的專案主題、技術棧與卡關點，讓推薦與閱讀類比自動貼合當前任務。",
                inputSchema={
                    "type": "object",
                    "properties": {
                        "project_name": {"type": "string", "description": "專案名稱"},
                        "active_topics": {
                            "type": "array",
                            "items": {"type": "string"},
                            "default": [],
                            "description": "目前關注主題或技術棧關鍵字",
                        },
                        "current_challenges_md": {
                            "type": "string",
                            "default": "",
                            "description": "當前卡關點或架構挑戰摘要",
                        },
                        "is_active": {"type": "boolean", "default": True},
                    },
                    "required": ["project_name"],
                },
            ),
            types.Tool(
                name="request_librarian_supplement",
                description="當目前活躍白板上的文獻不足以解決問題時，向待命中的 AI 圖書管理員請求從完整個人書庫搜尋補書候選，並可選擇先暫存進歸還收件匣待使用者確認。",
                inputSchema={
                    "type": "object",
                    "properties": {
                        "gap_description": {
                            "type": "string",
                            "description": "目前白板缺少哪方面的理論、方法或反方證據",
                        },
                        "top_k": {
                            "type": "integer",
                            "default": 3,
                            "minimum": 1,
                            "maximum": 8,
                        },
                        "save_to_inbox": {
                            "type": "boolean",
                            "default": True,
                            "description": "是否將候選補書建議送入歸還收件匣待使用者拍板",
                        },
                    },
                    "required": ["gap_description"],
                },
            ),
            types.Tool(
                name="submit_to_return_inbox",
                description="將外部協作產出的新洞見草稿、延伸問題或筆記建議先送入「歸還待審收件匣」，經使用者審核確認後才正式寫入知識星圖或筆記。",
                inputSchema={
                    "type": "object",
                    "properties": {
                        "title": {"type": "string", "description": "待審項目名稱"},
                        "content_md": {"type": "string", "description": "Markdown 格式內容"},
                        "entry_type": {
                            "type": "string",
                            "enum": ["insight_draft", "paper_note", "supplement_suggestion", "open_question"],
                            "default": "insight_draft",
                        },
                        "source_paper_ids": {
                            "type": "array",
                            "items": {"type": "string"},
                            "default": [],
                        },
                        "board_id": {"type": ["string", "null"], "default": None},
                        "source_agent": {"type": "string", "default": "external_agent"},
                    },
                    "required": ["title", "content_md"],
                },
            ),
        ]

    @server.call_tool()
    async def handle_call_tool(name: str, arguments: dict[str, Any]):
        principal = _require_principal()
        transport = current_transport.get()
        client_name = current_client_name.get()
        t0 = time.perf_counter()
        status = "ok"
        tokens_used = 0
        ref_ids: list[str] = []
        audit_method = name
        summary = ""

        async with db_mod.AsyncSessionLocal() as db:
            try:
                prefs = await _get_prefs(db, principal.user_id)

                if name == "search_papers_by_problem_structure":
                    require_scope(principal, "read:library")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    desc = str(arguments.get("problem_description") or "")
                    summary = desc[:300]
                    res = await search_papers_by_problem_structure(
                        db,
                        principal.user_id,
                        problem_description=desc,
                        cross_domain_only=bool(arguments.get("cross_domain_only", False)),
                        lifecycle_filter=arguments.get("lifecycle_filter"),
                        top_k=int(arguments.get("top_k", 5) or 5),
                        include_catalog=arguments.get("include_catalog"),
                        scope=arguments.get("scope"),
                    )
                    ref_ids = [
                        r["paper_id"]
                        for r in res.get("results", [])
                        if r.get("source") == "personal_library"
                    ]

                elif name == "get_paper_details_and_notes":
                    require_scope(principal, "read:library")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    pid = str(arguments.get("paper_id") or "")
                    ref_ids = [pid] if pid else []
                    summary = f"paper_id={pid} section={arguments.get('section_filter') or 'all'}"
                    res = await get_paper_details_and_notes(
                        db,
                        principal.user_id,
                        paper_id=pid,
                        include_blocks=bool(arguments.get("include_blocks", True)),
                        section_filter=arguments.get("section_filter"),
                    )

                elif name == "consult_academic_brain":
                    req_mode = arguments.get("mode")
                    eff_mode = (
                        req_mode
                        if req_mode in ("retrieval_only", "deep_consult")
                        else prefs.get("default_consult_mode", "retrieval_only")
                    )
                    audit_method = f"consult_academic_brain:{eff_mode}"
                    if eff_mode == "deep_consult":
                        require_scope(principal, "consult:brain")
                    else:
                        require_scope(principal, "read:library")

                    await check_rate_limit(
                        db,
                        principal,
                        prefs,
                        is_deep_consult=(eff_mode == "deep_consult"),
                    )
                    q = str(arguments.get("question") or "")
                    p_ctx = str(arguments.get("project_context") or "")
                    summary = f"[{eff_mode}] {q[:260]}"
                    res = await consult_academic_brain(
                        db,
                        principal.user_id,
                        project_context=p_ctx,
                        question=q,
                        referenced_paper_ids=arguments.get("referenced_paper_ids"),
                        mode=eff_mode,
                        scope=arguments.get("scope"),
                    )
                    ref_ids = list(res.get("referenced_paper_ids") or [])
                    tokens_used = int(res.get("tokens_used") or 0)

                elif name == "save_insight_card":
                    require_scope(principal, "write:insights")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    title = str(arguments.get("title") or "").strip()
                    src_ids = list(arguments.get("source_paper_ids") or [])
                    ref_ids = [str(x) for x in src_ids if x]
                    summary = f"save_insight: {title[:220]}"
                    res = await save_insight_card_via_mcp(
                        db,
                        principal.user_id,
                        title=title,
                        content_md=str(arguments.get("content_md") or ""),
                        source_paper_ids=ref_ids,
                        external_project_name=arguments.get("external_project_name"),
                    )

                elif name == "sync_external_workspace_context":
                    require_scope(principal, "write:insights")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    proj = str(arguments.get("project_name") or "").strip()
                    topics = list(arguments.get("active_topics") or [])
                    challenges = str(arguments.get("current_challenges_md") or "")
                    summary = f"workspace={proj} topics={','.join(str(t) for t in topics[:5])}"
                    ctx = await sync_workspace_context(
                        db,
                        principal.user_id,
                        project_name=proj,
                        active_topics=topics,
                        current_challenges_md=challenges,
                        is_active=bool(arguments.get("is_active", True)),
                    )
                    res = {
                        "id": ctx.id,
                        "project_name": ctx.project_name,
                        "active_topics": list(ctx.active_topics or []),
                        "current_challenges_md": ctx.current_challenges_md,
                        "is_active": ctx.is_active,
                        "updated_at": ctx.updated_at.isoformat() if ctx.updated_at else None,
                    }

                elif name == "request_librarian_supplement":
                    require_scope(principal, "read:library")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    gap = str(arguments.get("gap_description") or "").strip()
                    summary = f"librarian_supplement: {gap[:220]}"
                    can_write = "write:insights" in set(principal.scopes or [])
                    res = await request_librarian_supplement_via_mcp(
                        db,
                        principal.user_id,
                        gap_description=gap,
                        top_k=int(arguments.get("top_k", 3) or 3),
                        save_to_inbox=bool(arguments.get("save_to_inbox", True)),
                        can_write=can_write,
                    )
                    ref_ids = [
                        str(c.get("paper_id"))
                        for c in res.get("candidates", [])
                        if c.get("paper_id")
                    ]

                elif name == "submit_to_return_inbox":
                    require_scope(principal, "write:insights")
                    await check_rate_limit(db, principal, prefs, is_deep_consult=False)
                    title = str(arguments.get("title") or "").strip()
                    src_ids = [str(x) for x in (arguments.get("source_paper_ids") or []) if x]
                    ref_ids = src_ids
                    summary = f"inbox_submit: {title[:220]}"
                    res = await submit_to_return_inbox_via_mcp(
                        db,
                        principal.user_id,
                        title=title,
                        content_md=str(arguments.get("content_md") or ""),
                        entry_type=str(arguments.get("entry_type") or "insight_draft"),
                        source_paper_ids=src_ids,
                        board_id=arguments.get("board_id"),
                        source_agent=str(arguments.get("source_agent") or client_name or "external_agent"),
                    )

                else:
                    raise ValueError(f"Unknown tool: {name}")

                json_text = json.dumps(res, ensure_ascii=False, indent=2, default=str)
                safe_res = json.loads(json_text)
                return [types.TextContent(type="text", text=json_text)], safe_res
            except McpPermissionError:
                status = "denied"
                raise
            except McpRateLimitError:
                status = "rate_limited"
                raise
            except ModelConfigError as exc:
                status = "config_error"
                raise RuntimeError(str(exc)) from exc
            except Exception:
                status = "error"
                raise
            finally:
                latency_ms = int((time.perf_counter() - t0) * 1000)
                try:
                    await record_audit_log(
                        db,
                        user_id=principal.user_id,
                        token_id=principal.token_id,
                        transport=transport,
                        client_name=client_name,
                        method_or_tool=audit_method,
                        request_summary=summary or name,
                        referenced_paper_ids=ref_ids,
                        status=status,
                        tokens_used=tokens_used,
                        latency_ms=latency_ms,
                    )
                except Exception as log_exc:
                    logger.warning("Failed to record tool audit log: %s", log_exc)

    @server.list_prompts()
    async def handle_list_prompts() -> list[types.Prompt]:
        return [
            types.Prompt(
                name="architecture_review_with_nebula",
                description="引導外部 Agent 先搜尋相似解法論文，再呼叫 consult_academic_brain 做架構審查與方案對比。",
                arguments=[
                    types.PromptArgument(
                        name="project_context",
                        description="目前專案背景與系統限制",
                        required=True,
                    ),
                    types.PromptArgument(
                        name="architecture_question",
                        description="想要審查或決策的架構問題",
                        required=True,
                    ),
                ],
            ),
            types.Prompt(
                name="literature_to_implementation_plan",
                description="引導外部 Agent 讀取指定論文的細節層與問題骨架，轉譯為具體程式碼實作計畫。",
                arguments=[
                    types.PromptArgument(
                        name="paper_id",
                        description="目標論文 UUID",
                        required=True,
                    ),
                    types.PromptArgument(
                        name="target_system",
                        description="要落地的目標系統／程式模組描述",
                        required=True,
                    ),
                ],
            ),
            types.Prompt(
                name="research_with_active_board",
                description="引導外部助手先讀取活躍玻璃白板（nebula://board/active），依角色標籤嚴謹協作，不足時請管理員補書，最後將結論送入歸還收件匣。",
                arguments=[
                    types.PromptArgument(
                        name="task_goal",
                        description="本次研究／寫作／學習想達成的目標",
                        required=True,
                    ),
                ],
            ),
        ]

    @server.get_prompt()
    async def handle_get_prompt(
        name: str, arguments: dict[str, str] | None
    ) -> types.GetPromptResult:
        args = arguments or {}
        if name == "architecture_review_with_nebula":
            p_ctx = args.get("project_context", "(未提供專案背景)")
            q = args.get("architecture_question", "(未提供架構問題)")
            msg = (
                f"請使用 LearningLibrary MCP 完成以下架構審查流程：\n"
                f"1. 先呼叫 `search_papers_by_problem_structure`，以問題描述 `{q}` 搜尋個人書庫中相關或跨領域同構的論文。\n"
                f"2. 再呼叫 `consult_academic_brain`（預設使用 `retrieval_only` 節省費用，或依需求選 `deep_consult`），傳入：\n"
                f"   - project_context: {p_ctx}\n"
                f"   - question: {q}\n"
                f"3. 嚴格依據回傳的論文骨架、個人筆記與星圖交聯提出架構取捨比較；"
                f"若討論出定案，最後可呼叫 `save_insight_card` 寫回知識星圖。"
            )
            return types.GetPromptResult(
                description="Architecture review grounded in personal research library",
                messages=[
                    types.PromptMessage(
                        role="user",
                        content=types.TextContent(type="text", text=msg),
                    )
                ],
            )
        if name == "literature_to_implementation_plan":
            pid = args.get("paper_id", "")
            target = args.get("target_system", "(未指定目標系統)")
            msg = (
                f"請將論文 `{pid}` 的核心機制轉譯為 `{target}` 的具體實作計畫：\n"
                f"1. 讀取資源 `nebula://paper/{pid}/skeleton` 與 `nebula://paper/{pid}/multiscale`。\n"
                f"2. 呼叫 `get_paper_details_and_notes(paper_id=\"{pid}\", include_blocks=True)` 取得方法與關鍵參數原文。\n"
                f"3. 對照 `{target}` 的限制，整理模組介面、演算法步驟、邊界條件與驗證測試項目。"
            )
            return types.GetPromptResult(
                description="Translate paper mechanisms into an engineering implementation plan",
                messages=[
                    types.PromptMessage(
                        role="user",
                        content=types.TextContent(type="text", text=msg),
                    )
                ],
            )
        if name == "research_with_active_board":
            goal = args.get("task_goal", "(未提供目標)")
            msg = (
                f"請以「整理知識」活躍玻璃白板為邊界協助完成以下任務：{goal}\n"
                f"1. 先讀取 `nebula://board/active` 取得使用者精選的局部文獻清單、借閱角色標籤（核心基準／反方檢核／跨領域借鏡／僅用筆記）與交辦備註。\n"
                f"2. 若需查閱某篇的細節原文，呼叫 `get_paper_details_and_notes` 按需鑽探，嚴禁自行捏造未記載的數據或假設。\n"
                f"3. 若白板上的資料不足以回答某項關鍵缺口，請呼叫 `request_librarian_supplement` 向 AI 圖書管理員請求補書候選。\n"
                f"4. 討論產出的新洞見或筆記草稿，請優先呼叫 `submit_to_return_inbox` 送入待審收件匣讓使用者確認。"
            )
            return types.GetPromptResult(
                description="Collaborate strictly within the user's active Glass Whiteboard slice",
                messages=[
                    types.PromptMessage(
                        role="user",
                        content=types.TextContent(type="text", text=msg),
                    )
                ],
            )
        raise ValueError(f"Unknown prompt: {name}")

    return server


async def run_stdio_mcp_server(token: str | None = None) -> None:
    configure_mcp_logging()
    await db_mod.init_db()

    raw_token = (token or os.environ.get("NEBULA_MCP_TOKEN") or "").strip()
    if not raw_token:
        raise SystemExit(
            "Error: Missing MCP access token. Provide --token neb_local_... or set NEBULA_MCP_TOKEN."
        )

    async with db_mod.AsyncSessionLocal() as db:
        principal = await authenticate_mcp_token(db, raw_token)

    token_reset = current_principal.set(principal)
    transport_reset = current_transport.set("stdio")
    client_reset = current_client_name.set(
        os.environ.get("NEBULA_MCP_CLIENT", "stdio-client")
    )

    server = create_mcp_server()
    try:
        async with stdio_server() as (read_stream, write_stream):
            await server.run(
                read_stream,
                write_stream,
                server.create_initialization_options(),
            )
    finally:
        current_principal.reset(token_reset)
        current_transport.reset(transport_reset)
        current_client_name.reset(client_reset)


def main() -> None:
    parser = argparse.ArgumentParser(description="LearningLibrary Local Stdio MCP Server")
    parser.add_argument("--token", default=None, help="Local MCP access token (neb_local_...)")
    args = parser.parse_args()
    try:
        asyncio.run(run_stdio_mcp_server(token=args.token))
    except McpAuthError as exc:
        configure_mcp_logging()
        logger.error("MCP authentication failed: %s", exc)
        sys.stderr.write(f"MCP authentication failed: {exc}\n")
        raise SystemExit(2)


if __name__ == "__main__":
    main()
