from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english
from app.models.mcp import WorkspaceContext
from app.models.user import utcnow


async def sync_workspace_context(
    db: AsyncSession,
    user_id: str,
    *,
    project_name: str,
    active_topics: list[str] | None = None,
    current_challenges_md: str = "",
    is_active: bool = True,
) -> WorkspaceContext:
    clean_name = project_name.strip()[:200] or "Active Workspace"
    clean_topics = [str(t).strip()[:120] for t in (active_topics or []) if str(t).strip()][:20]
    clean_challenges = (current_challenges_md or "").strip()[:4000]

    existing = (
        await db.execute(
            select(WorkspaceContext).where(
                WorkspaceContext.user_id == user_id,
                WorkspaceContext.project_name == clean_name,
            )
        )
    ).scalar_one_or_none()

    if existing:
        existing.active_topics = clean_topics
        existing.current_challenges_md = clean_challenges
        existing.is_active = bool(is_active)
        existing.updated_at = utcnow()
        await db.commit()
        await db.refresh(existing)
        return existing

    row = WorkspaceContext(
        user_id=user_id,
        project_name=clean_name,
        active_topics=clean_topics,
        current_challenges_md=clean_challenges,
        is_active=bool(is_active),
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row


async def list_workspace_contexts(
    db: AsyncSession,
    user_id: str,
    *,
    active_only: bool = False,
) -> list[WorkspaceContext]:
    stmt = select(WorkspaceContext).where(WorkspaceContext.user_id == user_id)
    if active_only:
        stmt = stmt.where(WorkspaceContext.is_active.is_(True))
    stmt = stmt.order_by(WorkspaceContext.updated_at.desc())
    return list((await db.execute(stmt)).scalars().all())


async def set_workspace_context_active(
    db: AsyncSession,
    user_id: str,
    context_id: str,
    is_active: bool,
) -> WorkspaceContext | None:
    row = (
        await db.execute(
            select(WorkspaceContext).where(
                WorkspaceContext.id == context_id,
                WorkspaceContext.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if not row:
        return None
    row.is_active = bool(is_active)
    row.updated_at = utcnow()
    await db.commit()
    await db.refresh(row)
    return row


async def delete_workspace_context(
    db: AsyncSession,
    user_id: str,
    context_id: str,
) -> bool:
    row = (
        await db.execute(
            select(WorkspaceContext).where(
                WorkspaceContext.id == context_id,
                WorkspaceContext.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if not row:
        return False
    await db.delete(row)
    await db.commit()
    return True


async def clear_workspace_contexts(db: AsyncSession, user_id: str) -> int:
    rows = await list_workspace_contexts(db, user_id, active_only=False)
    count = len(rows)
    if count > 0:
        await db.execute(delete(WorkspaceContext).where(WorkspaceContext.user_id == user_id))
        await db.commit()
    return count


def format_active_workspace_context(
    contexts: list[WorkspaceContext],
    lang: str = "zh-TW",
) -> str:
    active = [c for c in contexts if c.is_active]
    if not active:
        return ""
    lines: list[str] = []
    use_en = is_english(lang)
    for ctx in active[:3]:
        topics_str = ", ".join(ctx.active_topics or [])
        challenge = (ctx.current_challenges_md or "").strip()[:360]
        if use_en:
            lines.append(
                f"- Project '{ctx.project_name}'"
                + (f" | Topics: {topics_str}" if topics_str else "")
                + (f" | Current bottleneck: {challenge}" if challenge else "")
            )
        else:
            lines.append(
                f"- 進行中專案《{ctx.project_name}》"
                + (f"｜主題：{topics_str}" if topics_str else "")
                + (f"｜當前瓶頸：{challenge}" if challenge else "")
            )
    header = (
        "Current external coding/research workspace context (align analogies & priorities when helpful):"
        if use_en
        else "目前外部開發／研究工作區任務（類比與推薦優先參考此當前需求）："
    )
    return f"{header}\n" + "\n".join(lines)
