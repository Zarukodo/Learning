from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.model_router import (
    ModelAdvisoryService,
    ModelConfigError,
    get_effective_model_prefs,
    model_router,
)
from app.core.security import get_current_user
from app.models.user import User, UserProfile
from app.schemas.settings import (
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
    user_keys = prefs.get("api_keys", {})
    return ModelSettingsResponse(
        task_configs={k: TaskModelConfig(**v) for k, v in prefs["task_configs"].items()},
        api_keys_configured={
            "gemini": bool(user_keys.get("gemini") or settings.GEMINI_API_KEY),
            "openai": bool(user_keys.get("openai") or settings.OPENAI_API_KEY),
            "anthropic": bool(user_keys.get("anthropic") or settings.ANTHROPIC_API_KEY),
        },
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
    api_keys = dict(raw.get("api_keys", {}))
    endpoints = dict(raw.get("endpoints", {}))

    if payload.task_configs:
        for k, v in payload.task_configs.items():
            task_configs[k] = v.model_dump()

    if payload.gemini_api_key is not None and payload.gemini_api_key.strip():
        api_keys["gemini"] = payload.gemini_api_key.strip()
    if payload.openai_api_key is not None and payload.openai_api_key.strip():
        api_keys["openai"] = payload.openai_api_key.strip()
    if payload.anthropic_api_key is not None and payload.anthropic_api_key.strip():
        api_keys["anthropic"] = payload.anthropic_api_key.strip()

    if payload.openai_base_url is not None:
        endpoints["openai_base_url"] = payload.openai_base_url.strip()
    if payload.ollama_base_url is not None:
        endpoints["ollama_base_url"] = payload.ollama_base_url.strip()

    profile.model_preferences = {
        "task_configs": task_configs,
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
    user_keys = prefs.get("api_keys", {})
    key = payload.api_key or user_keys.get(payload.provider)
    base_url = payload.base_url
    if not base_url:
        if payload.provider == "openai":
            base_url = prefs["endpoints"]["openai_base_url"]
        elif payload.provider == "ollama":
            base_url = prefs["endpoints"]["ollama_base_url"]

    try:
        return await model_router.test_connection(
            provider=payload.provider,
            model=payload.model,
            api_key=key,
            base_url=base_url,
        )
    except ModelConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"連線測試失敗: {e}")
