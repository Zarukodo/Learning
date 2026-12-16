import uuid
from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, JSONType


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    google_sub: Mapped[str | None] = mapped_column(String(128), unique=True, index=True, nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    recovery_key_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    profile: Mapped["UserProfile"] = relationship(
        back_populates="user", uselist=False, cascade="all, delete-orphan"
    )


class AuthOtpCode(Base):
    __tablename__ = "auth_otp_codes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    email: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    code_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class UserProfile(Base):
    __tablename__ = "user_profiles"

    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    interest_domains: Mapped[list] = mapped_column(JSONType, default=list)
    familiar_domains: Mapped[list] = mapped_column(JSONType, default=list)
    familiar_background_note: Mapped[str] = mapped_column(Text, default="")
    reading_preferences: Mapped[dict] = mapped_column(JSONType, default=dict)
    model_preferences: Mapped[dict] = mapped_column(JSONType, default=dict)
    mcp_preferences: Mapped[dict] = mapped_column(JSONType, default=dict)
    onboarding_completed: Mapped[bool] = mapped_column(Boolean, default=False)

    # Phase 2 forward-compatible taste & discovery fields
    taste_weights: Mapped[dict] = mapped_column(JSONType, default=dict)
    taste_summary_md: Mapped[str] = mapped_column(Text, default="")
    taste_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cross_domain_ratio: Mapped[float] = mapped_column(Float, default=0.3)
    daily_rec_count: Mapped[int] = mapped_column(Integer, default=5)

    user: Mapped["User"] = relationship(back_populates="profile")
