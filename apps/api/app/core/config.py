import sys
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "LearningLibrary"
    ENVIRONMENT: str = "development"
    SECRET_KEY: str = "dev-change-this-secret-key-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 10080
    FRONTEND_URL: str = "http://localhost:5173"
    WEB_DIST_DIR: str = ""

    DATABASE_URL: str = "sqlite+aiosqlite:///./data/academic_nebula.db"
    REDIS_URL: str = "redis://redis:6379/0"
    STORAGE_DIR: str = "./data/storage"

    DEFAULT_CLOUD_PROVIDER: str = "gemini"
    GEMINI_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"
    ANTHROPIC_API_KEY: str = ""
    OLLAMA_BASE_URL: str = "http://localhost:11434"

    DEFAULT_MACRO_MODEL: str = "gemini-3.8-flash"
    DEFAULT_MICRO_MODEL: str = "gemini-2.5-pro"
    DEFAULT_ANALOGY_MODEL: str = "gemini-3.8-flash"
    DEFAULT_SKELETON_MODEL: str = "gemini-3.8-flash"
    DEFAULT_EMBEDDING_MODEL: str = "gemini-embedding-001"

    # Phase 2 Background Collector & Scheduler
    ENABLE_BACKGROUND_SCHEDULER: bool = False
    DAILY_CATALOG_FETCH_LIMIT: int = 8
    OPENALEX_API_EMAIL: str = ""
    SEMANTIC_SCHOLAR_API_KEY: str = ""
    WEB_SEARCH_PROVIDER: str = ""  # "" | "none" | "searxng" | "brave" | "tavily" | "serper"
    SEARXNG_BASE_URL: str = ""
    WEB_SEARCH_API_KEY: str = ""

    # Phase 4 Local MCP Server
    MCP_ALLOW_REMOTE: bool = False

    # Google OAuth 2.0
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://127.0.0.1:8000/api/v1/auth/google/callback"

    # SMTP / Email Delivery (for OTP Login & Password Reset)
    MAIL_PROVIDER: str = ""  # "" (auto) | "none" | "smtp" | "resend"
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    SMTP_USE_TLS: bool = True
    RESEND_API_KEY: str = ""
    RESEND_FROM: str = ""

    CORS_ORIGINS: List[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    def ensure_dirs(self) -> None:
        Path(self.STORAGE_DIR).mkdir(parents=True, exist_ok=True)
        if self.DATABASE_URL.startswith("sqlite"):
            db_path = self.DATABASE_URL.split("///")[-1]
            if db_path and db_path != ":memory:":
                Path(db_path).parent.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_dirs()


def resolve_web_dist_dir() -> Path | None:
    """Locate pre-built frontend static files for single-process / portable mode."""
    candidates: list[Path] = []
    if settings.WEB_DIST_DIR:
        candidates.append(Path(settings.WEB_DIST_DIR))
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidates.append(Path(meipass) / "web_dist")
        candidates.append(Path(sys.executable).resolve().parent / "web_dist")
    # Repo layout: apps/api/app/core/config.py -> apps/web/dist
    candidates.append(Path(__file__).resolve().parents[3] / "web" / "dist")

    for candidate in candidates:
        if (candidate / "index.html").is_file():
            return candidate.resolve()
    return None
