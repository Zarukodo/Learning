from datetime import datetime
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, JSONType
from app.models.user import new_uuid, utcnow


class KnowledgeBoard(Base):
    """Glass Whiteboard / Knowledge Compilation Task Board ('整理知識')."""

    __tablename__ = "knowledge_boards"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    template_type: Mapped[str] = mapped_column(
        String(48), default="custom", nullable=False
    )  # custom | literature_review | report_writing | cross_domain_study | perspective_clash
    briefing_lens: Mapped[str] = mapped_column(
        String(32), default="academic", nullable=False
    )  # academic | editorial | plain
    handoff_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    links_json: Mapped[list] = mapped_column(JSONType, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    items: Mapped[list["KnowledgeBoardItem"]] = relationship(
        back_populates="board",
        cascade="all, delete-orphan",
        order_by="KnowledgeBoardItem.sort_order",
    )
    inbox_items: Mapped[list["BoardReturnInboxItem"]] = relationship(
        back_populates="board",
    )


class KnowledgeBoardItem(Base):
    """A pinned paper, insight card, or category slice on a Glass Whiteboard."""

    __tablename__ = "knowledge_board_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    board_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("knowledge_boards.id", ondelete="CASCADE"), index=True, nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    item_type: Mapped[str] = mapped_column(
        String(32), default="paper", nullable=False
    )  # paper | insight_card | category
    ref_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    ref_title_cache: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    stance: Mapped[str] = mapped_column(
        String(32), default="must_follow", nullable=False
    )  # must_follow | devils_advocate | analogy_only | notes_only
    user_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    included_in_briefing: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    pos_x: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    pos_y: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    board: Mapped["KnowledgeBoard"] = relationship(back_populates="items")


class BoardReturnInboxItem(Base):
    """Staging inbox for external agent drafts or librarian supplement suggestions awaiting user approval."""

    __tablename__ = "board_return_inbox"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    board_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("knowledge_boards.id", ondelete="SET NULL"), index=True, nullable=True
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    entry_type: Mapped[str] = mapped_column(
        String(32), default="insight_draft", nullable=False
    )  # insight_draft | paper_note | supplement_suggestion | open_question
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    content_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    source_paper_ids: Mapped[list] = mapped_column(JSONType, default=list)
    suggested_paper_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    suggested_stance: Mapped[str | None] = mapped_column(String(32), nullable=True)
    source_agent: Mapped[str] = mapped_column(String(120), default="external_agent", nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), default="pending", index=True, nullable=False
    )  # pending | approved | dismissed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    board: Mapped["KnowledgeBoard | None"] = relationship(back_populates="inbox_items")
