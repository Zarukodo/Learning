from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.i18n import normalize_lang
from app.core.model_router import DEFAULT_TASK_CONFIGS
from app.core.security import get_current_user
from app.models.paper import Paper
from app.models.user import User, UserProfile
from app.schemas.onboarding import OnboardingPayload, OnboardingResponse

router = APIRouter(prefix="/api/v1/profile", tags=["profile"])


class LanguageUpdateRequest(BaseModel):
    language: str = Field(..., min_length=1, max_length=32)


class LanguageUpdateResponse(BaseModel):
    language: str
    reading_preferences: dict


class ShelfCategoryItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=80)
    color_hex: str = Field(default="#6b252b", max_length=16)
    keywords: list[str] = Field(default_factory=list)
    stages: list[str] = Field(default_factory=list)
    source_types: list[str] = Field(default_factory=list)
    is_default: bool = False


class ShelfTaxonomyPayload(BaseModel):
    categories: list[ShelfCategoryItem] = Field(default_factory=list, max_length=180)
    manual_overrides: dict[str, str] = Field(default_factory=dict)


class DeskBooksResponse(BaseModel):
    paper_ids: list[str] = Field(default_factory=list)


@router.get("/onboarding", response_model=OnboardingResponse)
async def get_onboarding(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    if not profile:
        return OnboardingResponse(
            onboarding_completed=False,
            interest_domains=[],
            familiar_domains=[],
            familiar_background_note="",
            reading_preferences={},
        )
    return OnboardingResponse(
        onboarding_completed=profile.onboarding_completed,
        interest_domains=profile.interest_domains or [],
        familiar_domains=profile.familiar_domains or [],
        familiar_background_note=profile.familiar_background_note or "",
        reading_preferences=profile.reading_preferences or {},
    )


@router.put("/onboarding", response_model=OnboardingResponse)
async def save_onboarding(
    payload: OnboardingPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(
            user_id=current_user.id,
            model_preferences={"task_configs": DEFAULT_TASK_CONFIGS, "api_keys": {}, "endpoints": {}},
        )
        db.add(profile)

    profile.interest_domains = [x.strip() for x in payload.interest_domains if x.strip()]
    profile.familiar_domains = [x.strip() for x in payload.familiar_domains if x.strip()]
    profile.familiar_background_note = payload.familiar_background_note.strip()
    merged_prefs = dict(profile.reading_preferences or {})
    merged_prefs.update(payload.reading_preferences or {})
    profile.reading_preferences = merged_prefs
    profile.onboarding_completed = True

    await db.commit()
    await db.refresh(profile)
    return OnboardingResponse(
        onboarding_completed=profile.onboarding_completed,
        interest_domains=profile.interest_domains,
        familiar_domains=profile.familiar_domains,
        familiar_background_note=profile.familiar_background_note,
        reading_preferences=profile.reading_preferences,
    )


@router.put("/language", response_model=LanguageUpdateResponse)
async def update_ui_language(
    payload: LanguageUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    clean_lang = normalize_lang(payload.language)
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(
            user_id=current_user.id,
            model_preferences={"task_configs": DEFAULT_TASK_CONFIGS, "api_keys": {}, "endpoints": {}},
        )
        db.add(profile)

    prefs = dict(profile.reading_preferences or {})
    prefs["language"] = clean_lang
    profile.reading_preferences = prefs
    await db.commit()
    await db.refresh(profile)
    return LanguageUpdateResponse(language=clean_lang, reading_preferences=profile.reading_preferences or {})


@router.get("/shelf-categories", response_model=ShelfTaxonomyPayload)
async def get_shelf_categories(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    raw = (profile.reading_preferences or {}).get("shelf_taxonomy") if profile else None
    if not isinstance(raw, dict):
        return ShelfTaxonomyPayload(categories=[], manual_overrides={})
    return ShelfTaxonomyPayload.model_validate(raw)


@router.put("/shelf-categories", response_model=ShelfTaxonomyPayload)
async def update_shelf_categories(
    payload: ShelfTaxonomyPayload,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(
            user_id=current_user.id,
            model_preferences={"task_configs": DEFAULT_TASK_CONFIGS, "api_keys": {}, "endpoints": {}},
        )
        db.add(profile)

    prefs = dict(profile.reading_preferences or {})
    prefs["shelf_taxonomy"] = payload.model_dump()
    profile.reading_preferences = prefs
    await db.commit()
    await db.refresh(profile)
    return ShelfTaxonomyPayload.model_validate(prefs["shelf_taxonomy"])


async def _load_valid_desk_ids(
    db: AsyncSession, user_id: str, profile: UserProfile | None
) -> list[str]:
    if not profile:
        return []
    raw_ids = (profile.reading_preferences or {}).get("desk_paper_ids")
    if not isinstance(raw_ids, list) or not raw_ids:
        return []
    deduped: list[str] = []
    seen: set[str] = set()
    for pid in raw_ids:
        spid = str(pid or "").strip()
        if spid and spid not in seen:
            seen.add(spid)
            deduped.append(spid)
    if not deduped:
        return []
    existing_rows = (
        await db.execute(
            select(Paper.id).where(Paper.user_id == user_id, Paper.id.in_(deduped))
        )
    ).scalars().all()
    valid_set = set(existing_rows)
    return [pid for pid in deduped if pid in valid_set]


@router.get("/desk-books", response_model=DeskBooksResponse)
async def get_desk_books(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    return DeskBooksResponse(
        paper_ids=await _load_valid_desk_ids(db, current_user.id, profile)
    )


@router.post("/desk-books/{paper_id}", response_model=DeskBooksResponse)
async def add_desk_book(
    paper_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = (
        await db.execute(
            select(Paper).where(Paper.id == paper_id, Paper.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    if not paper:
        raise HTTPException(status_code=404, detail="找不到此論文或無權限存取")

    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    if not profile:
        profile = UserProfile(
            user_id=current_user.id,
            model_preferences={"task_configs": DEFAULT_TASK_CONFIGS, "api_keys": {}, "endpoints": {}},
        )
        db.add(profile)
        await db.flush()

    valid_existing = await _load_valid_desk_ids(db, current_user.id, profile)
    next_ids = [paper.id, *[pid for pid in valid_existing if pid != paper.id]][:50]

    prefs = dict(profile.reading_preferences or {})
    prefs["desk_paper_ids"] = next_ids
    profile.reading_preferences = prefs
    await db.commit()
    await db.refresh(profile)
    return DeskBooksResponse(paper_ids=next_ids)


@router.delete("/desk-books/{paper_id}", response_model=DeskBooksResponse)
async def remove_desk_book(
    paper_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == current_user.id))
    ).scalar_one_or_none()
    if not profile:
        return DeskBooksResponse(paper_ids=[])

    valid_existing = await _load_valid_desk_ids(db, current_user.id, profile)
    next_ids = [pid for pid in valid_existing if pid != paper_id]

    prefs = dict(profile.reading_preferences or {})
    prefs["desk_paper_ids"] = next_ids
    profile.reading_preferences = prefs
    await db.commit()
    await db.refresh(profile)
    return DeskBooksResponse(paper_ids=next_ids)
