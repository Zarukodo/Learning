"""Phase 3 Nebula map coordinates, clusters, insight cards, and graph edges

Revision ID: 0003_phase3_nebula_collision
Revises: 0002_catalog_fetched_at_index
Create Date: 2026-12-15 13:10:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0003_phase3_nebula_collision"
down_revision: Union[str, None] = "0002_catalog_fetched_at_index"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSONType = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.add_column("papers", sa.Column("nebula_x", sa.Float(), nullable=True))
    op.add_column("papers", sa.Column("nebula_y", sa.Float(), nullable=True))
    op.add_column("papers", sa.Column("nebula_struct_x", sa.Float(), nullable=True))
    op.add_column("papers", sa.Column("nebula_struct_y", sa.Float(), nullable=True))
    op.add_column("papers", sa.Column("nebula_hybrid_x", sa.Float(), nullable=True))
    op.add_column("papers", sa.Column("nebula_hybrid_y", sa.Float(), nullable=True))
    op.add_column("papers", sa.Column("nebula_cluster_id", sa.Integer(), nullable=True))
    op.add_column("papers", sa.Column("nebula_struct_cluster_id", sa.Integer(), nullable=True))
    op.add_column("papers", sa.Column("nebula_hybrid_cluster_id", sa.Integer(), nullable=True))

    op.create_table(
        "nebula_clusters",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("view_mode", sa.String(length=32), nullable=False),
        sa.Column("cluster_index", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=False),
        sa.Column("center_x", sa.Float(), nullable=False),
        sa.Column("center_y", sa.Float(), nullable=False),
        sa.Column("paper_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_nebula_clusters_user_id", "nebula_clusters", ["user_id"], unique=False)
    op.create_index("ix_nebula_clusters_view_mode", "nebula_clusters", ["view_mode"], unique=False)

    op.create_table(
        "insight_cards",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=512), nullable=False),
        sa.Column("card_type", sa.String(length=32), nullable=False),
        sa.Column("content_json", JSONType, nullable=False),
        sa.Column("content_md", sa.Text(), nullable=False),
        sa.Column("nebula_x", sa.Float(), nullable=True),
        sa.Column("nebula_y", sa.Float(), nullable=True),
        sa.Column("nebula_struct_x", sa.Float(), nullable=True),
        sa.Column("nebula_struct_y", sa.Float(), nullable=True),
        sa.Column("nebula_hybrid_x", sa.Float(), nullable=True),
        sa.Column("nebula_hybrid_y", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_insight_cards_user_id", "insight_cards", ["user_id"], unique=False)
    op.create_index("ix_insight_cards_card_type", "insight_cards", ["card_type"], unique=False)

    op.create_table(
        "graph_edges",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("source_node_type", sa.String(length=32), nullable=False),
        sa.Column("source_node_id", sa.String(length=36), nullable=False),
        sa.Column("target_node_type", sa.String(length=32), nullable=False),
        sa.Column("target_node_id", sa.String(length=36), nullable=False),
        sa.Column("relation_type", sa.String(length=32), nullable=False),
        sa.Column("anchor_block_id", sa.String(length=36), nullable=True),
        sa.Column("weight", sa.Float(), nullable=False),
        sa.Column("explanation_md", sa.Text(), nullable=False),
        sa.Column("is_user_verified", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["anchor_block_id"], ["paper_blocks.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_graph_edges_user_id", "graph_edges", ["user_id"], unique=False)
    op.create_index("ix_graph_edges_source_node_id", "graph_edges", ["source_node_id"], unique=False)
    op.create_index("ix_graph_edges_target_node_id", "graph_edges", ["target_node_id"], unique=False)
    op.create_index("ix_graph_edges_relation_type", "graph_edges", ["relation_type"], unique=False)
    op.create_index("ix_graph_edges_anchor_block_id", "graph_edges", ["anchor_block_id"], unique=False)


def downgrade() -> None:
    op.drop_table("graph_edges")
    op.drop_table("insight_cards")
    op.drop_table("nebula_clusters")
    op.drop_column("papers", "nebula_hybrid_cluster_id")
    op.drop_column("papers", "nebula_struct_cluster_id")
    op.drop_column("papers", "nebula_cluster_id")
    op.drop_column("papers", "nebula_hybrid_y")
    op.drop_column("papers", "nebula_hybrid_x")
    op.drop_column("papers", "nebula_struct_y")
    op.drop_column("papers", "nebula_struct_x")
    op.drop_column("papers", "nebula_y")
    op.drop_column("papers", "nebula_x")
