from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "Academic Nebula Workbench"
    ENVIRONMENT: str = "development"
    SECRET_KEY: str = "dev-change-this-secret-key-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 10080
    FRONTEND_URL: str = "http://localhost:5173"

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

    # Google OAuth 2.0
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://127.0.0.1:8000/api/v1/auth/google/callback"

    # SMTP for Email OTP Login
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    SMTP_USE_TLS: bool = True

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
