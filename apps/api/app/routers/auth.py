from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.model_router import DEFAULT_TASK_CONFIGS
from app.core.security import create_access_token, get_current_user, hash_password, verify_password
from app.models.user import User, UserProfile
from app.schemas.auth import LoginRequest, RegisterRequest, TokenResponse, UserMeResponse

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_db)):
    existing = (
        await db.execute(select(User).where(User.email == payload.email.lower()))
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail="此 Email 已被註冊")

    user = User(
        email=payload.email.lower(),
        password_hash=hash_password(payload.password),
        display_name=payload.display_name.strip(),
    )
    db.add(user)
    await db.flush()

    profile = UserProfile(
        user_id=user.id,
        interest_domains=[],
        familiar_domains=[],
        reading_preferences={
            "style": "intuition_first",
            "language": "zh-TW",
            "preserve_english_terms": True,
        },
        model_preferences={"task_configs": DEFAULT_TASK_CONFIGS, "api_keys": {}, "endpoints": {}},
        onboarding_completed=False,
    )
    db.add(profile)
    await db.commit()

    token = create_access_token(user.id)
    return TokenResponse(access_token=token, onboarding_completed=False)


@router.post("/login", response_model=TokenResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    user = (
        await db.execute(select(User).where(User.email == payload.email.lower()))
    ).scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Email 或密碼錯誤")

    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
    ).scalar_one_or_none()
    token = create_access_token(user.id)
    return TokenResponse(
        access_token=token,
        onboarding_completed=bool(profile and profile.onboarding_completed),
    )


@router.get("/me", response_model=UserMeResponse)
async def get_me(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    return UserMeResponse(
        id=current_user.id,
        email=current_user.email,
        display_name=current_user.display_name,
        onboarding_completed=bool(profile and profile.onboarding_completed),
        interest_domains=profile.interest_domains if profile else [],
        familiar_domains=profile.familiar_domains if profile else [],
        familiar_background_note=profile.familiar_background_note if profile else "",
        reading_preferences=profile.reading_preferences if profile else {},
    )
