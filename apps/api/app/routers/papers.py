import json
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database as db_mod
from app.core.database import get_db
from app.core.model_router import ModelConfigError, get_effective_model_prefs
from app.core.security import get_current_user
from app.core.storage import storage_backend
from app.models.event import InteractionEvent
from app.models.paper import Paper, PaperArtifact, PaperBlock
from app.models.user import User, UserProfile
from app.schemas.nebula import DeepAnchorScanResponse
from app.schemas.paper import (
    AskAnalogyRequest,
    ImportByUrlRequest,
    PaperArtifactOut,
    PaperBlockOut,
    PaperDetailResponse,
    PaperListItem,
    SaveNoteRequest,
    UpdateLifecycleRequest,
)
from app.services.doc_parser import DocumentParseError
from app.services.isomorphism.embedding_service import embed_user_paper
from app.services.link_extractor import LinkExtractionError
from app.services.nebula.anchor_service import (
    deep_scan_paper_anchors,
    get_paper_graph_anchors,
)
from app.services.paper_service import (
    SUPPORTED_UPLOAD_EXTS,
    build_markdown_vault_zip,
    find_existing_or_create_placeholder,
    import_from_url_or_arxiv,
    import_uploaded_file,
    process_existing_paper_from_url,
)
from app.services.reading.reading_service import (
    generate_memory_anchors,
    get_or_generate_macro,
    stream_analogy_chat,
    stream_micro_section,
    translate_paper_page,
)

router = APIRouter(prefix="/api/v1", tags=["papers"])


async def _get_user_paper(db: AsyncSession, paper_id: str, user_id: str) -> Paper:
    paper = (
        await db.execute(
            select(Paper).where(Paper.id == paper_id, Paper.user_id == user_id)
        )
    ).scalar_one_or_none()
    if not paper:
        raise HTTPException(status_code=404, detail="找不到此論文或無權限存取")
    return paper


async def _get_user_profile(db: AsyncSession, user_id: str) -> UserProfile | None:
    return (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()


async def _run_background_paper_index(paper_id: str, user_id: str) -> None:
    async with db_mod.AsyncSessionLocal() as session:
        paper = (
            await session.execute(
                select(Paper).where(Paper.id == paper_id, Paper.user_id == user_id)
            )
        ).scalar_one_or_none()
        if not paper or paper.parse_status != "ready":
            return
        profile = await _get_user_profile(session, user_id)
        await embed_user_paper(session, paper, profile, spaces=("domain", "structure"), force=False)


@router.post("/papers/import", response_model=PaperListItem)
async def import_paper_file(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    fname = file.filename or "document"
    if not fname.lower().endswith(SUPPORTED_UPLOAD_EXTS):
        raise HTTPException(
            status_code=400,
            detail="目前支援上傳 PDF (.pdf)、Markdown (.md)、純文字 (.txt)、Word (.docx) 與電子書 (.epub)",
        )
    file_bytes = await file.read()
    if len(file_bytes) > 60 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="檔案大小上限為 60MB")
    try:
        paper = await import_uploaded_file(
            db,
            user_id=current_user.id,
            file_bytes=file_bytes,
            filename=fname,
        )
    except DocumentParseError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"解析檔案失敗: {e}")

    if paper.parse_status == "ready":
        background_tasks.add_task(_run_background_paper_index, paper.id, current_user.id)

    return PaperListItem(
        id=paper.id,
        source_type=paper.source_type,
        external_id=paper.external_id,
        source_url=paper.source_url,
        has_pdf=bool(paper.pdf_storage_key),
        title=paper.title,
        authors=paper.authors or [],
        abstract=paper.abstract or "",
        published_year=paper.published_year,
        venue=paper.venue or "",
        primary_discipline=paper.primary_discipline,
        lifecycle_stage=paper.lifecycle_stage,  # type: ignore[arg-type]
        parse_status=paper.parse_status,
        parse_error=paper.parse_error,
        macro_hook=None,
        created_at=paper.created_at,
        updated_at=paper.updated_at,
    )


async def _run_background_url_import(
    paper_id: str,
    url_or_id: str,
    primary_discipline: str,
    model_prefs: dict,
) -> None:
    async with db_mod.AsyncSessionLocal() as session:
        paper = (
            await session.execute(select(Paper).where(Paper.id == paper_id))
        ).scalar_one_or_none()
        if not paper:
            return
        try:
            await process_existing_paper_from_url(
                session,
                paper,
                url_or_id=url_or_id,
                primary_discipline=primary_discipline,
                model_prefs=model_prefs,
            )
            if paper.parse_status == "ready":
                profile = await _get_user_profile(session, paper.user_id)
                await embed_user_paper(
                    session, paper, profile, spaces=("domain", "structure"), force=False
                )
        except Exception as e:
            paper.parse_status = "failed"
            paper.parse_error = str(e)
            await session.commit()


@router.post("/papers/import-url", response_model=PaperListItem)
async def import_paper_url(
    payload: ImportByUrlRequest,
    background_tasks: BackgroundTasks,
    background: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_user_profile(db, current_user.id)
    prefs = get_effective_model_prefs(profile)

    if background:
        try:
            paper, already_ready = await find_existing_or_create_placeholder(
                db,
                user_id=current_user.id,
                url_or_id=payload.url_or_id,
                primary_discipline=payload.primary_discipline,
            )
        except LinkExtractionError as e:
            raise HTTPException(status_code=422, detail=str(e))
        if not already_ready:
            background_tasks.add_task(
                _run_background_url_import,
                paper.id,
                payload.url_or_id,
                payload.primary_discipline,
                prefs,
            )
    else:
        try:
            paper = await import_from_url_or_arxiv(
                db,
                user_id=current_user.id,
                url_or_id=payload.url_or_id,
                primary_discipline=payload.primary_discipline,
                model_prefs=prefs,
            )
        except LinkExtractionError as e:
            raise HTTPException(status_code=422, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"無法讀取此連結內容: {e}")
        if paper.parse_status == "ready":
            background_tasks.add_task(_run_background_paper_index, paper.id, current_user.id)

    return PaperListItem(
        id=paper.id,
        source_type=paper.source_type,
        external_id=paper.external_id,
        source_url=paper.source_url,
        has_pdf=bool(paper.pdf_storage_key),
        title=paper.title,
        authors=paper.authors or [],
        abstract=paper.abstract or "",
        published_year=paper.published_year,
        venue=paper.venue or "",
        primary_discipline=paper.primary_discipline,
        lifecycle_stage=paper.lifecycle_stage,  # type: ignore[arg-type]
        parse_status=paper.parse_status,
        parse_error=paper.parse_error,
        macro_hook=None,
        created_at=paper.created_at,
        updated_at=paper.updated_at,
    )


@router.get("/papers", response_model=list[PaperListItem])
async def list_papers(
    lifecycle_stage: str | None = Query(default=None),
    q: str | None = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Paper).where(Paper.user_id == current_user.id)
    if lifecycle_stage and lifecycle_stage != "all":
        stmt = stmt.where(Paper.lifecycle_stage == lifecycle_stage)
    if q and q.strip():
        like_pat = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Paper.title.ilike(like_pat),
                Paper.abstract.ilike(like_pat),
                Paper.primary_discipline.ilike(like_pat),
            )
        )
    stmt = stmt.order_by(Paper.updated_at.desc())
    papers = list((await db.execute(stmt)).scalars().all())

    # Batch load macro hooks
    paper_ids = [p.id for p in papers]
    hooks: dict[str, str] = {}
    if paper_ids:
        art_res = await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.paper_id.in_(paper_ids),
                PaperArtifact.user_id == current_user.id,
                PaperArtifact.layer_type == "macro_overview",
            )
        )
        for art in art_res.scalars().all():
            if art.content_json and art.content_json.get("one_line_hook"):
                hooks[art.paper_id] = art.content_json["one_line_hook"]

    return [
        PaperListItem(
            id=p.id,
            source_type=p.source_type,
            external_id=p.external_id,
            source_url=p.source_url,
            has_pdf=bool(p.pdf_storage_key),
            title=p.title,
            authors=p.authors or [],
            abstract=p.abstract or "",
            published_year=p.published_year,
            venue=p.venue or "",
            primary_discipline=p.primary_discipline,
            lifecycle_stage=p.lifecycle_stage,  # type: ignore[arg-type]
            parse_status=p.parse_status,
            parse_error=p.parse_error,
            macro_hook=hooks.get(p.id),
            created_at=p.created_at,
            updated_at=p.updated_at,
        )
        for p in papers
    ]


@router.get("/papers/{paper_id}", response_model=PaperDetailResponse)
async def get_paper_detail(
    paper_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    blocks = list(
        (
            await db.execute(
                select(PaperBlock)
                .where(PaperBlock.paper_id == paper.id)
                .order_by(PaperBlock.block_index)
            )
        )
        .scalars()
        .all()
    )
    artifacts = list(
        (
            await db.execute(
                select(PaperArtifact)
                .where(PaperArtifact.paper_id == paper.id, PaperArtifact.user_id == current_user.id)
                .order_by(PaperArtifact.created_at)
            )
        )
        .scalars()
        .all()
    )
    macro_hook = None
    for art in artifacts:
        if art.layer_type == "macro_overview" and art.content_json:
            macro_hook = art.content_json.get("one_line_hook")
            break

    graph_anchors = await get_paper_graph_anchors(db, current_user.id, paper.id)

    return PaperDetailResponse(
        id=paper.id,
        source_type=paper.source_type,
        external_id=paper.external_id,
        source_url=paper.source_url,
        has_pdf=bool(paper.pdf_storage_key),
        reader_snapshot_html=paper.reader_snapshot_html,
        title=paper.title,
        authors=paper.authors or [],
        abstract=paper.abstract or "",
        published_year=paper.published_year,
        venue=paper.venue or "",
        primary_discipline=paper.primary_discipline,
        lifecycle_stage=paper.lifecycle_stage,  # type: ignore[arg-type]
        parse_status=paper.parse_status,
        parse_error=paper.parse_error,
        macro_hook=macro_hook,
        created_at=paper.created_at,
        updated_at=paper.updated_at,
        blocks=[
            PaperBlockOut(
                id=b.id,
                block_index=b.block_index,
                block_type=b.block_type,
                section_path=b.section_path,
                page_number=b.page_number,
                bbox=b.bbox,
                content_md=b.content_md,
                latex_raw=b.latex_raw,
            )
            for b in blocks
        ],
        artifacts=[
            PaperArtifactOut(
                id=a.id,
                layer_type=a.layer_type,
                target_block_id=a.target_block_id,
                section_key=a.section_key,
                content_json=a.content_json,
                content_md=a.content_md,
                model_used=a.model_used,
                created_at=a.created_at,
            )
            for a in artifacts
        ],
        graph_anchors=graph_anchors,
    )


@router.get("/papers/{paper_id}/pdf")
async def download_paper_pdf(
    paper_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    if not paper.pdf_storage_key:
        raise HTTPException(status_code=404, detail="找不到原始 PDF 檔案")
    try:
        pdf_bytes = storage_backend.read_bytes(paper.pdf_storage_key)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="PDF 檔案遺失")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{paper.id}.pdf"'},
    )


@router.delete("/papers/{paper_id}", status_code=204)
async def delete_paper(
    paper_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    await db.delete(paper)
    await db.commit()
    return Response(status_code=204)


@router.patch("/papers/{paper_id}/lifecycle")
async def update_lifecycle(
    paper_id: str,
    payload: UpdateLifecycleRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    old_stage = paper.lifecycle_stage
    paper.lifecycle_stage = payload.lifecycle_stage
    db.add(
        InteractionEvent(
            user_id=current_user.id,
            paper_id=paper.id,
            event_type="change_lifecycle",
            payload={"from": old_stage, "to": payload.lifecycle_stage},
        )
    )
    await db.commit()
    return {"id": paper.id, "lifecycle_stage": paper.lifecycle_stage}


@router.post("/papers/{paper_id}/macro", response_model=PaperArtifactOut)
async def generate_macro(
    paper_id: str,
    force: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    profile = await _get_user_profile(db, current_user.id)
    try:
        art = await get_or_generate_macro(db, paper, profile, force_refresh=force)
    except ModelConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"解析生成失敗: {e}")

    return PaperArtifactOut(
        id=art.id,
        layer_type=art.layer_type,
        target_block_id=art.target_block_id,
        section_key=art.section_key,
        content_json=art.content_json,
        content_md=art.content_md,
        model_used=art.model_used,
        created_at=art.created_at,
    )


@router.post("/papers/{paper_id}/anchors", response_model=PaperArtifactOut)
async def generate_anchors(
    paper_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    profile = await _get_user_profile(db, current_user.id)
    try:
        art = await generate_memory_anchors(db, paper, profile)
    except ModelConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"記憶錨點比對失敗: {e}")

    return PaperArtifactOut(
        id=art.id or "seed",
        layer_type=art.layer_type,
        target_block_id=art.target_block_id,
        section_key=art.section_key,
        content_json=art.content_json,
        content_md=art.content_md,
        model_used=art.model_used,
        created_at=art.created_at or paper.created_at,
    )


@router.post("/papers/{paper_id}/anchors/deep-scan", response_model=DeepAnchorScanResponse)
async def deep_scan_anchors(
    paper_id: str,
    force: bool = Query(default=True),
    auto: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    profile = await _get_user_profile(db, current_user.id)
    try:
        res = await deep_scan_paper_anchors(
            db,
            paper,
            profile,
            force=force and not auto,
            raise_on_missing_key=not auto,
        )
    except ModelConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"段落級歷史關聯掃描失敗: {e}")
    return DeepAnchorScanResponse(**res)


@router.post("/papers/{paper_id}/micro")
async def stream_micro(
    paper_id: str,
    section_key: str | None = Query(default=None),
    page_number: int | None = Query(default=None, ge=1),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not section_key and page_number is None:
        raise HTTPException(status_code=400, detail="必須提供 section_key 或 page_number")
    paper = await _get_user_paper(db, paper_id, current_user.id)
    profile = await _get_user_profile(db, current_user.id)

    async def event_gen():
        try:
            async for delta in stream_micro_section(
                db, paper, profile, section_key=section_key, page_number=page_number
            ):
                yield f"data: {json.dumps({'delta': delta}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'done': True})}\n\n"
        except ModelConfigError as e:
            yield f"data: {json.dumps({'error': str(e)}, ensure_ascii=False)}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': f'微觀分析失敗: {e}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.post("/papers/{paper_id}/ask")
async def ask_analogy(
    paper_id: str,
    payload: AskAnalogyRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    profile = await _get_user_profile(db, current_user.id)

    db.add(
        InteractionEvent(
            user_id=current_user.id,
            paper_id=paper.id,
            event_type="ask_analogy",
            payload={"block_id": payload.block_id, "question": payload.question[:200]},
        )
    )
    await db.commit()

    async def event_gen():
        try:
            async for delta in stream_analogy_chat(
                db,
                paper,
                profile,
                selected_text=payload.selected_text,
                question=payload.question,
                history=payload.history,
            ):
                yield f"data: {json.dumps({'delta': delta}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'done': True})}\n\n"
        except ModelConfigError as e:
            yield f"data: {json.dumps({'error': str(e)}, ensure_ascii=False)}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': f'降維追問失敗: {e}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.post("/papers/{paper_id}/translate", response_model=PaperArtifactOut)
async def translate_page(
    paper_id: str,
    page_number: int | None = Query(default=None, ge=1),
    section_key: str | None = Query(default=None),
    target_language: str = Query("繁體中文", min_length=1, max_length=60),
    force: bool = Query(False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    profile = await _get_user_profile(db, current_user.id)
    try:
        art = await translate_paper_page(
            db,
            paper,
            profile,
            page_number=page_number,
            section_key=section_key,
            target_language=target_language,
            force=force,
        )
    except ModelConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"翻譯失敗: {e}")

    return PaperArtifactOut(
        id=art.id or "empty",
        layer_type=art.layer_type,
        target_block_id=art.target_block_id,
        section_key=art.section_key,
        content_json=art.content_json,
        content_md=art.content_md,
        model_used=art.model_used,
        created_at=art.created_at or paper.created_at,
    )


@router.post("/papers/{paper_id}/notes", response_model=PaperArtifactOut)
async def save_note(
    paper_id: str,
    payload: SaveNoteRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    paper = await _get_user_paper(db, paper_id, current_user.id)
    art = PaperArtifact(
        paper_id=paper.id,
        user_id=current_user.id,
        layer_type=payload.layer_type,
        target_block_id=payload.target_block_id,
        content_json=payload.content_json,
        content_md=payload.content_md,
        model_used="user",
    )
    db.add(art)
    db.add(
        InteractionEvent(
            user_id=current_user.id,
            paper_id=paper.id,
            event_type="highlight_text" if payload.layer_type == "user_highlight" else "save_note",
            payload={"block_id": payload.target_block_id},
        )
    )
    await db.commit()
    await db.refresh(art)
    return PaperArtifactOut(
        id=art.id,
        layer_type=art.layer_type,
        target_block_id=art.target_block_id,
        section_key=art.section_key,
        content_json=art.content_json,
        content_md=art.content_md,
        model_used=art.model_used,
        created_at=art.created_at,
    )


@router.delete("/papers/{paper_id}/notes/{note_id}", status_code=204)
async def delete_note(
    paper_id: str,
    note_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    art = (
        await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.id == note_id,
                PaperArtifact.paper_id == paper_id,
                PaperArtifact.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if not art:
        raise HTTPException(status_code=404, detail="找不到此筆記或畫線")
    await db.delete(art)
    await db.commit()
    return Response(status_code=204)


@router.get("/export/markdown")
async def export_markdown_vault(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    zip_bytes = await build_markdown_vault_zip(db, current_user.id)
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="academic-nebula-vault.zip"'},
    )
