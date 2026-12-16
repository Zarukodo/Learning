"""Password recovery key column on users

Revision ID: 0005_password_recovery_key
Revises: 0004_phase4_mcp_integration
Create Date: 2026-12-16 11:10:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005_password_recovery_key"
down_revision: Union[str, None] = "0004_phase4_mcp_integration"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("recovery_key_hash", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "recovery_key_hash")
