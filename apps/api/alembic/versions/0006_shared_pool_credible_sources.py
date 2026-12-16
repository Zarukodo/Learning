"""Add credibility tier, score, category, and domain columns to public_catalog_papers

Revision ID: 0006_shared_pool_credible_sources
Revises: 0005_password_recovery_key
Create Date: 2026-12-16 12:05:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0006_shared_pool_credible_sources"
down_revision: Union[str, None] = "0005_password_recovery_key"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("public_catalog_papers", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "source_category",
                sa.String(length=32),
                nullable=False,
                server_default=sa.text("'academic_api'"),
            )
        )
        batch_op.add_column(
            sa.Column(
                "credibility_tier",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("1"),
            )
        )
        batch_op.add_column(
            sa.Column(
                "credibility_score",
                sa.Float(),
                nullable=False,
                server_default=sa.text("0.9"),
            )
        )
        batch_op.add_column(
            sa.Column(
                "source_domain",
                sa.String(length=160),
                nullable=False,
                server_default=sa.text("''"),
            )
        )
        batch_op.create_index(
            "ix_public_catalog_papers_source_category", ["source_category"], unique=False
        )
        batch_op.create_index(
            "ix_public_catalog_papers_credibility_tier", ["credibility_tier"], unique=False
        )
        batch_op.create_index(
            "ix_public_catalog_papers_source_domain", ["source_domain"], unique=False
        )


def downgrade() -> None:
    with op.batch_alter_table("public_catalog_papers", schema=None) as batch_op:
        batch_op.drop_index("ix_public_catalog_papers_source_domain")
        batch_op.drop_index("ix_public_catalog_papers_credibility_tier")
        batch_op.drop_index("ix_public_catalog_papers_source_category")
        batch_op.drop_column("source_domain")
        batch_op.drop_column("credibility_score")
        batch_op.drop_column("credibility_tier")
        batch_op.drop_column("source_category")
