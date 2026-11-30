from collections.abc import AsyncGenerator
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy import JSON, text
from sqlalchemy.dialects.postgresql import JSONB

from app.core.config import settings

# Cross-DB JSON type: JSONB on PostgreSQL, JSON on SQLite
JSONType = JSON().with_variant(JSONB(), "postgresql")

engine_kwargs = {"echo": False, "future": True}
if settings.DATABASE_URL.startswith("sqlite"):
    engine_kwargs["connect_args"] = {"check_same_thread": False}

engine = create_async_engine(settings.DATABASE_URL, **engine_kwargs)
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


async def init_db() -> None:
    """Create tables automatically for local SQLite dev; production uses Alembic."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        if settings.DATABASE_URL.startswith("sqlite"):
            cols_res = await conn.execute(text("PRAGMA table_info(users)"))
            existing_cols = {row[1] for row in cols_res.fetchall()}
            if "google_sub" not in existing_cols:
                await conn.execute(text("ALTER TABLE users ADD COLUMN google_sub VARCHAR(128)"))
            if "avatar_url" not in existing_cols:
                await conn.execute(text("ALTER TABLE users ADD COLUMN avatar_url VARCHAR(512)"))

            pcols_res = await conn.execute(text("PRAGMA table_info(papers)"))
            p_existing = {row[1] for row in pcols_res.fetchall()}
            if "source_url" not in p_existing:
                await conn.execute(text("ALTER TABLE papers ADD COLUMN source_url TEXT"))
            if "reader_snapshot_html" not in p_existing:
                await conn.execute(text("ALTER TABLE papers ADD COLUMN reader_snapshot_html TEXT"))
