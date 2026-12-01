from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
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
    TaskModelConfig,
    TestConnectionRequest,
    UpdateModelSettingsRequest,
)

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
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_or_create_profile(db, current_user.id)
    prefs = get_effective_model_prefs(profile)
    advisories, usage_summary = await ModelAdvisoryService.build_advisories(
        db, current_user.id, prefs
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

    return await get_model_settings(current_user=current_user, db=db)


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
