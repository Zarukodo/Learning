from collections.abc import AsyncGenerator
from pgvector.sqlalchemy import Vector
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy import JSON, event, text
from sqlalchemy.dialects.postgresql import JSONB

from app.core.config import settings

# Cross-DB JSON type: JSONB on PostgreSQL, JSON on SQLite
JSONType = JSON().with_variant(JSONB(), "postgresql")

# Unfixed-dimension Vector on PostgreSQL (supports heterogeneous embedding dims), JSON on SQLite
VectorType = Vector().with_variant(JSON(), "sqlite")

engine_kwargs = {"echo": False, "future": True}
if settings.DATABASE_URL.startswith("sqlite"):
    engine_kwargs["connect_args"] = {"check_same_thread": False, "timeout": 30}

engine = create_async_engine(settings.DATABASE_URL, **engine_kwargs)

if settings.DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA busy_timeout=15000")
        finally:
            cursor.close()
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session


async def get_sqlite_wal_status(db: AsyncSession) -> dict:
    """Return active database dialect, SQLite WAL status, and busy_timeout_ms."""
    dialect = db.bind.dialect.name if getattr(db, "bind", None) is not None else "sqlite"
    if dialect != "sqlite":
        return {
            "dialect": dialect,
            "journal_mode": dialect,
            "is_wal": True,
            "busy_timeout_ms": 0,
        }
    jm_res = await db.execute(text("PRAGMA journal_mode"))
    journal_mode = str(jm_res.scalar() or "").lower()
    bt_res = await db.execute(text("PRAGMA busy_timeout"))
    busy_timeout_ms = int(bt_res.scalar() or 0)
    return {
        "dialect": "sqlite",
        "journal_mode": journal_mode,
        "is_wal": journal_mode == "wal",
        "busy_timeout_ms": busy_timeout_ms,
    }


async def _ensure_sqlite_columns(conn, table_name: str, columns: dict[str, str]) -> None:
    res = await conn.execute(text(f"PRAGMA table_info({table_name})"))
    existing = {row[1] for row in res.fetchall()}
    for col_name, col_ddl in columns.items():
        if col_name not in existing:
            await conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}"))


async def init_db() -> None:
    """Create tables automatically for local SQLite dev; production uses Alembic."""
    async with engine.begin() as conn:
        if not settings.DATABASE_URL.startswith("sqlite"):
            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        await conn.run_sync(Base.metadata.create_all)
        if settings.DATABASE_URL.startswith("sqlite"):
            await _ensure_sqlite_columns(
                conn,
                "users",
                {
                    "google_sub": "VARCHAR(128)",
                    "avatar_url": "VARCHAR(512)",
                    "recovery_key_hash": "VARCHAR(64)",
                },
            )
            await _ensure_sqlite_columns(
                conn,
                "user_profiles",
                {
                    "taste_weights": "JSON",
                    "taste_summary_md": "TEXT",
                    "taste_updated_at": "DATETIME",
                    "cross_domain_ratio": "FLOAT DEFAULT 0.3",
                    "daily_rec_count": "INTEGER DEFAULT 5",
                    "mcp_preferences": "JSON",
                },
            )
            await _ensure_sqlite_columns(
                conn,
                "public_catalog_papers",
                {
                    "source_category": "VARCHAR(32) DEFAULT 'academic_api'",
                    "credibility_tier": "INTEGER DEFAULT 1",
                    "credibility_score": "FLOAT DEFAULT 0.9",
                    "source_domain": "VARCHAR(160) DEFAULT ''",
                },
            )
            await _ensure_sqlite_columns(
                conn,
                "papers",
                {
                    "source_url": "TEXT",
                    "reader_snapshot_html": "TEXT",
                    "domain_embedding": "JSON",
                    "structure_embedding": "JSON",
                    "domain_embedding_model": "VARCHAR(160)",
                    "structure_embedding_model": "VARCHAR(160)",
                    "domain_space_version": "INTEGER DEFAULT 1",
                    "structure_space_version": "INTEGER DEFAULT 1",
                    "nebula_x": "FLOAT",
                    "nebula_y": "FLOAT",
                    "nebula_struct_x": "FLOAT",
                    "nebula_struct_y": "FLOAT",
                    "nebula_hybrid_x": "FLOAT",
                    "nebula_hybrid_y": "FLOAT",
                    "nebula_cluster_id": "INTEGER",
                    "nebula_struct_cluster_id": "INTEGER",
                    "nebula_hybrid_cluster_id": "INTEGER",
                },
            )
