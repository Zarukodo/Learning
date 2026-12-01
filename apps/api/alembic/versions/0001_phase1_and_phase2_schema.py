"""Phase 1 & Phase 2 initial schema

Revision ID: 0001_phase1_and_phase2
Revises:
Create Date: 2026-12-01 21:35:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects import postgresql

revision: str = "0001_phase1_and_phase2"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSONType = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
VectorType = Vector().with_variant(sa.JSON(), "sqlite")


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("CREATE EXTENSION IF NOT EXISTS vector")

    op.create_table(
        "users",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("display_name", sa.String(length=120), nullable=False),
        sa.Column("google_sub", sa.String(length=128), nullable=True),
        sa.Column("avatar_url", sa.String(length=512), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)
    op.create_index("ix_users_google_sub", "users", ["google_sub"], unique=True)

    op.create_table(
        "auth_otp_codes",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("code_hash", sa.String(length=128), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("used", sa.Boolean(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_auth_otp_codes_email", "auth_otp_codes", ["email"], unique=False)

    op.create_table(
        "user_profiles",
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("interest_domains", JSONType, nullable=False),
        sa.Column("familiar_domains", JSONType, nullable=False),
        sa.Column("familiar_background_note", sa.Text(), nullable=False),
        sa.Column("reading_preferences", JSONType, nullable=False),
        sa.Column("model_preferences", JSONType, nullable=False),
        sa.Column("onboarding_completed", sa.Boolean(), nullable=False),
        sa.Column("taste_weights", JSONType, nullable=False),
        sa.Column("taste_summary_md", sa.Text(), nullable=False),
        sa.Column("taste_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cross_domain_ratio", sa.Float(), nullable=False),
        sa.Column("daily_rec_count", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
    )

    op.create_table(
        "papers",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False),
        sa.Column("external_id", sa.String(length=128), nullable=True),
        sa.Column("source_url", sa.Text(), nullable=True),
        sa.Column("file_hash", sa.String(length=64), nullable=True),
        sa.Column("title", sa.String(length=512), nullable=False),
        sa.Column("authors", JSONType, nullable=False),
        sa.Column("abstract", sa.Text(), nullable=False),
        sa.Column("published_year", sa.Integer(), nullable=True),
        sa.Column("venue", sa.String(length=255), nullable=False),
        sa.Column("primary_discipline", sa.String(length=120), nullable=False),
        sa.Column("lifecycle_stage", sa.String(length=32), nullable=False),
        sa.Column("source_origin", sa.String(length=32), nullable=False),
        sa.Column("pdf_storage_key", sa.String(length=512), nullable=True),
        sa.Column("reader_snapshot_html", sa.Text(), nullable=True),
        sa.Column("parse_status", sa.String(length=32), nullable=False),
        sa.Column("parse_error", sa.Text(), nullable=True),
        sa.Column("domain_embedding", VectorType, nullable=True),
        sa.Column("structure_embedding", VectorType, nullable=True),
        sa.Column("domain_embedding_model", sa.String(length=160), nullable=True),
        sa.Column("structure_embedding_model", sa.String(length=160), nullable=True),
        sa.Column("domain_space_version", sa.Integer(), nullable=False),
        sa.Column("structure_space_version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_papers_user_id", "papers", ["user_id"], unique=False)
    op.create_index("ix_papers_external_id", "papers", ["external_id"], unique=False)
    op.create_index("ix_papers_file_hash", "papers", ["file_hash"], unique=False)
    op.create_index("ix_papers_lifecycle_stage", "papers", ["lifecycle_stage"], unique=False)
    op.create_index(
        "ix_papers_domain_embedding_model", "papers", ["domain_embedding_model"], unique=False
    )
    op.create_index(
        "ix_papers_structure_embedding_model", "papers", ["structure_embedding_model"], unique=False
    )

    op.create_table(
        "paper_blocks",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("paper_id", sa.String(length=36), nullable=False),
        sa.Column("block_index", sa.Integer(), nullable=False),
        sa.Column("block_type", sa.String(length=32), nullable=False),
        sa.Column("section_path", sa.String(length=255), nullable=False),
        sa.Column("page_number", sa.Integer(), nullable=False),
        sa.Column("bbox", JSONType, nullable=True),
        sa.Column("content_md", sa.Text(), nullable=False),
        sa.Column("latex_raw", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["paper_id"], ["papers.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_paper_blocks_paper_id", "paper_blocks", ["paper_id"], unique=False)

    op.create_table(
        "paper_artifacts",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("paper_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("layer_type", sa.String(length=32), nullable=False),
        sa.Column("target_block_id", sa.String(length=36), nullable=True),
        sa.Column("section_key", sa.String(length=255), nullable=True),
        sa.Column("content_json", JSONType, nullable=True),
        sa.Column("content_md", sa.Text(), nullable=False),
        sa.Column("model_used", sa.String(length=120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["paper_id"], ["papers.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_paper_artifacts_paper_id", "paper_artifacts", ["paper_id"], unique=False)
    op.create_index("ix_paper_artifacts_user_id", "paper_artifacts", ["user_id"], unique=False)
    op.create_index("ix_paper_artifacts_layer_type", "paper_artifacts", ["layer_type"], unique=False)

    op.create_table(
        "paper_skeletons",
        sa.Column("paper_id", sa.String(length=36), nullable=False),
        sa.Column("core_tension", sa.Text(), nullable=False),
        sa.Column("mechanism_pattern", sa.Text(), nullable=False),
        sa.Column("constraints_and_tradeoffs", sa.Text(), nullable=False),
        sa.Column("abstract_analogy", sa.Text(), nullable=False),
        sa.Column("keywords_de_domainized", JSONType, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["paper_id"], ["papers.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("paper_id"),
    )

    op.create_table(
        "interaction_events",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("paper_id", sa.String(length=36), nullable=True),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("payload", JSONType, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["paper_id"], ["papers.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_interaction_events_user_id", "interaction_events", ["user_id"], unique=False)
    op.create_index("ix_interaction_events_paper_id", "interaction_events", ["paper_id"], unique=False)
    op.create_index(
        "ix_interaction_events_event_type", "interaction_events", ["event_type"], unique=False
    )

    op.create_table(
        "model_usage_logs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("task_type", sa.String(length=64), nullable=False),
        sa.Column("provider", sa.String(length=64), nullable=False),
        sa.Column("model", sa.String(length=120), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_model_usage_logs_user_id", "model_usage_logs", ["user_id"], unique=False)
    op.create_index(
        "ix_model_usage_logs_task_type", "model_usage_logs", ["task_type"], unique=False
    )

    op.create_table(
        "public_catalog_papers",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False),
        sa.Column("external_id", sa.String(length=160), nullable=False),
        sa.Column("doi", sa.String(length=160), nullable=True),
        sa.Column("source_url", sa.Text(), nullable=False),
        sa.Column("pdf_url", sa.Text(), nullable=True),
        sa.Column("title", sa.String(length=512), nullable=False),
        sa.Column("authors", JSONType, nullable=False),
        sa.Column("abstract", sa.Text(), nullable=False),
        sa.Column("published_year", sa.Integer(), nullable=True),
        sa.Column("venue", sa.String(length=255), nullable=False),
        sa.Column("primary_discipline", sa.String(length=120), nullable=False),
        sa.Column("pool_track", sa.String(length=32), nullable=False),
        sa.Column("citation_count", sa.Integer(), nullable=False),
        sa.Column("core_tension", sa.Text(), nullable=False),
        sa.Column("mechanism_pattern", sa.Text(), nullable=False),
        sa.Column("constraints_and_tradeoffs", sa.Text(), nullable=False),
        sa.Column("abstract_analogy", sa.Text(), nullable=False),
        sa.Column("keywords_de_domainized", JSONType, nullable=False),
        sa.Column("skeleton_model", sa.String(length=160), nullable=True),
        sa.Column("domain_embedding", VectorType, nullable=True),
        sa.Column("structure_embedding", VectorType, nullable=True),
        sa.Column("domain_embedding_model", sa.String(length=160), nullable=True),
        sa.Column("structure_embedding_model", sa.String(length=160), nullable=True),
        sa.Column("domain_space_version", sa.Integer(), nullable=False),
        sa.Column("structure_space_version", sa.Integer(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_public_catalog_papers_external_id", "public_catalog_papers", ["external_id"], unique=True
    )
    op.create_index("ix_public_catalog_papers_doi", "public_catalog_papers", ["doi"], unique=False)
    op.create_index(
        "ix_public_catalog_papers_primary_discipline",
        "public_catalog_papers",
        ["primary_discipline"],
        unique=False,
    )
    op.create_index(
        "ix_public_catalog_papers_pool_track", "public_catalog_papers", ["pool_track"], unique=False
    )
    op.create_index(
        "ix_public_catalog_papers_domain_embedding_model",
        "public_catalog_papers",
        ["domain_embedding_model"],
        unique=False,
    )
    op.create_index(
        "ix_public_catalog_papers_structure_embedding_model",
        "public_catalog_papers",
        ["structure_embedding_model"],
        unique=False,
    )

    op.create_table(
        "daily_recommendations",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("rec_date", sa.Date(), nullable=False),
        sa.Column("catalog_paper_id", sa.String(length=36), nullable=False),
        sa.Column("track_type", sa.String(length=32), nullable=False),
        sa.Column("matched_user_paper_id", sa.String(length=36), nullable=True),
        sa.Column("isomorphic_score", sa.Float(), nullable=False),
        sa.Column("domain_sim", sa.Float(), nullable=False),
        sa.Column("structure_sim", sa.Float(), nullable=False),
        sa.Column("plain_reason_json", JSONType, nullable=False),
        sa.Column("preview_json", JSONType, nullable=True),
        sa.Column("feedback_status", sa.String(length=32), nullable=False),
        sa.Column("feedback_reason", sa.Text(), nullable=True),
        sa.Column("saved_paper_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["catalog_paper_id"], ["public_catalog_papers.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["matched_user_paper_id"], ["papers.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["saved_paper_id"], ["papers.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_daily_recommendations_user_id", "daily_recommendations", ["user_id"], unique=False
    )
    op.create_index(
        "ix_daily_recommendations_rec_date", "daily_recommendations", ["rec_date"], unique=False
    )
    op.create_index(
        "ix_daily_recommendations_catalog_paper_id",
        "daily_recommendations",
        ["catalog_paper_id"],
        unique=False,
    )
    op.create_index(
        "ix_daily_recommendations_feedback_status",
        "daily_recommendations",
        ["feedback_status"],
        unique=False,
    )

    op.create_table(
        "system_job_runs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("job_name", sa.String(length=64), nullable=False),
        sa.Column("run_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("details", JSONType, nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_system_job_runs_job_name", "system_job_runs", ["job_name"], unique=False)
    op.create_index("ix_system_job_runs_run_date", "system_job_runs", ["run_date"], unique=False)


def downgrade() -> None:
    op.drop_table("system_job_runs")
    op.drop_table("daily_recommendations")
    op.drop_table("public_catalog_papers")
    op.drop_table("model_usage_logs")
    op.drop_table("interaction_events")
    op.drop_table("paper_skeletons")
    op.drop_table("paper_artifacts")
    op.drop_table("paper_blocks")
    op.drop_table("papers")
    op.drop_table("user_profiles")
    op.drop_table("auth_otp_codes")
    op.drop_table("users")
