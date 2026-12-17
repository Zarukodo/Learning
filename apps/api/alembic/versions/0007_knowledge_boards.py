"""Add knowledge_boards, knowledge_board_items, and board_return_inbox tables

Revision ID: 0007_knowledge_boards
Revises: 0006_shared_pool_credible_sources
Create Date: 2026-12-17 13:35:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0007_knowledge_boards"
down_revision: Union[str, None] = "0006_shared_pool_credible_sources"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "knowledge_boards",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("template_type", sa.String(length=48), nullable=False, server_default=sa.text("'custom'")),
        sa.Column("briefing_lens", sa.String(length=32), nullable=False, server_default=sa.text("'academic'")),
        sa.Column("handoff_note", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("links_json", sa.JSON(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_knowledge_boards_user_id", "knowledge_boards", ["user_id"], unique=False)
    op.create_index("ix_knowledge_boards_is_active", "knowledge_boards", ["is_active"], unique=False)

    op.create_table(
        "knowledge_board_items",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("board_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("item_type", sa.String(length=32), nullable=False, server_default=sa.text("'paper'")),
        sa.Column("ref_id", sa.String(length=64), nullable=False),
        sa.Column("ref_title_cache", sa.String(length=512), nullable=False, server_default=sa.text("''")),
        sa.Column("stance", sa.String(length=32), nullable=False, server_default=sa.text("'must_follow'")),
        sa.Column("user_note", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("included_in_briefing", sa.Boolean(), nullable=False, server_default=sa.text("1")),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("pos_x", sa.Float(), nullable=False, server_default=sa.text("0.0")),
        sa.Column("pos_y", sa.Float(), nullable=False, server_default=sa.text("0.0")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["board_id"], ["knowledge_boards.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_knowledge_board_items_board_id", "knowledge_board_items", ["board_id"], unique=False)
    op.create_index("ix_knowledge_board_items_user_id", "knowledge_board_items", ["user_id"], unique=False)
    op.create_index("ix_knowledge_board_items_ref_id", "knowledge_board_items", ["ref_id"], unique=False)

    op.create_table(
        "board_return_inbox",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("board_id", sa.String(length=36), nullable=True),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("entry_type", sa.String(length=32), nullable=False, server_default=sa.text("'insight_draft'")),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("content_md", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("source_paper_ids", sa.JSON(), nullable=False),
        sa.Column("suggested_paper_id", sa.String(length=36), nullable=True),
        sa.Column("suggested_stance", sa.String(length=32), nullable=True),
        sa.Column("source_agent", sa.String(length=120), nullable=False, server_default=sa.text("'external_agent'")),
        sa.Column("status", sa.String(length=24), nullable=False, server_default=sa.text("'pending'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["board_id"], ["knowledge_boards.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_board_return_inbox_board_id", "board_return_inbox", ["board_id"], unique=False)
    op.create_index("ix_board_return_inbox_user_id", "board_return_inbox", ["user_id"], unique=False)
    op.create_index("ix_board_return_inbox_status", "board_return_inbox", ["status"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_board_return_inbox_status", table_name="board_return_inbox")
    op.drop_index("ix_board_return_inbox_user_id", table_name="board_return_inbox")
    op.drop_index("ix_board_return_inbox_board_id", table_name="board_return_inbox")
    op.drop_table("board_return_inbox")

    op.drop_index("ix_knowledge_board_items_ref_id", table_name="knowledge_board_items")
    op.drop_index("ix_knowledge_board_items_user_id", table_name="knowledge_board_items")
    op.drop_index("ix_knowledge_board_items_board_id", table_name="knowledge_board_items")
    op.drop_table("knowledge_board_items")

    op.drop_index("ix_knowledge_boards_is_active", table_name="knowledge_boards")
    op.drop_index("ix_knowledge_boards_user_id", table_name="knowledge_boards")
    op.drop_table("knowledge_boards")
