from datetime import datetime, timezone
from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, JSONType, VectorType
from app.models.user import new_uuid, utcnow


class Paper(Base):
    __tablename__ = "papers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    source_type: Mapped[str] = mapped_column(String(32), default="upload_pdf")
    external_id: Mapped[str | None] = mapped_column(String(128), index=True, nullable=True)
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    file_hash: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)

    title: Mapped[str] = mapped_column(String(512), nullable=False)
    authors: Mapped[list] = mapped_column(JSONType, default=list)
    abstract: Mapped[str] = mapped_column(Text, default="")
    published_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    venue: Mapped[str] = mapped_column(String(255), default="")
    primary_discipline: Mapped[str] = mapped_column(String(120), default="General")

    lifecycle_stage: Mapped[str] = mapped_column(
        String(32), default="stardust", index=True
    )  # stardust | star | transformed
    source_origin: Mapped[str] = mapped_column(
        String(32), default="user_imported"
    )  # user_imported | system_recommended

    pdf_storage_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    reader_snapshot_html: Mapped[str | None] = mapped_column(Text, nullable=True)
    parse_status: Mapped[str] = mapped_column(
        String(32), default="pending"
    )  # pending | processing | ready | failed
    parse_error: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Phase 2 dual-embedding spaces with independent model & version tracking
    domain_embedding: Mapped[list[float] | None] = mapped_column(VectorType, nullable=True)
    structure_embedding: Mapped[list[float] | None] = mapped_column(VectorType, nullable=True)
    domain_embedding_model: Mapped[str | None] = mapped_column(String(160), nullable=True, index=True)
    structure_embedding_model: Mapped[str | None] = mapped_column(String(160), nullable=True, index=True)
    domain_space_version: Mapped[int] = mapped_column(Integer, default=1)
    structure_space_version: Mapped[int] = mapped_column(Integer, default=1)

    # Phase 3 Nebula 2D map coordinates & cluster assignments
    nebula_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_struct_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_struct_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_hybrid_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_hybrid_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_cluster_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    nebula_struct_cluster_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    nebula_hybrid_cluster_id: Mapped[int | None] = mapped_column(Integer, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    blocks: Mapped[list["PaperBlock"]] = relationship(
        back_populates="paper",
        cascade="all, delete-orphan",
        order_by="PaperBlock.block_index",
    )
    artifacts: Mapped[list["PaperArtifact"]] = relationship(
        back_populates="paper", cascade="all, delete-orphan"
    )
    skeleton: Mapped["PaperSkeleton | None"] = relationship(
        back_populates="paper", uselist=False, cascade="all, delete-orphan"
    )


class PaperBlock(Base):
    __tablename__ = "paper_blocks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    paper_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("papers.id", ondelete="CASCADE"), index=True, nullable=False
    )
    block_index: Mapped[int] = mapped_column(Integer, nullable=False)
    block_type: Mapped[str] = mapped_column(
        String(32), default="paragraph"
    )  # heading | paragraph | equation | figure | table
    section_path: Mapped[str] = mapped_column(String(255), default="Body")
    page_number: Mapped[int] = mapped_column(Integer, default=1)
    bbox: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    content_md: Mapped[str] = mapped_column(Text, default="")
    latex_raw: Mapped[str | None] = mapped_column(Text, nullable=True)

    paper: Mapped["Paper"] = relationship(back_populates="blocks")


class PaperArtifact(Base):
    __tablename__ = "paper_artifacts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    paper_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("papers.id", ondelete="CASCADE"), index=True, nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    layer_type: Mapped[str] = mapped_column(
        String(32), index=True, nullable=False
    )  # macro_overview | micro_section | memory_anchors | user_highlight | qa_note
    target_block_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    section_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    content_json: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    content_md: Mapped[str] = mapped_column(Text, default="")
    model_used: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    paper: Mapped["Paper"] = relationship(back_populates="artifacts")


class PaperSkeleton(Base):
    """Schema-forward reservation for Phase 2 De-domainized Skeleton."""

    __tablename__ = "paper_skeletons"

    paper_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("papers.id", ondelete="CASCADE"), primary_key=True
    )
    core_tension: Mapped[str] = mapped_column(Text, default="")
    mechanism_pattern: Mapped[str] = mapped_column(Text, default="")
    constraints_and_tradeoffs: Mapped[str] = mapped_column(Text, default="")
    abstract_analogy: Mapped[str] = mapped_column(Text, default="")
    keywords_de_domainized: Mapped[list] = mapped_column(JSONType, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    paper: Mapped["Paper"] = relationship(back_populates="skeleton")
