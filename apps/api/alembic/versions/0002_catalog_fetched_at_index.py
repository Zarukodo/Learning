"""Add index on public_catalog_papers.fetched_at for indexed pruning and retrieval

Revision ID: 0002_catalog_fetched_at_index
Revises: 0001_phase1_and_phase2
Create Date: 2026-12-02 03:58:00.000000
"""

from typing import Sequence, Union

from alembic import op

revision: str = "0002_catalog_fetched_at_index"
down_revision: Union[str, None] = "0001_phase1_and_phase2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index(
        "ix_public_catalog_papers_fetched_at",
        "public_catalog_papers",
        ["fetched_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_public_catalog_papers_fetched_at", table_name="public_catalog_papers")
