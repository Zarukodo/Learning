import asyncio
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database as db_mod
from app.core.database import get_db
from app.core.mail import (
    is_mail_delivery_enabled,
    load_mail_settings,
    save_mail_settings,
    send_resend_email_async,
    send_smtp_email_sync,
)
from app.core.model_router import (
    ModelAdvisoryService,
    ModelConfigError,
    build_provider_list_out,
    get_effective_model_prefs,
    model_router,
    resolve_provider_profile,
)
from app.core.security import get_current_user
from app.models.user import User, UserProfile
from app.schemas.settings import (
    ListModelsRequest,
    ListModelsResponse,
    ModelSettingsResponse,
    ReindexEmbeddingsRequest,
    ReindexEmbeddingsResponse,
    TaskModelConfig,
    TestConnectionRequest,
    UpdateModelSettingsRequest,
)
from app.services.isomorphism.embedding_service import reindex_user_papers

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])


async def _get_or_create_profile(db: AsyncSession, user_id: str) -> UserProfile:
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(user_id=user_id)
        db.add(profile)
        await db.commit()
        await db.refresh(profile)
    return profile


@router.get("/models", response_model=ModelSettingsResponse)
async def get_model_settings(
    lang: str = Query(default="zh-TW"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    prefs = get_effective_model_prefs(profile)
    advisories, usage_summary = await ModelAdvisoryService.build_advisories(
        db, current_user.id, prefs, lang=lang
    )
    providers_out = build_provider_list_out(prefs)
    api_keys_configured = {p.id: p.has_api_key for p in providers_out}
    return ModelSettingsResponse(
        task_configs={k: TaskModelConfig(**v) for k, v in prefs["task_configs"].items()},
        providers=providers_out,
        api_keys_configured=api_keys_configured,
        endpoints=prefs["endpoints"],
        advisories=advisories,
        usage_summary=usage_summary,
    )


@router.put("/models", response_model=ModelSettingsResponse)
async def update_model_settings(
    payload: UpdateModelSettingsRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    raw = dict(profile.model_preferences) if profile.model_preferences else {}
    task_configs = dict(raw.get("task_configs", {}))
    providers = dict(raw.get("providers", {}))
    api_keys = dict(raw.get("api_keys", {}))
    endpoints = dict(raw.get("endpoints", {}))

    if payload.task_configs:
        for k, v in payload.task_configs.items():
            task_configs[k] = v.model_dump()

    if payload.providers:
        for p in payload.providers:
            existing = dict(providers.get(p.id, {}))
            entry = {
                "id": p.id.strip(),
                "name": p.name.strip(),
                "protocol": p.protocol,
                "deployment": p.deployment,
                "base_url": p.base_url.strip(),
                "default_model": p.default_model.strip(),
                "extra_headers": p.extra_headers,
                "is_custom": p.is_custom,
                "api_key": existing.get("api_key", ""),
            }
            if p.api_key is not None and p.api_key.strip():
                entry["api_key"] = p.api_key.strip()
            providers[p.id] = entry

    if payload.delete_provider_ids:
        for del_id in payload.delete_provider_ids:
            providers.pop(del_id, None)

    # Legacy shorthand support
    if payload.gemini_api_key is not None and payload.gemini_api_key.strip():
        api_keys["gemini"] = payload.gemini_api_key.strip()
        providers.setdefault("gemini", {})["api_key"] = payload.gemini_api_key.strip()
    if payload.openai_api_key is not None and payload.openai_api_key.strip():
        api_keys["openai"] = payload.openai_api_key.strip()
        providers.setdefault("openai", {})["api_key"] = payload.openai_api_key.strip()
    if payload.anthropic_api_key is not None and payload.anthropic_api_key.strip():
        api_keys["anthropic"] = payload.anthropic_api_key.strip()
        providers.setdefault("anthropic", {})["api_key"] = payload.anthropic_api_key.strip()
    if payload.openai_base_url is not None:
        endpoints["openai_base_url"] = payload.openai_base_url.strip()
        providers.setdefault("openai", {})["base_url"] = payload.openai_base_url.strip()
    if payload.ollama_base_url is not None:
        endpoints["ollama_base_url"] = payload.ollama_base_url.strip()
        providers.setdefault("ollama", {})["base_url"] = payload.ollama_base_url.strip()

    profile.model_preferences = {
        "task_configs": task_configs,
        "providers": providers,
        "api_keys": api_keys,
        "endpoints": endpoints,
    }
    await db.commit()
    await db.refresh(profile)

    return await get_model_settings(lang="zh-TW", current_user=current_user, db=db)


@router.post("/models/test")
async def test_model_connection(
    payload: TestConnectionRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    prefs = get_effective_model_prefs(profile)
    prof = resolve_provider_profile(payload.provider, prefs)

    protocol = payload.protocol or prof.get("protocol", "openai_compatible")
    key = payload.api_key or prof.get("api_key", "")
    base_url = payload.base_url if payload.base_url is not None else prof.get("base_url", "")
    extra_headers = payload.extra_headers if payload.extra_headers is not None else prof.get("extra_headers", {})

    try:
        return await model_router.test_connection(
            provider=payload.provider,
            protocol=protocol,
            model=payload.model,
            api_key=key,
            base_url=base_url,
            extra_headers=extra_headers,
        )
    except ModelConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"連線測試失敗: {e}")


@router.post("/models/list", response_model=ListModelsResponse)
async def list_provider_models(
    payload: ListModelsRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    prefs = get_effective_model_prefs(profile)
    prof = resolve_provider_profile(payload.provider, prefs)

    protocol = payload.protocol or prof.get("protocol", "openai_compatible")
    key = payload.api_key if (payload.api_key and payload.api_key.strip()) else prof.get("api_key", "")
    base_url = payload.base_url if payload.base_url is not None else prof.get("base_url", "")
    extra_headers = payload.extra_headers if payload.extra_headers is not None else prof.get("extra_headers", {})

    try:
        models = await model_router.list_models(
            provider=payload.provider,
            protocol=protocol,
            api_key=key,
            base_url=base_url,
            extra_headers=extra_headers,
        )
        return ListModelsResponse(ok=True, provider=payload.provider, models=models)
    except ModelConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"無法取得模型清單: {e}")


async def _run_background_reindex(user_id: str, space: str) -> None:
    async with db_mod.AsyncSessionLocal() as session:
        profile = (
            await session.execute(select(UserProfile).where(UserProfile.user_id == user_id))
        ).scalar_one_or_none()
        await reindex_user_papers(session, user_id, profile, space=space)


@router.post("/models/reindex", response_model=ReindexEmbeddingsResponse)
async def trigger_user_reindex(
    payload: ReindexEmbeddingsRequest,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    if payload.background:
        background_tasks.add_task(_run_background_reindex, current_user.id, payload.space)
        return ReindexEmbeddingsResponse(
            ok=True,
            space=payload.space,
            queued=True,
            reindexed_count=0,
            message=f"已排入背景重建個人書庫 {payload.space} 向量空間索引。",
        )
    count = await reindex_user_papers(db, current_user.id, profile, space=payload.space)
    return ReindexEmbeddingsResponse(
        ok=True,
        space=payload.space,
        queued=False,
        reindexed_count=count,
        message=f"已完成 {count} 篇個人文獻的 {payload.space} 向量空間重建。",
    )


class MailSettingsUpdateRequest(BaseModel):
    provider: Literal["none", "smtp", "resend"] = "none"
    smtp_host: str = ""
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_user: str = ""
    smtp_password: str | None = None
    smtp_from: str = ""
    smtp_use_tls: bool = True
    resend_api_key: str | None = None
    resend_from: str = "LearningLibrary <onboarding@resend.dev>"


class MailTestRequest(BaseModel):
    recipient: EmailStr | None = None


def _serialize_mail_settings(cfg: dict) -> dict:
    return {
        "provider": cfg["provider"],
        "is_configured": is_mail_delivery_enabled(cfg),
        "smtp_host": cfg["smtp_host"],
        "smtp_port": cfg["smtp_port"],
        "smtp_user": cfg["smtp_user"],
        "has_smtp_password": bool(cfg["smtp_password"]),
        "smtp_from": cfg["smtp_from"],
        "smtp_use_tls": cfg["smtp_use_tls"],
        "has_resend_api_key": bool(cfg["resend_api_key"]),
        "resend_from": cfg["resend_from"],
    }


@router.get("/mail")
async def get_mail_settings(_current_user: User = Depends(get_current_user)):
    return _serialize_mail_settings(load_mail_settings())


@router.put("/mail")
async def update_mail_settings(
    payload: MailSettingsUpdateRequest,
    _current_user: User = Depends(get_current_user),
):
    saved = save_mail_settings(payload.model_dump())
    return {
        "ok": True,
        "mail": _serialize_mail_settings(saved),
        "message": "寄信服務設定已儲存並立即生效。",
    }


@router.post("/mail/test")
async def test_mail_delivery(
    payload: MailTestRequest,
    current_user: User = Depends(get_current_user),
):
    cfg = load_mail_settings()
    if not is_mail_delivery_enabled(cfg):
        raise HTTPException(
            status_code=400,
            detail="尚未設定有效的寄信模式（SMTP 主機或 Resend API Key）",
        )
    target = str(payload.recipient or current_user.email)
    subject = "【LearningLibrary】寄信服務測試成功"
    body = (
        f"您好 {current_user.display_name}，\n\n"
        "這是一封來自 LearningLibrary 的測試信件。\n"
        f"目前寄信協定：{cfg['provider'].upper()}\n"
        "您的「忘記密碼」與「Email 驗證碼登入」功能已可正常寄信。"
    )
    try:
        if cfg["provider"] == "resend":
            await send_resend_email_async(target, subject, body, cfg)
        else:
            await asyncio.to_thread(send_smtp_email_sync, target, subject, body, cfg)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"測試信寄送失敗：{exc}")
    return {"ok": True, "recipient": target, "message": f"測試信已成功寄出至 {target}"}
