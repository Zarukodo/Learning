import asyncio
import hashlib
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from jose import JWTError, jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.model_router import DEFAULT_TASK_CONFIGS
from app.core.security import create_access_token, get_current_user, hash_password, verify_password
from app.models.user import AuthOtpCode, User, UserProfile
from app.schemas.auth import (
    AuthProvidersResponse,
    EmailOtpRequest,
    EmailOtpVerifyRequest,
    LoginRequest,
    RegisterRequest,
    TokenResponse,
    UserMeResponse,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _default_profile(user_id: str) -> UserProfile:
    return UserProfile(
        user_id=user_id,
        interest_domains=[],
        familiar_domains=[],
        reading_preferences={
            "style": "intuition_first",
            "language": "zh-TW",
            "preserve_english_terms": True,
        },
        model_preferences={"task_configs": DEFAULT_TASK_CONFIGS, "providers": {}, "api_keys": {}, "endpoints": {}},
        onboarding_completed=False,
    )


def _hash_otp(email: str, code: str) -> str:
    return hashlib.sha256(f"{email.lower()}:{code}:{settings.SECRET_KEY}".encode()).hexdigest()


def _send_otp_email_sync(recipient: str, code: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = f"【LearningLibrary】您的登入驗證碼：{code}"
    msg["From"] = settings.SMTP_FROM or settings.SMTP_USER
    msg["To"] = recipient
    msg.set_content(
        f"您好，\n\n您正在使用 Email 驗證碼登入「LearningLibrary」。\n"
        f"您的 6 位數驗證碼為：{code}\n\n"
        "此驗證碼將於 10 分鐘後失效。若非本人操作，請忽略此郵件。"
    )
    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as server:
        if settings.SMTP_USE_TLS:
            server.starttls()
        if settings.SMTP_USER and settings.SMTP_PASSWORD:
            server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        server.send_message(msg)


@router.get("/providers", response_model=AuthProvidersResponse)
async def get_auth_providers():
    return AuthProvidersResponse(
        password_enabled=True,
        google_enabled=bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET),
        email_otp_enabled=bool(settings.SMTP_HOST),
    )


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
    db.add(_default_profile(user.id))
    await db.commit()

    token = create_access_token(user.id)
    return TokenResponse(access_token=token, onboarding_completed=False)


@router.post("/login", response_model=TokenResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    user = (
        await db.execute(select(User).where(User.email == payload.email.lower()))
    ).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=401, detail="Email 或密碼錯誤")
    if not user.password_hash:
        raise HTTPException(
            status_code=401,
            detail="此帳號透過 Google 或郵件驗證碼建立，請使用 Google 登入或 Email 驗證碼登入",
        )
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Email 或密碼錯誤")

    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
    ).scalar_one_or_none()
    token = create_access_token(user.id)
    return TokenResponse(
        access_token=token,
        onboarding_completed=bool(profile and profile.onboarding_completed),
    )


@router.post("/email-otp/request")
async def request_email_otp(payload: EmailOtpRequest, db: AsyncSession = Depends(get_db)):
    if not settings.SMTP_HOST:
        raise HTTPException(
            status_code=503,
            detail="尚未在伺服器設定 SMTP 寄信服務（SMTP_HOST），目前無法寄出信箱驗證碼。請改用 Email＋密碼登入，或設定 SMTP 環境變數。",
        )

    email = payload.email.lower()
    code = f"{secrets.randbelow(1_000_000):06d}"
    otp = AuthOtpCode(
        email=email,
        code_hash=_hash_otp(email, code),
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
    )
    db.add(otp)
    await db.commit()

    try:
        await asyncio.to_thread(_send_otp_email_sync, email, code)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"寄送驗證碼郵件失敗: {e}")

    return {"sent": True, "message": "6 位數驗證碼已寄至您的信箱（10 分鐘內有效）"}


@router.post("/email-otp/verify", response_model=TokenResponse)
async def verify_email_otp(payload: EmailOtpVerifyRequest, db: AsyncSession = Depends(get_db)):
    email = payload.email.lower()
    otp = (
        await db.execute(
            select(AuthOtpCode)
            .where(AuthOtpCode.email == email, AuthOtpCode.used == False)  # noqa: E712
            .order_by(AuthOtpCode.created_at.desc())
        )
    ).scalars().first()

    if not otp:
        raise HTTPException(status_code=400, detail="找不到有效的驗證碼，請重新發送")

    now = datetime.now(timezone.utc)
    exp = otp.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now:
        raise HTTPException(status_code=400, detail="驗證碼已過期，請重新發送")
    if otp.attempts >= 5:
        raise HTTPException(status_code=429, detail="驗證嘗試次數過多，請重新發送驗證碼")

    if not secrets.compare_digest(otp.code_hash, _hash_otp(email, payload.code.strip())):
        otp.attempts += 1
        await db.commit()
        raise HTTPException(status_code=400, detail="驗證碼不正確")

    otp.used = True
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    onboarding_done = False
    if not user:
        display_name = (payload.display_name or email.split("@")[0]).strip()
        user = User(email=email, password_hash="", display_name=display_name)
        db.add(user)
        await db.flush()
        db.add(_default_profile(user.id))
    else:
        profile = (
            await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
        ).scalar_one_or_none()
        onboarding_done = bool(profile and profile.onboarding_completed)

    await db.commit()
    token = create_access_token(user.id)
    return TokenResponse(access_token=token, onboarding_completed=onboarding_done)


@router.get("/google/login")
async def google_login():
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise HTTPException(
            status_code=503,
            detail="尚未在伺服器設定 Google OAuth（GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET），請設定後再使用 Google 登入。",
        )
    state = jwt.encode(
        {
            "purpose": "google_oauth",
            "nonce": secrets.token_urlsafe(16),
            "exp": datetime.now(timezone.utc) + timedelta(minutes=10),
        },
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )
    params = urlencode(
        {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "redirect_uri": settings.GOOGLE_REDIRECT_URI,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "offline",
            "prompt": "select_account",
        }
    )
    return RedirectResponse(url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}")


@router.get("/google/callback")
async def google_callback(
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    frontend = settings.FRONTEND_URL.rstrip("/")
    if error or not code or not state:
        return RedirectResponse(url=f"{frontend}/auth?error={error or 'google_auth_cancelled'}")

    try:
        decoded = jwt.decode(state, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        if decoded.get("purpose") != "google_oauth":
            raise JWTError("Invalid state purpose")
    except JWTError:
        return RedirectResponse(url=f"{frontend}/auth?error=invalid_oauth_state")

    async with httpx.AsyncClient(timeout=20.0) as http:
        tok_res = await http.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "redirect_uri": settings.GOOGLE_REDIRECT_URI,
                "grant_type": "authorization_code",
            },
        )
        if tok_res.status_code != 200:
            return RedirectResponse(url=f"{frontend}/auth?error=google_token_exchange_failed")
        access_tok = tok_res.json().get("access_token")

        info_res = await http.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_tok}"},
        )
        if info_res.status_code != 200:
            return RedirectResponse(url=f"{frontend}/auth?error=google_userinfo_failed")
        userinfo = info_res.json()

    google_sub = userinfo.get("sub")
    email = (userinfo.get("email") or "").lower()
    if not email or not userinfo.get("email_verified"):
        return RedirectResponse(url=f"{frontend}/auth?error=google_email_unverified")

    display_name = userinfo.get("name") or email.split("@")[0]
    avatar_url = userinfo.get("picture")

    user = (
        await db.execute(select(User).where(User.google_sub == google_sub))
    ).scalar_one_or_none()
    if not user:
        user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if user:
            user.google_sub = google_sub
            if avatar_url and not user.avatar_url:
                user.avatar_url = avatar_url

    onboarding_done = False
    if not user:
        user = User(
            email=email,
            password_hash="",
            display_name=display_name[:120],
            google_sub=google_sub,
            avatar_url=avatar_url,
        )
        db.add(user)
        await db.flush()
        db.add(_default_profile(user.id))
    else:
        profile = (
            await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
        ).scalar_one_or_none()
        onboarding_done = bool(profile and profile.onboarding_completed)

    await db.commit()
    jwt_token = create_access_token(user.id)
    cb_params = urlencode(
        {
            "token": jwt_token,
            "onboarding_completed": "true" if onboarding_done else "false",
        }
    )
    return RedirectResponse(url=f"{frontend}/auth/callback?{cb_params}")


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
        avatar_url=current_user.avatar_url,
        onboarding_completed=bool(profile and profile.onboarding_completed),
        interest_domains=profile.interest_domains if profile else [],
        familiar_domains=profile.familiar_domains if profile else [],
        familiar_background_note=profile.familiar_background_note if profile else "",
        reading_preferences=profile.reading_preferences if profile else {},
    )
