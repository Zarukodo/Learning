"""Phase 4 MCP local tokens, audit logs, workspace contexts, and user MCP preferences

Revision ID: 0004_phase4_mcp_integration
Revises: 0003_phase3_nebula_collision
Create Date: 2026-12-15 16:45:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0004_phase4_mcp_integration"
down_revision: Union[str, None] = "0003_phase3_nebula_collision"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSONType = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.add_column("user_profiles", sa.Column("mcp_preferences", JSONType, nullable=True))

    op.create_table(
        "mcp_tokens",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("token_prefix", sa.String(length=32), nullable=False),
        sa.Column("scopes", JSONType, nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_mcp_tokens_user_id", "mcp_tokens", ["user_id"], unique=False)
    op.create_index("ix_mcp_tokens_token_hash", "mcp_tokens", ["token_hash"], unique=True)

    op.create_table(
        "mcp_audit_logs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("token_id", sa.String(length=36), nullable=True),
        sa.Column("transport", sa.String(length=16), nullable=False),
        sa.Column("client_name", sa.String(length=120), nullable=False),
        sa.Column("method_or_tool", sa.String(length=120), nullable=False),
        sa.Column("request_summary", sa.Text(), nullable=False),
        sa.Column("referenced_paper_ids", JSONType, nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("tokens_used", sa.Integer(), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["token_id"], ["mcp_tokens.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_mcp_audit_logs_user_id", "mcp_audit_logs", ["user_id"], unique=False)
    op.create_index("ix_mcp_audit_logs_token_id", "mcp_audit_logs", ["token_id"], unique=False)
    op.create_index("ix_mcp_audit_logs_transport", "mcp_audit_logs", ["transport"], unique=False)
    op.create_index("ix_mcp_audit_logs_method_or_tool", "mcp_audit_logs", ["method_or_tool"], unique=False)
    op.create_index("ix_mcp_audit_logs_created_at", "mcp_audit_logs", ["created_at"], unique=False)

    op.create_table(
        "workspace_contexts",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("project_name", sa.String(length=200), nullable=False),
        sa.Column("active_topics", JSONType, nullable=False),
        sa.Column("current_challenges_md", sa.Text(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_workspace_contexts_user_id", "workspace_contexts", ["user_id"], unique=False)
    op.create_index("ix_workspace_contexts_is_active", "workspace_contexts", ["is_active"], unique=False)


def downgrade() -> None:
    op.drop_table("workspace_contexts")
    op.drop_table("mcp_audit_logs")
    op.drop_table("mcp_tokens")
    op.drop_column("user_profiles", "mcp_preferences")
