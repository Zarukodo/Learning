from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.user import User
from app.services.boards import (
    add_board_item,
    audit_board,
    chat_with_librarian,
    compile_board_briefing,
    create_board,
    create_inbox_item,
    delete_board,
    delete_board_item,
    get_board_detail,
    list_board_templates,
    list_boards,
    list_inbox_items,
    review_inbox_item,
    suggest_supplements,
    triage_inbox,
    update_board,
    update_board_item,
)

router = APIRouter(prefix="/api/v1/boards", tags=["boards"])


class BoardCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(default="", max_length=2000)
    template_type: str = Field(default="custom", max_length=48)
    briefing_lens: Literal["academic", "editorial", "plain"] | None = None
    handoff_note: str | None = Field(default=None, max_length=4000)
    is_active: bool | None = None


class BoardUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    briefing_lens: Literal["academic", "editorial", "plain"] | None = None
    handoff_note: str | None = Field(default=None, max_length=4000)
    links: list[dict[str, Any]] | None = None
    is_active: bool | None = None


class BoardItemAddRequest(BaseModel):
    item_type: Literal["paper", "insight_card", "category"] = "paper"
    ref_id: str = Field(min_length=1, max_length=64)
    stance: Literal["must_follow", "devils_advocate", "analogy_only", "notes_only"] = "must_follow"
    user_note: str = Field(default="", max_length=4000)
    included_in_briefing: bool = True
    pos_x: float | None = None
    pos_y: float | None = None
    ref_title: str = Field(default="", max_length=512)


class BoardItemUpdateRequest(BaseModel):
    stance: Literal["must_follow", "devils_advocate", "analogy_only", "notes_only"] | None = None
    user_note: str | None = Field(default=None, max_length=4000)
    included_in_briefing: bool | None = None
    sort_order: int | None = None
    pos_x: float | None = None
    pos_y: float | None = None


class InboxCreateRequest(BaseModel):
    board_id: str | None = None
    entry_type: Literal[
        "insight_draft", "paper_note", "supplement_suggestion", "open_question"
    ] = "insight_draft"
    title: str = Field(min_length=1, max_length=255)
    content_md: str = Field(default="", max_length=16000)
    source_paper_ids: list[str] = Field(default_factory=list)
    suggested_paper_id: str | None = None
    suggested_stance: Literal[
        "must_follow", "devils_advocate", "analogy_only", "notes_only"
    ] | None = None
    source_agent: str = Field(default="manual_note", max_length=120)


class InboxReviewRequest(BaseModel):
    action: Literal[
        "approve_to_nebula",
        "approve_to_board",
        "approve_to_paper_note",
        "dismiss",
    ]
    target_board_id: str | None = None
    target_paper_id: str | None = None


class LibrarianSupplementRequest(BaseModel):
    query: str | None = Field(default=None, max_length=1000)
    top_k: int = Field(default=3, ge=1, le=8)


class LibrarianChatRequest(BaseModel):
    board_id: str | None = None
    message: str = Field(min_length=1, max_length=4000)
    history: list[dict[str, str]] = Field(default_factory=list)


@router.get("/templates")
async def get_templates():
    return {"templates": list_board_templates()}


@router.get("")
async def get_boards(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return {"boards": await list_boards(db, current_user.id)}


@router.post("")
async def create_new_board(
    payload: BoardCreateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await create_board(
        db,
        current_user.id,
        title=payload.title,
        description=payload.description,
        template_type=payload.template_type,
        briefing_lens=payload.briefing_lens,
        handoff_note=payload.handoff_note,
        is_active=payload.is_active,
    )


@router.get("/inbox")
async def get_inbox(
    board_id: str | None = None,
    status: str | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return {
        "items": await list_inbox_items(
            db, current_user.id, board_id=board_id, status=status
        )
    }


@router.post("/inbox")
async def add_inbox(
    payload: InboxCreateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await create_inbox_item(
        db,
        current_user.id,
        title=payload.title,
        content_md=payload.content_md,
        entry_type=payload.entry_type,
        board_id=payload.board_id,
        source_paper_ids=payload.source_paper_ids,
        suggested_paper_id=payload.suggested_paper_id,
        suggested_stance=payload.suggested_stance,
        source_agent=payload.source_agent,
    )


@router.post("/inbox/{inbox_id}/review")
async def review_inbox(
    inbox_id: str,
    payload: InboxReviewRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await review_inbox_item(
        db,
        current_user.id,
        inbox_id,
        action=payload.action,
        target_board_id=payload.target_board_id,
        target_paper_id=payload.target_paper_id,
    )


@router.post("/librarian/triage")
async def librarian_triage(
    board_id: str | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await triage_inbox(db, current_user.id, board_id=board_id)


@router.post("/librarian/chat")
async def librarian_chat(
    payload: LibrarianChatRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await chat_with_librarian(
        db,
        current_user.id,
        board_id=payload.board_id,
        message=payload.message,
        history=payload.history,
    )


@router.get("/{board_id}")
async def get_board(
    board_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_board_detail(db, current_user.id, board_id)


@router.patch("/{board_id}")
async def patch_board(
    board_id: str,
    payload: BoardUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await update_board(
        db,
        current_user.id,
        board_id,
        title=payload.title,
        description=payload.description,
        briefing_lens=payload.briefing_lens,
        handoff_note=payload.handoff_note,
        links=payload.links,
        is_active=payload.is_active,
    )


@router.delete("/{board_id}")
async def remove_board(
    board_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await delete_board(db, current_user.id, board_id)


@router.post("/{board_id}/items")
async def add_item(
    board_id: str,
    payload: BoardItemAddRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await add_board_item(
        db,
        current_user.id,
        board_id,
        item_type=payload.item_type,
        ref_id=payload.ref_id,
        stance=payload.stance,
        user_note=payload.user_note,
        included_in_briefing=payload.included_in_briefing,
        pos_x=payload.pos_x,
        pos_y=payload.pos_y,
        ref_title=payload.ref_title,
    )


@router.patch("/{board_id}/items/{item_id}")
async def patch_item(
    board_id: str,
    item_id: str,
    payload: BoardItemUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await update_board_item(
        db,
        current_user.id,
        board_id,
        item_id,
        stance=payload.stance,
        user_note=payload.user_note,
        included_in_briefing=payload.included_in_briefing,
        sort_order=payload.sort_order,
        pos_x=payload.pos_x,
        pos_y=payload.pos_y,
    )


@router.delete("/{board_id}/items/{item_id}")
async def remove_item(
    board_id: str,
    item_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await delete_board_item(db, current_user.id, board_id, item_id)


@router.get("/{board_id}/briefing")
async def get_briefing(
    board_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await compile_board_briefing(db, current_user.id, board_id)


@router.post("/{board_id}/librarian/suggest")
async def librarian_suggest(
    board_id: str,
    payload: LibrarianSupplementRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await suggest_supplements(
        db,
        current_user.id,
        board_id,
        query=payload.query,
        top_k=payload.top_k,
    )


@router.post("/{board_id}/librarian/audit")
async def librarian_audit(
    board_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await audit_board(db, current_user.id, board_id)
