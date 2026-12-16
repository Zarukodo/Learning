import json
import sys
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db, get_sqlite_wal_status
from app.core.model_router import get_effective_model_prefs
from app.core.security import get_current_user
from app.models.mcp import McpAuditLog, McpToken, WorkspaceContext
from app.models.paper import Paper
from app.models.user import User, UserProfile
from app.services.mcp import (
    VALID_SCOPES,
    clear_workspace_contexts,
    create_mcp_token,
    delete_mcp_token,
    delete_workspace_context,
    get_effective_mcp_prefs,
    get_insights_list,
    get_library_index,
    list_mcp_tokens,
    list_workspace_contexts,
    revoke_mcp_token,
    set_workspace_context_active,
)

router = APIRouter(prefix="/api/v1/mcp", tags=["mcp"])


class McpTokenCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    scopes: list[Literal["read:library", "consult:brain", "write:insights"]] = Field(
        default_factory=lambda: ["read:library"]
    )
    expires_in_days: int | None = Field(default=None, ge=1, le=3650)


class McpTokenOut(BaseModel):
    id: str
    name: str
    token_prefix: str
    scopes: list[str]
    last_used_at: str | None = None
    expires_at: str | None = None
    revoked_at: str | None = None
    created_at: str


class McpTokenCreateResponse(BaseModel):
    token: McpTokenOut
    plaintext_token: str


class McpPreferencesPayload(BaseModel):
    include_catalog_default: bool = False
    allow_catalog_search: bool = True
    default_consult_mode: Literal["retrieval_only", "deep_consult"] = "retrieval_only"
    max_deep_consult_per_minute: int = Field(default=6, ge=1, le=60)
    max_calls_per_minute: int = Field(default=60, ge=5, le=600)
    max_context_chars: int = Field(default=24000, ge=4000, le=80000)


class WorkspaceContextActiveUpdate(BaseModel):
    is_active: bool


def _serialize_token(row: McpToken) -> McpTokenOut:
    return McpTokenOut(
        id=row.id,
        name=row.name,
        token_prefix=row.token_prefix,
        scopes=[s for s in (row.scopes or []) if s in VALID_SCOPES],
        last_used_at=row.last_used_at.isoformat() if row.last_used_at else None,
        expires_at=row.expires_at.isoformat() if row.expires_at else None,
        revoked_at=row.revoked_at.isoformat() if row.revoked_at else None,
        created_at=row.created_at.isoformat(),
    )


def _detect_runtime_environment(request: Request) -> dict:
    is_frozen = bool(getattr(sys, "frozen", False))
    if is_frozen:
        exe_path = str(Path(sys.executable).resolve())
        stdio_command = exe_path
        stdio_args = ["--mcp"]
        app_dir = Path(sys.executable).resolve().parent
    else:
        python_exe = str(Path(sys.executable).resolve())
        stdio_command = python_exe
        stdio_args = ["-m", "app.mcp_server"]
        app_dir = Path(__file__).resolve().parents[2]

    port = request.url.port or 8000
    running_file = app_dir / "data" / "running.json"
    if running_file.is_file():
        try:
            info = json.loads(running_file.read_text(encoding="utf-8"))
            if info.get("port"):
                port = int(info["port"])
        except Exception:
            pass

    return {
        "mode": "portable_exe" if is_frozen else "dev_source",
        "is_portable": is_frozen,
        "stdio_command": stdio_command,
        "stdio_args": stdio_args,
        "working_directory": str(app_dir),
        "http_url": f"http://127.0.0.1:{port}/mcp",
        "port": port,
    }


async def _get_or_create_profile(db: AsyncSession, user_id: str) -> UserProfile:
    prof = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not prof:
        prof = UserProfile(user_id=user_id)
        db.add(prof)
        await db.commit()
        await db.refresh(prof)
    return prof


@router.get("/overview")
async def get_mcp_overview(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    wal_status = await get_sqlite_wal_status(db)
    runtime = _detect_runtime_environment(request)
    mcp_prefs = get_effective_mcp_prefs(profile)
    model_prefs = get_effective_model_prefs(profile)
    brain_model = model_prefs["task_configs"].get("academic_brain_mcp", {})

    active_tokens = int(
        (
            await db.execute(
                select(func.count(McpToken.id)).where(
                    McpToken.user_id == current_user.id,
                    McpToken.revoked_at.is_(None),
                )
            )
        ).scalar()
        or 0
    )

    last_stdio = (
        await db.execute(
            select(McpAuditLog.created_at)
            .where(
                McpAuditLog.user_id == current_user.id,
                McpAuditLog.transport == "stdio",
            )
            .order_by(desc(McpAuditLog.created_at))
            .limit(1)
        )
    ).scalar_one_or_none()

    last_http = (
        await db.execute(
            select(McpAuditLog.created_at)
            .where(
                McpAuditLog.user_id == current_user.id,
                McpAuditLog.transport == "http",
            )
            .order_by(desc(McpAuditLog.created_at))
            .limit(1)
        )
    ).scalar_one_or_none()

    total_calls = int(
        (
            await db.execute(
                select(func.count(McpAuditLog.id)).where(
                    McpAuditLog.user_id == current_user.id
                )
            )
        ).scalar()
        or 0
    )

    return {
        "runtime": runtime,
        "health": {
            **wal_status,
            "active_token_count": active_tokens,
            "total_calls": total_calls,
            "last_stdio_call_at": last_stdio.isoformat() if last_stdio else None,
            "last_http_call_at": last_http.isoformat() if last_http else None,
        },
        "preferences": mcp_prefs,
        "academic_brain_model": brain_model,
    }


@router.post("/self-test")
async def run_mcp_self_test(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Run a local self-check verifying SQLite WAL, active tokens, and MCP resource readability."""
    wal_status = await get_sqlite_wal_status(db)
    active_tokens = int(
        (
            await db.execute(
                select(func.count(McpToken.id)).where(
                    McpToken.user_id == current_user.id,
                    McpToken.revoked_at.is_(None),
                )
            )
        ).scalar()
        or 0
    )
    total_calls = int(
        (
            await db.execute(
                select(func.count(McpAuditLog.id)).where(
                    McpAuditLog.user_id == current_user.id
                )
            )
        ).scalar()
        or 0
    )
    lib = await get_library_index(db, current_user.id)
    insights = await get_insights_list(db, current_user.id)

    return {
        "ok": True,
        "wal_ok": bool(wal_status["is_wal"]),
        "journal_mode": wal_status["journal_mode"],
        "busy_timeout_ms": wal_status["busy_timeout_ms"],
        "has_active_token": active_tokens > 0,
        "active_token_count": active_tokens,
        "library_readable": True,
        "paper_count": int(lib.get("total", 0)),
        "insight_count": int(insights.get("total", 0)),
        "external_connected": total_calls > 0,
        "total_calls": total_calls,
    }


@router.put("/preferences")
async def update_mcp_preferences(
    payload: McpPreferencesPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    data = payload.model_dump()
    if not data["allow_catalog_search"]:
        data["include_catalog_default"] = False
    profile.mcp_preferences = data
    await db.commit()
    await db.refresh(profile)
    return {"ok": True, "preferences": get_effective_mcp_prefs(profile)}


@router.get("/tokens", response_model=list[McpTokenOut])
async def get_tokens(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rows = await list_mcp_tokens(db, current_user.id)
    return [_serialize_token(r) for r in rows]


@router.post("/tokens", response_model=McpTokenCreateResponse)
async def create_token(
    payload: McpTokenCreateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    row, plaintext = await create_mcp_token(
        db,
        current_user.id,
        name=payload.name,
        scopes=list(payload.scopes),
        expires_in_days=payload.expires_in_days,
    )
    return McpTokenCreateResponse(
        token=_serialize_token(row),
        plaintext_token=plaintext,
    )


@router.post("/tokens/{token_id}/revoke", response_model=McpTokenOut)
async def revoke_token(
    token_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    row = await revoke_mcp_token(db, current_user.id, token_id)
    if not row:
        raise HTTPException(status_code=404, detail="找不到此 MCP Token")
    return _serialize_token(row)


@router.delete("/tokens/{token_id}")
async def remove_token(
    token_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    deleted = await delete_mcp_token(db, current_user.id, token_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="找不到此 MCP Token")
    return {"ok": True}


@router.get("/audit-logs")
async def get_audit_logs(
    limit: int = Query(default=40, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    logs = list(
        (
            await db.execute(
                select(McpAuditLog)
                .where(McpAuditLog.user_id == current_user.id)
                .order_by(desc(McpAuditLog.created_at))
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )

    all_pids = {
        str(pid)
        for lg in logs
        for pid in (lg.referenced_paper_ids or [])
        if pid
    }
    titles_by_id: dict[str, str] = {}
    if all_pids:
        rows = (
            await db.execute(
                select(Paper.id, Paper.title).where(
                    Paper.user_id == current_user.id,
                    Paper.id.in_(all_pids),
                )
            )
        ).all()
        titles_by_id = {pid: title for pid, title in rows}

    token_names: dict[str, str] = {}
    tids = {lg.token_id for lg in logs if lg.token_id}
    if tids:
        t_rows = (
            await db.execute(
                select(McpToken.id, McpToken.name).where(
                    McpToken.user_id == current_user.id,
                    McpToken.id.in_(tids),
                )
            )
        ).all()
        token_names = {tid: tname for tid, tname in t_rows}

    return {
        "logs": [
            {
                "id": lg.id,
                "token_id": lg.token_id,
                "token_name": token_names.get(lg.token_id or "", ""),
                "transport": lg.transport,
                "client_name": lg.client_name,
                "method_or_tool": lg.method_or_tool,
                "request_summary": lg.request_summary,
                "referenced_papers": [
                    {"id": pid, "title": titles_by_id.get(pid, pid)}
                    for pid in (lg.referenced_paper_ids or [])
                ],
                "status": lg.status,
                "tokens_used": lg.tokens_used,
                "latency_ms": lg.latency_ms,
                "created_at": lg.created_at.isoformat(),
            }
            for lg in logs
        ]
    }


@router.get("/workspace-contexts")
async def get_workspace_contexts(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rows = await list_workspace_contexts(db, current_user.id, active_only=False)
    return {
        "contexts": [
            {
                "id": c.id,
                "project_name": c.project_name,
                "active_topics": list(c.active_topics or []),
                "current_challenges_md": c.current_challenges_md,
                "is_active": c.is_active,
                "updated_at": c.updated_at.isoformat() if c.updated_at else None,
            }
            for c in rows
        ]
    }


@router.patch("/workspace-contexts/{context_id}")
async def toggle_workspace_context(
    context_id: str,
    payload: WorkspaceContextActiveUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    row = await set_workspace_context_active(
        db, current_user.id, context_id, payload.is_active
    )
    if not row:
        raise HTTPException(status_code=404, detail="找不到此工作區上下文")
    return {
        "id": row.id,
        "project_name": row.project_name,
        "active_topics": list(row.active_topics or []),
        "current_challenges_md": row.current_challenges_md,
        "is_active": row.is_active,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


@router.delete("/workspace-contexts/{context_id}")
async def remove_workspace_context(
    context_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ok = await delete_workspace_context(db, current_user.id, context_id)
    if not ok:
        raise HTTPException(status_code=404, detail="找不到此工作區上下文")
    return {"ok": True}


@router.delete("/workspace-contexts")
async def clear_all_workspace_contexts(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    cleared = await clear_workspace_contexts(db, current_user.id)
    return {"ok": True, "cleared": cleared}
