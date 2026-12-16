import asyncio
import hashlib
import logging
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from urllib.parse import urlencode, urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from jose import JWTError, jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.mail import (
    clear_local_reset_code_file,
    get_local_reset_code_path,
    is_mail_delivery_enabled,
    load_mail_settings,
    send_resend_email_async,
    send_smtp_email_sync,
    write_local_reset_code_file,
)
from app.core.model_router import DEFAULT_TASK_CONFIGS
from app.core.security import create_access_token, get_current_user, hash_password, verify_password
from app.models.user import AuthOtpCode, User, UserProfile
from app.schemas.auth import (
    AuthProvidersResponse,
    ChangePasswordRequest,
    EmailOtpRequest,
    EmailOtpVerifyRequest,
    ForgotPasswordRecoveryKeyRequest,
    ForgotPasswordRequest,
    ForgotPasswordResetRequest,
    LoginRequest,
    RegisterRequest,
    TokenResponse,
    UserMeResponse,
)

logger = logging.getLogger(__name__)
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


def _hash_otp(email: str, code: str, purpose: str = "login") -> str:
    if purpose == "login":
        return hashlib.sha256(f"{email.lower()}:{code}:{settings.SECRET_KEY}".encode()).hexdigest()
    return hashlib.sha256(f"{purpose}:{email.lower()}:{code}:{settings.SECRET_KEY}".encode()).hexdigest()


def _is_safe_frontend_origin(candidate: str | None) -> str | None:
    if not candidate:
        return None
    try:
        parsed = urlparse(candidate.strip())
    except Exception:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
    allowed = {settings.FRONTEND_URL.rstrip("/")} | {o.rstrip("/") for o in settings.CORS_ORIGINS}
    host = (parsed.hostname or "").lower()
    if origin in allowed or host in ("localhost", "127.0.0.1"):
        return origin
    return None


def _resolve_frontend_origin(request: Request, explicit_origin: str | None = None) -> str:
    for raw in (explicit_origin, request.headers.get("origin"), request.headers.get("referer")):
        safe = _is_safe_frontend_origin(raw)
        if safe:
            return safe
    return settings.FRONTEND_URL.rstrip("/")


def _is_local_request(request: Request) -> bool:
    client_host = (request.client.host if request.client else "") or ""
    return client_host in {"127.0.0.1", "::1", "localhost", "testclient", ""}


def _hash_recovery_key(raw_key: str) -> str:
    normalized = raw_key.strip().upper()
    return hashlib.sha256(f"recovery:{normalized}:{settings.SECRET_KEY}".encode()).hexdigest()


def _send_email_message_sync(recipient: str, subject: str, body: str) -> None:
    send_smtp_email_sync(recipient, subject, body)


def _send_otp_email_sync(recipient: str, code: str) -> None:
    _send_email_message_sync(
        recipient,
        f"【LearningLibrary】您的登入驗證碼：{code}",
        (
            f"您好，\n\n您正在使用 Email 驗證碼登入「LearningLibrary」。\n"
            f"您的 6 位數驗證碼為：{code}\n\n"
            "此驗證碼將於 10 分鐘後失效。若非本人操作，請忽略此郵件。"
        ),
    )


def _send_reset_email_sync(recipient: str, code: str) -> None:
    _send_email_message_sync(
        recipient,
        f"【LearningLibrary】密碼重設驗證碼：{code}",
        (
            f"您好，\n\n您正在重設「LearningLibrary」帳號的登入密碼。\n"
            f"您的 6 位數密碼重設驗證碼為：{code}\n\n"
            "此驗證碼將於 10 分鐘後失效。若非本人操作，請立即忽略此郵件。"
        ),
    )


@router.get("/providers", response_model=AuthProvidersResponse)
async def get_auth_providers(request: Request):
    mail_cfg = load_mail_settings()
    mail_enabled = is_mail_delivery_enabled(mail_cfg)
    return AuthProvidersResponse(
        password_enabled=True,
        google_enabled=bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET),
        email_otp_enabled=mail_enabled,
        mail_provider=mail_cfg["provider"] if mail_enabled else "none",
        local_reset_available=_is_local_request(request),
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
    mail_cfg = load_mail_settings()
    if not is_mail_delivery_enabled(mail_cfg):
        raise HTTPException(
            status_code=503,
            detail="尚未設定寄信服務（SMTP / Resend），目前無法寄出信箱驗證碼。請改用 Email＋密碼登入，或登入後於「AI 設定 → 寄信設定」填入。",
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
        if mail_cfg["provider"] == "resend":
            await send_resend_email_async(
                email,
                f"【LearningLibrary】您的登入驗證碼：{code}",
                (
                    f"您好，\n\n您正在使用 Email 驗證碼登入「LearningLibrary」。\n"
                    f"您的 6 位數驗證碼為：{code}\n\n"
                    "此驗證碼將於 10 分鐘後失效。若非本人操作，請忽略此郵件。"
                ),
                mail_cfg,
            )
        else:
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


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if current_user.password_hash:
        if not payload.current_password or not verify_password(
            payload.current_password, current_user.password_hash
        ):
            raise HTTPException(status_code=400, detail="目前密碼不正確")

    current_user.password_hash = hash_password(payload.new_password)
    await db.commit()
    return {"updated": True, "has_password": True, "message": "密碼已成功更新"}


@router.post("/forgot-password/request")
async def request_forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    mail_cfg = load_mail_settings()
    mail_enabled = is_mail_delivery_enabled(mail_cfg)
    is_local = _is_local_request(request)

    if not mail_enabled and not is_local:
        raise HTTPException(
            status_code=503,
            detail="尚未設定寄信服務（SMTP / Resend），無法由遠端寄出重設驗證碼。請使用離線救援金鑰重設，或聯繫管理員。",
        )

    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()

    if mail_enabled:
        if user:
            code = f"{secrets.randbelow(1_000_000):06d}"
            otp = AuthOtpCode(
                email=email,
                code_hash=_hash_otp(email, code, purpose="password_reset"),
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
            )
            db.add(otp)
            await db.commit()
            try:
                if mail_cfg["provider"] == "resend":
                    await send_resend_email_async(
                        email,
                        f"【LearningLibrary】密碼重設驗證碼：{code}",
                        (
                            f"您好，\n\n您正在重設「LearningLibrary」帳號的登入密碼。\n"
                            f"您的 6 位數密碼重設驗證碼為：{code}\n\n"
                            "此驗證碼將於 10 分鐘後失效。若非本人操作，請立即忽略此郵件。"
                        ),
                        mail_cfg,
                    )
                else:
                    await asyncio.to_thread(_send_reset_email_sync, email, code)
            except Exception as e:
                raise HTTPException(status_code=502, detail=f"寄送重設密碼郵件失敗: {e}")

        return {
            "sent": True,
            "delivery_mode": "email",
            "message": "若該信箱已註冊，6 位數密碼重設驗證碼已寄至信箱（10 分鐘內有效）",
        }

    # Localhost Zero-Setup Mode: write 6-digit code to local data/password_reset_code.txt
    code_path = get_local_reset_code_path().resolve()
    if user:
        code = f"{secrets.randbelow(1_000_000):06d}"
        otp = AuthOtpCode(
            email=email,
            code_hash=_hash_otp(email, code, purpose="password_reset"),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
        )
        db.add(otp)
        await db.commit()
        write_local_reset_code_file(email, code)

    return {
        "sent": True,
        "delivery_mode": "local_file",
        "local_file_path": str(code_path),
        "message": f"尚未設定外部寄信服務，已改為產生本機驗證碼檔案：{code_path}（10 分鐘內有效，請開啟該檔案查看 6 位數驗證碼）",
    }


@router.post("/forgot-password/reset")
async def reset_forgot_password(
    payload: ForgotPasswordResetRequest, db: AsyncSession = Depends(get_db)
):
    email = payload.email.lower()
    otp = (
        await db.execute(
            select(AuthOtpCode)
            .where(AuthOtpCode.email == email, AuthOtpCode.used == False)  # noqa: E712
            .order_by(AuthOtpCode.created_at.desc())
        )
    ).scalars().first()

    if not otp:
        raise HTTPException(status_code=400, detail="找不到有效的重設驗證碼，請重新申請")

    now = datetime.now(timezone.utc)
    exp = otp.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now:
        raise HTTPException(status_code=400, detail="驗證碼已過期，請重新申請")
    if otp.attempts >= 5:
        raise HTTPException(status_code=429, detail="驗證嘗試次數過多，請重新申請驗證碼")

    if not secrets.compare_digest(
        otp.code_hash, _hash_otp(email, payload.code.strip(), purpose="password_reset")
    ):
        otp.attempts += 1
        await db.commit()
        raise HTTPException(status_code=400, detail="驗證碼不正確")

    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=400, detail="找不到對應帳號")

    otp.used = True
    user.password_hash = hash_password(payload.new_password)
    await db.commit()
    clear_local_reset_code_file()
    return {"reset": True, "message": "密碼已重設成功，請使用新密碼登入"}


@router.post("/recovery-key/generate")
async def generate_recovery_key(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    raw_hex = secrets.token_hex(6).upper()
    recovery_key = f"NEB-{raw_hex[0:4]}-{raw_hex[4:8]}-{raw_hex[8:12]}"
    current_user.recovery_key_hash = _hash_recovery_key(recovery_key)
    await db.commit()
    return {
        "recovery_key": recovery_key,
        "has_recovery_key": True,
        "message": "已產生一次性離線救援金鑰，請妥善保存（此明文僅顯示一次）。",
    }


@router.post("/forgot-password/reset-with-recovery-key")
async def reset_password_with_recovery_key(
    payload: ForgotPasswordRecoveryKeyRequest,
    db: AsyncSession = Depends(get_db),
):
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if not user or not user.recovery_key_hash:
        raise HTTPException(status_code=400, detail="帳號不存在或尚未設定離線救援金鑰")

    if not secrets.compare_digest(
        user.recovery_key_hash, _hash_recovery_key(payload.recovery_key)
    ):
        raise HTTPException(status_code=400, detail="離線救援金鑰不正確")

    user.password_hash = hash_password(payload.new_password)
    user.recovery_key_hash = None
    await db.commit()
    return {"reset": True, "message": "已透過離線救援金鑰成功重設密碼（該救援金鑰已自動失效），請使用新密碼登入。"}


@router.get("/google/login")
async def google_login(request: Request, origin: str | None = Query(default=None)):
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise HTTPException(
            status_code=503,
            detail="尚未在伺服器設定 Google OAuth（GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET），請設定後再使用 Google 登入。",
        )
    frontend_origin = _resolve_frontend_origin(request, origin)
    state = jwt.encode(
        {
            "purpose": "google_oauth",
            "frontend_origin": frontend_origin,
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
    error_description: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    frontend = settings.FRONTEND_URL.rstrip("/")
    decoded: dict | None = None
    if state:
        try:
            decoded = jwt.decode(state, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
            state_origin = _is_safe_frontend_origin(decoded.get("frontend_origin"))
            if state_origin:
                frontend = state_origin
        except JWTError as exc:
            logger.warning("Google OAuth invalid state: %s", exc)
            return RedirectResponse(url=f"{frontend}/auth?error=invalid_oauth_state")

    def _fail_redirect(err_code: str, detail: str = "") -> RedirectResponse:
        q = {"error": err_code}
        if detail:
            q["detail"] = detail[:220]
        return RedirectResponse(url=f"{frontend}/auth?{urlencode(q)}")

    if error or not code or not state or not decoded:
        logger.warning("Google OAuth callback error=%s desc=%s", error, error_description)
        return _fail_redirect(error or "google_auth_cancelled", error_description or "")

    if decoded.get("purpose") != "google_oauth":
        return _fail_redirect("invalid_oauth_state")

    try:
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
                tok_err = ""
                try:
                    j = tok_res.json()
                    tok_err = f"{j.get('error', '')}: {j.get('error_description', '')}".strip(": ")
                except Exception:
                    tok_err = tok_res.text[:160]
                logger.warning(
                    "Google token exchange failed (%s): %s | redirect_uri=%s",
                    tok_res.status_code,
                    tok_err,
                    settings.GOOGLE_REDIRECT_URI,
                )
                return _fail_redirect("google_token_exchange_failed", tok_err)

            access_tok = tok_res.json().get("access_token")
            info_res = await http.get(
                "https://openidconnect.googleapis.com/v1/userinfo",
                headers={"Authorization": f"Bearer {access_tok}"},
            )
            if info_res.status_code != 200:
                logger.warning("Google userinfo failed (%s): %s", info_res.status_code, info_res.text[:160])
                return _fail_redirect("google_userinfo_failed")
            userinfo = info_res.json()
    except httpx.HTTPError as exc:
        logger.warning("Google OAuth HTTP transport error: %s", exc)
        return _fail_redirect("google_network_error", str(exc))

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
        has_password=bool(current_user.password_hash),
        google_linked=bool(current_user.google_sub),
        has_recovery_key=bool(current_user.recovery_key_hash),
        onboarding_completed=bool(profile and profile.onboarding_completed),
        interest_domains=profile.interest_domains if profile else [],
        familiar_domains=profile.familiar_domains if profile else [],
        familiar_background_note=profile.familiar_background_note if profile else "",
        reading_preferences=profile.reading_preferences if profile else {},
    )
