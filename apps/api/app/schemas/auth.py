from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class EmailOtpRequest(BaseModel):
    email: EmailStr


class EmailOtpVerifyRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)
    display_name: str | None = Field(default=None, max_length=80)


class ChangePasswordRequest(BaseModel):
    current_password: str = ""
    new_password: str = Field(min_length=6, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ForgotPasswordResetRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)
    new_password: str = Field(min_length=6, max_length=128)


class ForgotPasswordRecoveryKeyRequest(BaseModel):
    email: EmailStr
    recovery_key: str = Field(min_length=8, max_length=64)
    new_password: str = Field(min_length=6, max_length=128)


class AuthProvidersResponse(BaseModel):
    password_enabled: bool = True
    google_enabled: bool
    email_otp_enabled: bool
    mail_provider: str = "none"
    local_reset_available: bool = True


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    onboarding_completed: bool


class UserMeResponse(BaseModel):
    id: str
    email: str
    display_name: str
    avatar_url: str | None = None
    has_password: bool = True
    google_linked: bool = False
    has_recovery_key: bool = False
    onboarding_completed: bool
    interest_domains: list[str]
    familiar_domains: list[str]
    familiar_background_note: str
    reading_preferences: dict
