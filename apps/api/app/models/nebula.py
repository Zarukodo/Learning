from datetime import datetime
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, JSONType
from app.models.user import new_uuid, utcnow


class NebulaCluster(Base):
    """2D cluster label and centroid per user and map view mode (domain | structure | hybrid)."""

    __tablename__ = "nebula_clusters"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    view_mode: Mapped[str] = mapped_column(
        String(32), default="domain", index=True, nullable=False
    )  # domain | structure | hybrid
    cluster_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    center_x: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    center_y: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    paper_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class InsightCard(Base):
    """Synthesized insight or research question card pinned back onto the knowledge nebula."""

    __tablename__ = "insight_cards"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    card_type: Mapped[str] = mapped_column(
        String(32), default="collision_synthesis", index=True, nullable=False
    )  # collision_synthesis | research_question_tree | reading_insight
    content_json: Mapped[dict] = mapped_column(JSONType, default=dict)
    content_md: Mapped[str] = mapped_column(Text, default="")

    nebula_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_struct_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_struct_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_hybrid_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    nebula_hybrid_y: Mapped[float | None] = mapped_column(Float, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class GraphEdge(Base):
    """Semantic or collision relationship edge linking papers and insight cards."""

    __tablename__ = "graph_edges"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    source_node_type: Mapped[str] = mapped_column(
        String(32), default="paper", nullable=False
    )  # paper | insight_card
    source_node_id: Mapped[str] = mapped_column(String(36), index=True, nullable=False)
    target_node_type: Mapped[str] = mapped_column(
        String(32), default="paper", nullable=False
    )  # paper | insight_card
    target_node_id: Mapped[str] = mapped_column(String(36), index=True, nullable=False)
    relation_type: Mapped[str] = mapped_column(
        String(32), index=True, nullable=False
    )  # inherits | improves | contradicts | isomorphic_to | collided_from
    anchor_block_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("paper_blocks.id", ondelete="SET NULL"), index=True, nullable=True
    )
    weight: Mapped[float] = mapped_column(Float, default=0.8, nullable=False)
    explanation_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_user_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
