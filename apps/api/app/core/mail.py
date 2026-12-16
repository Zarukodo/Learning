import json
import smtplib
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Literal

import httpx

from app.core.config import settings
from app.core.storage import storage_backend

MailProvider = Literal["none", "smtp", "resend"]


def get_data_dir() -> Path:
    data_dir = storage_backend.base_path.parent
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir


def get_mail_settings_path() -> Path:
    return get_data_dir() / "mail_settings.json"


def get_local_reset_code_path() -> Path:
    return get_data_dir() / "password_reset_code.txt"


def load_mail_settings() -> dict[str, Any]:
    """Load effective mail settings from data/mail_settings.json with .env fallback."""
    file_cfg: dict[str, Any] = {}
    path = get_mail_settings_path()
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                file_cfg = loaded
        except Exception:
            file_cfg = {}

    smtp_host = str(file_cfg.get("smtp_host") or settings.SMTP_HOST or "").strip()
    smtp_port = int(file_cfg.get("smtp_port") or settings.SMTP_PORT or 587)
    smtp_user = str(file_cfg.get("smtp_user") or settings.SMTP_USER or "").strip()
    smtp_password = str(file_cfg.get("smtp_password") or settings.SMTP_PASSWORD or "")
    smtp_from = str(file_cfg.get("smtp_from") or settings.SMTP_FROM or smtp_user or "").strip()
    smtp_use_tls = (
        bool(file_cfg["smtp_use_tls"])
        if "smtp_use_tls" in file_cfg
        else bool(settings.SMTP_USE_TLS)
    )

    resend_api_key = str(file_cfg.get("resend_api_key") or settings.RESEND_API_KEY or "").strip()
    resend_from = str(
        file_cfg.get("resend_from") or settings.RESEND_FROM or "LearningLibrary <onboarding@resend.dev>"
    ).strip()

    raw_provider = str(file_cfg.get("provider") or settings.MAIL_PROVIDER or "").strip().lower()
    if raw_provider in ("none", "smtp", "resend"):
        provider: MailProvider = raw_provider  # type: ignore[assignment]
    elif smtp_host:
        provider = "smtp"
    elif resend_api_key:
        provider = "resend"
    else:
        provider = "none"

    return {
        "provider": provider,
        "smtp_host": smtp_host,
        "smtp_port": smtp_port,
        "smtp_user": smtp_user,
        "smtp_password": smtp_password,
        "smtp_from": smtp_from,
        "smtp_use_tls": smtp_use_tls,
        "resend_api_key": resend_api_key,
        "resend_from": resend_from,
    }


def save_mail_settings(payload: dict[str, Any]) -> dict[str, Any]:
    existing = load_mail_settings()
    provider = str(payload.get("provider") or "none").strip().lower()
    if provider not in ("none", "smtp", "resend"):
        provider = "none"

    smtp_pw = payload.get("smtp_password")
    if smtp_pw is None or not str(smtp_pw).strip():
        smtp_pw = existing["smtp_password"]
    else:
        smtp_pw = str(smtp_pw)

    resend_key = payload.get("resend_api_key")
    if resend_key is None or not str(resend_key).strip():
        resend_key = existing["resend_api_key"]
    else:
        resend_key = str(resend_key).strip()

    smtp_user = str(payload.get("smtp_user") if payload.get("smtp_user") is not None else existing["smtp_user"]).strip()
    smtp_from = str(payload.get("smtp_from") if payload.get("smtp_from") is not None else existing["smtp_from"]).strip()
    if not smtp_from and smtp_user:
        smtp_from = smtp_user

    data = {
        "provider": provider,
        "smtp_host": str(payload.get("smtp_host") if payload.get("smtp_host") is not None else existing["smtp_host"]).strip(),
        "smtp_port": int(payload.get("smtp_port") or existing["smtp_port"] or 587),
        "smtp_user": smtp_user,
        "smtp_password": smtp_pw,
        "smtp_from": smtp_from,
        "smtp_use_tls": bool(payload["smtp_use_tls"]) if "smtp_use_tls" in payload else existing["smtp_use_tls"],
        "resend_api_key": resend_key,
        "resend_from": str(
            payload.get("resend_from") if payload.get("resend_from") is not None else existing["resend_from"]
        ).strip()
        or "LearningLibrary <onboarding@resend.dev>",
    }

    path = get_mail_settings_path()
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return load_mail_settings()


def is_mail_delivery_enabled(cfg: dict[str, Any] | None = None) -> bool:
    c = cfg or load_mail_settings()
    if c["provider"] == "smtp":
        return bool(c["smtp_host"])
    if c["provider"] == "resend":
        return bool(c["resend_api_key"])
    return False


def send_smtp_email_sync(
    recipient: str,
    subject: str,
    body: str,
    cfg: dict[str, Any] | None = None,
) -> None:
    c = cfg or load_mail_settings()
    if not c["smtp_host"]:
        raise RuntimeError("SMTP_HOST is not configured")
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = c["smtp_from"] or c["smtp_user"] or "noreply@localhost"
    msg["To"] = recipient
    msg.set_content(body)
    with smtplib.SMTP(c["smtp_host"], int(c["smtp_port"] or 587), timeout=15) as server:
        if c["smtp_use_tls"]:
            server.starttls()
        if c["smtp_user"] and c["smtp_password"]:
            server.login(c["smtp_user"], c["smtp_password"])
        server.send_message(msg)


async def send_resend_email_async(
    recipient: str,
    subject: str,
    body: str,
    cfg: dict[str, Any] | None = None,
) -> None:
    c = cfg or load_mail_settings()
    api_key = c["resend_api_key"]
    if not api_key:
        raise RuntimeError("RESEND_API_KEY is not configured")
    sender = c["resend_from"] or "LearningLibrary <onboarding@resend.dev>"
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://api.resend.com/emails",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "from": sender,
                "to": [recipient],
                "subject": subject,
                "text": body,
            },
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Resend API error ({resp.status_code}): {resp.text[:300]}")


def write_local_reset_code_file(email: str, code: str) -> Path:
    path = get_local_reset_code_path()
    now_str = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S %Z")
    content = (
        "============================================================\n"
        "LearningLibrary 本機密碼重設驗證碼 / Local Password Reset Code\n"
        "============================================================\n"
        f"帳號 / Account : {email}\n"
        f"驗證碼 / Code  : {code}\n"
        f"產生時間 / Time: {now_str}\n"
        "有效期限 / TTL : 10 分鐘 (10 minutes)\n"
        "------------------------------------------------------------\n"
        "請將上方 6 位數驗證碼貼回「重設登入密碼」畫面完成重設。\n"
        "重設成功後此檔案會自動刪除。\n"
    )
    path.write_text(content, encoding="utf-8")
    return path


def clear_local_reset_code_file() -> None:
    path = get_local_reset_code_path()
    try:
        if path.exists():
            path.unlink()
    except OSError:
        pass
