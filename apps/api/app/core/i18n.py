"""Language resolution helpers so backend AI prompts match the user's UI locale."""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.models.user import UserProfile


def normalize_lang(lang: str | None) -> str:
    raw = (lang or "").strip().lower()
    if raw.startswith("en") or "english" in raw:
        return "en"
    return "zh-TW"


def resolve_user_lang(profile: "UserProfile | None") -> str:
    if not profile:
        return "zh-TW"
    prefs = profile.reading_preferences or {}
    return normalize_lang(prefs.get("language"))


def is_english(lang: str | None) -> bool:
    return normalize_lang(lang) == "en"


def ai_language_name(lang: str | None) -> str:
    return "English" if is_english(lang) else "繁體中文"
