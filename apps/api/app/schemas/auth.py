from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    onboarding_completed: bool


class UserMeResponse(BaseModel):
    id: str
    email: str
    display_name: str
    onboarding_completed: bool
    interest_domains: list[str]
    familiar_domains: list[str]
    familiar_background_note: str
    reading_preferences: dict
