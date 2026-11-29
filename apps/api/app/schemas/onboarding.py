from pydantic import BaseModel, Field


class OnboardingPayload(BaseModel):
    interest_domains: list[str] = Field(min_length=1, max_length=20)
    familiar_domains: list[str] = Field(min_length=1, max_length=15)
    familiar_background_note: str = Field(default="", max_length=1000)
    reading_preferences: dict = Field(
        default_factory=lambda: {
            "style": "intuition_first",
            "language": "zh-TW",
            "preserve_english_terms": True,
        }
    )
    model_mode: str = Field(default="cloud_default")


class OnboardingResponse(BaseModel):
    onboarding_completed: bool
    interest_domains: list[str]
    familiar_domains: list[str]
    familiar_background_note: str
    reading_preferences: dict
