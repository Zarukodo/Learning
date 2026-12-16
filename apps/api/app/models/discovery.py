from datetime import date, datetime
from sqlalchemy import Date, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, JSONType, VectorType
from app.models.user import new_uuid, utcnow


class PublicCatalogPaper(Base):
    """Platform-shared catalog of public OpenAlex / arXiv papers with precomputed skeleton & dual vectors."""

    __tablename__ = "public_catalog_papers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    source_type: Mapped[str] = mapped_column(String(32), default="openalex")  # openalex | arxiv
    external_id: Mapped[str] = mapped_column(String(160), unique=True, index=True, nullable=False)
    doi: Mapped[str | None] = mapped_column(String(160), index=True, nullable=True)
    source_url: Mapped[str] = mapped_column(Text, default="")
    pdf_url: Mapped[str | None] = mapped_column(Text, nullable=True)

    title: Mapped[str] = mapped_column(String(512), nullable=False)
    authors: Mapped[list] = mapped_column(JSONType, default=list)
    abstract: Mapped[str] = mapped_column(Text, default="")
    published_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    venue: Mapped[str] = mapped_column(String(255), default="")
    primary_discipline: Mapped[str] = mapped_column(String(120), index=True, default="General")
    pool_track: Mapped[str] = mapped_column(String(32), index=True, default="horizon")  # core | horizon
    citation_count: Mapped[int] = mapped_column(Integer, default=0)
    source_category: Mapped[str] = mapped_column(String(32), index=True, default="academic_api")
    credibility_tier: Mapped[int] = mapped_column(Integer, index=True, default=1)
    credibility_score: Mapped[float] = mapped_column(Float, default=0.9)
    source_domain: Mapped[str] = mapped_column(String(160), index=True, default="")

    # Embedded de-domainized skeleton (kept directly on catalog to avoid FK conflicts with papers.id)
    core_tension: Mapped[str] = mapped_column(Text, default="")
    mechanism_pattern: Mapped[str] = mapped_column(Text, default="")
    constraints_and_tradeoffs: Mapped[str] = mapped_column(Text, default="")
    abstract_analogy: Mapped[str] = mapped_column(Text, default="")
    keywords_de_domainized: Mapped[list] = mapped_column(JSONType, default=list)
    skeleton_model: Mapped[str | None] = mapped_column(String(160), nullable=True)

    # Independent dual-embedding spaces
    domain_embedding: Mapped[list[float] | None] = mapped_column(VectorType, nullable=True)
    structure_embedding: Mapped[list[float] | None] = mapped_column(VectorType, nullable=True)
    domain_embedding_model: Mapped[str | None] = mapped_column(String(160), nullable=True, index=True)
    structure_embedding_model: Mapped[str | None] = mapped_column(String(160), nullable=True, index=True)
    domain_space_version: Mapped[int] = mapped_column(Integer, default=1)
    structure_space_version: Mapped[int] = mapped_column(Integer, default=1)

    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class DailyRecommendation(Base):
    """Per-user daily dual-track recommendation card with plain-language bridge & feedback."""

    __tablename__ = "daily_recommendations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    rec_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    catalog_paper_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("public_catalog_papers.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    track_type: Mapped[str] = mapped_column(
        String(32), nullable=False
    )  # core_deep_dive | cross_domain_isomorphic
    matched_user_paper_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("papers.id", ondelete="SET NULL"), nullable=True
    )

    isomorphic_score: Mapped[float] = mapped_column(Float, default=0.0)
    domain_sim: Mapped[float] = mapped_column(Float, default=0.0)
    structure_sim: Mapped[float] = mapped_column(Float, default=0.0)

    plain_reason_json: Mapped[dict] = mapped_column(JSONType, default=dict)
    preview_json: Mapped[dict | None] = mapped_column(JSONType, nullable=True)

    feedback_status: Mapped[str] = mapped_column(
        String(32), default="pending", index=True
    )  # pending | accepted | dismissed | saved
    feedback_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    saved_paper_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("papers.id", ondelete="SET NULL"), nullable=True
    )

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    catalog_paper: Mapped["PublicCatalogPaper"] = relationship()


class SystemJobRun(Base):
    """Tracks daily background job executions for idempotency across --reload / multi-worker restarts."""

    __tablename__ = "system_job_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    job_name: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    run_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="running")  # running | completed | failed
    details: Mapped[dict] = mapped_column(JSONType, default=dict)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
