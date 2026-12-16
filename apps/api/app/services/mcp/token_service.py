import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.mcp import McpAuditLog, McpToken
from app.models.user import UserProfile, utcnow

VALID_SCOPES: tuple[str, ...] = ("read:library", "consult:brain", "write:insights")

DEFAULT_MCP_PREFERENCES: dict[str, Any] = {
    "include_catalog_default": False,
    "allow_catalog_search": True,
    "default_consult_mode": "retrieval_only",
    "max_deep_consult_per_minute": 6,
    "max_calls_per_minute": 60,
    "max_context_chars": 24000,
}


class McpAuthError(Exception):
    """Raised when an MCP token is missing, invalid, revoked, or expired."""


class McpPermissionError(Exception):
    """Raised when an MCP token lacks the required scope."""


class McpRateLimitError(Exception):
    """Raised when an MCP token exceeds its per-minute rate limit."""


class McpNotFoundError(Exception):
    """Raised when a requested resource or paper is not found for the authenticated user."""


@dataclass(frozen=True)
class McpPrincipal:
    user_id: str
    token_id: str
    token_name: str
    scopes: set[str]


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def hash_mcp_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()


def get_effective_mcp_prefs(profile: UserProfile | None) -> dict[str, Any]:
    merged = dict(DEFAULT_MCP_PREFERENCES)
    raw = dict(profile.mcp_preferences) if profile and isinstance(profile.mcp_preferences, dict) else {}
    if "include_catalog_default" in raw:
        merged["include_catalog_default"] = bool(raw["include_catalog_default"])
    if "allow_catalog_search" in raw:
        merged["allow_catalog_search"] = bool(raw["allow_catalog_search"])
    if raw.get("default_consult_mode") in ("retrieval_only", "deep_consult"):
        merged["default_consult_mode"] = raw["default_consult_mode"]
    for int_key, lo, hi in (
        ("max_deep_consult_per_minute", 1, 60),
        ("max_calls_per_minute", 5, 600),
        ("max_context_chars", 4000, 80000),
    ):
        if int_key in raw:
            try:
                merged[int_key] = max(lo, min(hi, int(raw[int_key])))
            except (TypeError, ValueError):
                pass
    if not merged["allow_catalog_search"]:
        merged["include_catalog_default"] = False
    return merged


async def create_mcp_token(
    db: AsyncSession,
    user_id: str,
    *,
    name: str,
    scopes: list[str] | None = None,
    expires_in_days: int | None = None,
) -> tuple[McpToken, str]:
    clean_scopes = [s for s in (scopes or ["read:library"]) if s in VALID_SCOPES]
    if not clean_scopes:
        clean_scopes = ["read:library"]

    raw_token = f"neb_local_{secrets.token_urlsafe(28)}"
    token_hash = hash_mcp_token(raw_token)
    token_prefix = raw_token[:18] + "..."
    expires_at = (
        utcnow() + timedelta(days=int(expires_in_days))
        if expires_in_days is not None and expires_in_days > 0
        else None
    )

    row = McpToken(
        user_id=user_id,
        name=name.strip()[:120] or "Local MCP Client",
        token_hash=token_hash,
        token_prefix=token_prefix,
        scopes=clean_scopes,
        expires_at=expires_at,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row, raw_token


async def list_mcp_tokens(db: AsyncSession, user_id: str) -> list[McpToken]:
    return list(
        (
            await db.execute(
                select(McpToken)
                .where(McpToken.user_id == user_id)
                .order_by(McpToken.created_at.desc())
            )
        )
        .scalars()
        .all()
    )


async def revoke_mcp_token(db: AsyncSession, user_id: str, token_id: str) -> McpToken | None:
    row = (
        await db.execute(
            select(McpToken).where(McpToken.id == token_id, McpToken.user_id == user_id)
        )
    ).scalar_one_or_none()
    if not row:
        return None
    if row.revoked_at is None:
        row.revoked_at = utcnow()
        await db.commit()
        await db.refresh(row)
    return row


async def delete_mcp_token(db: AsyncSession, user_id: str, token_id: str) -> bool:
    row = (
        await db.execute(
            select(McpToken).where(McpToken.id == token_id, McpToken.user_id == user_id)
        )
    ).scalar_one_or_none()
    if not row:
        return False
    await db.delete(row)
    await db.commit()
    return True


async def authenticate_mcp_token(db: AsyncSession, raw_token: str | None) -> McpPrincipal:
    if not raw_token or not raw_token.strip():
        raise McpAuthError("Missing MCP access token.")
    token_hash = hash_mcp_token(raw_token)
    row = (
        await db.execute(select(McpToken).where(McpToken.token_hash == token_hash))
    ).scalar_one_or_none()
    if not row:
        raise McpAuthError("Invalid MCP access token.")
    if row.revoked_at is not None:
        raise McpAuthError("MCP access token has been revoked.")
    exp = _ensure_utc(row.expires_at)
    if exp is not None and exp <= utcnow():
        raise McpAuthError("MCP access token has expired.")

    row.last_used_at = utcnow()
    await db.commit()
    return McpPrincipal(
        user_id=row.user_id,
        token_id=row.id,
        token_name=row.name,
        scopes=set(row.scopes or []),
    )


def require_scope(principal: McpPrincipal, scope: str) -> None:
    if scope not in principal.scopes:
        raise McpPermissionError(
            f"Token '{principal.token_name}' lacks required scope '{scope}'."
        )


async def check_rate_limit(
    db: AsyncSession,
    principal: McpPrincipal,
    prefs: dict[str, Any],
    *,
    is_deep_consult: bool = False,
) -> None:
    window_start = utcnow() - timedelta(seconds=60)
    total_recent = int(
        (
            await db.execute(
                select(func.count(McpAuditLog.id)).where(
                    McpAuditLog.token_id == principal.token_id,
                    McpAuditLog.created_at >= window_start,
                )
            )
        ).scalar()
        or 0
    )
    max_calls = int(prefs.get("max_calls_per_minute", 60))
    if total_recent >= max_calls:
        raise McpRateLimitError(
            f"Rate limit exceeded: {total_recent}/{max_calls} MCP calls in the last 60s."
        )

    if is_deep_consult:
        deep_recent = int(
            (
                await db.execute(
                    select(func.count(McpAuditLog.id)).where(
                        McpAuditLog.token_id == principal.token_id,
                        McpAuditLog.method_or_tool == "consult_academic_brain:deep_consult",
                        McpAuditLog.status == "ok",
                        McpAuditLog.created_at >= window_start,
                    )
                )
            ).scalar()
            or 0
        )
        max_deep = int(prefs.get("max_deep_consult_per_minute", 6))
        if deep_recent >= max_deep:
            raise McpRateLimitError(
                f"Deep consult rate limit exceeded: {deep_recent}/{max_deep} calls in the last 60s. "
                "Use mode='retrieval_only' or wait a minute."
            )


async def record_audit_log(
    db: AsyncSession,
    *,
    user_id: str,
    token_id: str | None,
    transport: str,
    client_name: str,
    method_or_tool: str,
    request_summary: str = "",
    referenced_paper_ids: list[str] | None = None,
    status: str = "ok",
    tokens_used: int = 0,
    latency_ms: int = 0,
) -> McpAuditLog:
    row = McpAuditLog(
        user_id=user_id,
        token_id=token_id,
        transport=transport[:16],
        client_name=(client_name or "")[:120],
        method_or_tool=method_or_tool[:120],
        request_summary=request_summary[:800],
        referenced_paper_ids=list(dict.fromkeys(str(x) for x in (referenced_paper_ids or []) if x)),
        status=status[:32],
        tokens_used=max(0, int(tokens_used or 0)),
        latency_ms=max(0, int(latency_ms or 0)),
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row
