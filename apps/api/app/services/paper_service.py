import hashlib
import io
import re
import xml.etree.ElementTree as ET
import zipfile
from urllib.parse import urlparse

import httpx
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.storage import storage_backend
from app.models.nebula import GraphEdge, InsightCard
from app.models.paper import Paper, PaperArtifact, PaperBlock
from app.services.doc_parser import (
    DocumentParseError,
    ParsedUploadedDocument,
    parse_docx_bytes,
    parse_epub_bytes,
    parse_text_or_markdown_bytes,
)
from app.services.link_extractor import (
    ExtractedWebContent,
    LinkExtractionError,
    extract_bilibili_bvid,
    extract_bilibili_content,
    extract_html_content,
    extract_plaintext_content,
    extract_youtube_content,
    extract_youtube_video_id,
)
from app.services.pdf_parser.parser import parse_pdf_bytes


_ARXIV_ID_RE = re.compile(r"(?:arxiv\.org/(?:abs|pdf)/|^)(\d{4}\.\d{4,5}(?:v\d+)?)", re.IGNORECASE)


def extract_arxiv_id(url_or_id: str) -> str | None:
    s = url_or_id.strip()
    m = _ARXIV_ID_RE.search(s)
    return m.group(1) if m else None


async def fetch_arxiv_metadata(arxiv_id: str) -> dict:
    clean_id = re.sub(r"v\d+$", "", arxiv_id)
    api_url = f"https://export.arxiv.org/api/query?id_list={clean_id}"
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        r = await client.get(api_url)
        r.raise_for_status()
    root = ET.fromstring(r.text)
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    entry = root.find("atom:entry", ns)
    if entry is None:
        return {}
    title = (entry.findtext("atom:title", default="", namespaces=ns) or "").strip()
    title = re.sub(r"\s+", " ", title)
    summary = (entry.findtext("atom:summary", default="", namespaces=ns) or "").strip()
    summary = re.sub(r"\s+", " ", summary)
    authors = [
        (a.findtext("atom:name", default="", namespaces=ns) or "").strip()
        for a in entry.findall("atom:author", ns)
    ]
    published = entry.findtext("atom:published", default="", namespaces=ns) or ""
    year = int(published[:4]) if len(published) >= 4 and published[:4].isdigit() else None
    cat_el = entry.find("atom:category", ns)
    discipline = cat_el.attrib.get("term", "cs") if cat_el is not None else "General"
    return {
        "title": title,
        "abstract": summary,
        "authors": [a for a in authors if a],
        "published_year": year,
        "primary_discipline": discipline,
        "pdf_url": f"https://arxiv.org/pdf/{arxiv_id}.pdf",
    }


async def import_pdf_bytes(
    db: AsyncSession,
    *,
    user_id: str,
    pdf_bytes: bytes,
    filename: str = "paper.pdf",
    source_type: str = "upload_pdf",
    external_id: str | None = None,
    source_url: str | None = None,
    override_meta: dict | None = None,
) -> Paper:
    file_hash = hashlib.sha256(pdf_bytes).hexdigest()

    existing_q = select(Paper).where(Paper.user_id == user_id, Paper.file_hash == file_hash)
    existing = (await db.execute(existing_q)).scalar_one_or_none()
    if existing:
        return existing

    parsed = parse_pdf_bytes(pdf_bytes, fallback_title=filename.rsplit(".", 1)[0])
    meta = override_meta or {}
    title = meta.get("title") or parsed.title or filename
    abstract = meta.get("abstract") or parsed.abstract or ""

    paper = Paper(
        user_id=user_id,
        source_type=source_type,
        external_id=external_id,
        source_url=source_url,
        file_hash=file_hash,
        title=title[:500],
        authors=meta.get("authors", []),
        abstract=abstract,
        published_year=meta.get("published_year"),
        venue=meta.get("venue", "arXiv" if source_type == "arxiv" else ""),
        primary_discipline=meta.get("primary_discipline", "General"),
        lifecycle_stage="stardust",
        source_origin="user_imported",
        parse_status="ready",
    )
    db.add(paper)
    await db.flush()

    storage_key = storage_backend.save_bytes(user_id, f"papers/{paper.id}.pdf", pdf_bytes)
    paper.pdf_storage_key = storage_key

    for blk in parsed.blocks:
        db.add(
            PaperBlock(
                paper_id=paper.id,
                block_index=blk.block_index,
                block_type=blk.block_type,
                section_path=blk.section_path,
                page_number=blk.page_number,
                bbox=blk.bbox,
                content_md=blk.content_md,
                latex_raw=blk.latex_raw,
            )
        )

    await db.commit()
    await db.refresh(paper)
    return paper


SUPPORTED_UPLOAD_EXTS = (".pdf", ".md", ".markdown", ".txt", ".docx", ".epub")


async def import_uploaded_file(
    db: AsyncSession,
    *,
    user_id: str,
    file_bytes: bytes,
    filename: str,
) -> Paper:
    low = filename.lower()
    if low.endswith(".pdf"):
        return await import_pdf_bytes(
            db,
            user_id=user_id,
            pdf_bytes=file_bytes,
            filename=filename,
        )

    file_hash = hashlib.sha256(file_bytes).hexdigest()
    existing = (
        await db.execute(
            select(Paper).where(Paper.user_id == user_id, Paper.file_hash == file_hash)
        )
    ).scalar_one_or_none()
    if existing:
        return existing

    parsed: ParsedUploadedDocument
    if low.endswith((".md", ".markdown")):
        parsed = parse_text_or_markdown_bytes(file_bytes, filename=filename, is_markdown=True)
    elif low.endswith(".txt"):
        parsed = parse_text_or_markdown_bytes(file_bytes, filename=filename, is_markdown=False)
    elif low.endswith(".docx"):
        parsed = parse_docx_bytes(file_bytes, filename=filename)
    elif low.endswith(".epub"):
        parsed = parse_epub_bytes(file_bytes, filename=filename)
    else:
        raise DocumentParseError(
            "不支援此檔案格式。目前支援：PDF (.pdf)、Markdown (.md)、純文字 (.txt)、Word (.docx) 與電子書 (.epub)。"
        )

    paper = Paper(
        user_id=user_id,
        source_type=parsed.source_type,
        external_id=filename[:128],
        file_hash=file_hash,
        title=parsed.title[:500],
        authors=parsed.authors,
        abstract=parsed.abstract,
        venue=filename.rsplit(".", 1)[-1].upper(),
        primary_discipline=parsed.primary_discipline,
        lifecycle_stage="stardust",
        source_origin="user_imported",
        pdf_storage_key=None,
        reader_snapshot_html=parsed.reader_snapshot_html,
        parse_status="ready",
    )
    db.add(paper)
    await db.flush()

    storage_backend.save_bytes(user_id, f"uploads/{paper.id}_{filename}", file_bytes)

    for blk in parsed.blocks:
        db.add(
            PaperBlock(
                paper_id=paper.id,
                block_index=blk.block_index,
                block_type=blk.block_type,
                section_path=blk.section_path,
                page_number=blk.page_number,
                bbox=blk.bbox,
                content_md=blk.content_md,
                latex_raw=blk.latex_raw,
            )
        )

    await db.commit()
    await db.refresh(paper)
    return paper


async def _save_extracted_web_content(
    db: AsyncSession,
    *,
    user_id: str,
    extracted: ExtractedWebContent,
) -> Paper:
    content_hash = hashlib.sha256(
        f"{extracted.source_url}\n{extracted.title}\n{len(extracted.blocks)}".encode()
    ).hexdigest()

    paper = Paper(
        user_id=user_id,
        source_type=extracted.source_type,
        external_id=extracted.external_id,
        source_url=extracted.source_url,
        file_hash=content_hash,
        title=extracted.title[:500],
        authors=extracted.authors,
        abstract=extracted.abstract,
        venue=extracted.venue,
        primary_discipline=extracted.primary_discipline,
        lifecycle_stage="stardust",
        source_origin="user_imported",
        pdf_storage_key=None,
        reader_snapshot_html=extracted.reader_snapshot_html,
        parse_status="ready",
    )
    db.add(paper)
    await db.flush()

    for blk in extracted.blocks:
        db.add(
            PaperBlock(
                paper_id=paper.id,
                block_index=blk.block_index,
                block_type=blk.block_type,
                section_path=blk.section_path,
                page_number=blk.page_number,
                bbox=blk.bbox,
                content_md=blk.content_md,
                latex_raw=blk.latex_raw,
            )
        )

    await db.commit()
    await db.refresh(paper)
    return paper


async def _populate_paper_from_pdf(
    db: AsyncSession,
    paper: Paper,
    *,
    pdf_bytes: bytes,
    filename: str,
    source_type: str,
    external_id: str | None,
    source_url: str | None,
    override_meta: dict | None = None,
) -> Paper:
    file_hash = hashlib.sha256(pdf_bytes).hexdigest()
    parsed = parse_pdf_bytes(pdf_bytes, fallback_title=filename.rsplit(".", 1)[0])
    meta = override_meta or {}
    paper.source_type = source_type
    paper.external_id = external_id
    paper.source_url = source_url
    paper.file_hash = file_hash
    paper.title = (meta.get("title") or parsed.title or filename)[:500]
    paper.authors = meta.get("authors", [])
    paper.abstract = meta.get("abstract") or parsed.abstract or ""
    paper.published_year = meta.get("published_year")
    paper.venue = meta.get("venue", "arXiv" if source_type == "arxiv" else "")
    paper.primary_discipline = meta.get("primary_discipline", "General")
    paper.parse_status = "ready"
    paper.parse_error = None

    storage_key = storage_backend.save_bytes(paper.user_id, f"papers/{paper.id}.pdf", pdf_bytes)
    paper.pdf_storage_key = storage_key

    for blk in parsed.blocks:
        db.add(
            PaperBlock(
                paper_id=paper.id,
                block_index=blk.block_index,
                block_type=blk.block_type,
                section_path=blk.section_path,
                page_number=blk.page_number,
                bbox=blk.bbox,
                content_md=blk.content_md,
                latex_raw=blk.latex_raw,
            )
        )
    await db.commit()
    await db.refresh(paper)
    return paper


async def _populate_paper_from_web(
    db: AsyncSession,
    paper: Paper,
    extracted: ExtractedWebContent,
) -> Paper:
    content_hash = hashlib.sha256(
        f"{extracted.source_url}\n{extracted.title}\n{len(extracted.blocks)}".encode()
    ).hexdigest()
    paper.source_type = extracted.source_type
    paper.external_id = extracted.external_id
    paper.source_url = extracted.source_url
    paper.file_hash = content_hash
    paper.title = extracted.title[:500]
    paper.authors = extracted.authors
    paper.abstract = extracted.abstract
    paper.venue = extracted.venue
    paper.primary_discipline = extracted.primary_discipline
    paper.pdf_storage_key = None
    paper.reader_snapshot_html = extracted.reader_snapshot_html
    paper.parse_status = "ready"
    paper.parse_error = None

    for blk in extracted.blocks:
        db.add(
            PaperBlock(
                paper_id=paper.id,
                block_index=blk.block_index,
                block_type=blk.block_type,
                section_path=blk.section_path,
                page_number=blk.page_number,
                bbox=blk.bbox,
                content_md=blk.content_md,
                latex_raw=blk.latex_raw,
            )
        )
    await db.commit()
    await db.refresh(paper)
    return paper


async def process_existing_paper_from_url(
    db: AsyncSession,
    paper: Paper,
    *,
    url_or_id: str,
    primary_discipline: str = "Auto-detect",
    model_prefs: dict | None = None,
) -> Paper:
    raw = url_or_id.strip()
    arxiv_id = extract_arxiv_id(raw)
    if arxiv_id:
        meta = await fetch_arxiv_metadata(arxiv_id)
        if primary_discipline != "Auto-detect":
            meta["primary_discipline"] = primary_discipline
        pdf_url = meta.get("pdf_url") or f"https://arxiv.org/pdf/{arxiv_id}.pdf"
        async with httpx.AsyncClient(timeout=45.0, follow_redirects=True) as client:
            pdf_resp = await client.get(pdf_url)
            pdf_resp.raise_for_status()
            pdf_bytes = pdf_resp.content
        return await _populate_paper_from_pdf(
            db,
            paper,
            pdf_bytes=pdf_bytes,
            filename=f"{arxiv_id}.pdf",
            source_type="arxiv",
            external_id=f"arxiv:{arxiv_id}",
            source_url=f"https://arxiv.org/abs/{arxiv_id}",
            override_meta=meta,
        )

    parsed_url = urlparse(raw)
    if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc:
        raise LinkExtractionError(
            "請輸入有效的網址（需以 http:// 或 https:// 開頭），或直接輸入 arXiv 編號（例如 1706.03762）。"
        )

    yt_id = extract_youtube_video_id(raw)
    if yt_id:
        extracted = await extract_youtube_content(raw, yt_id, primary_discipline, prefs=model_prefs)
        return await _populate_paper_from_web(db, paper, extracted)

    host_low = parsed_url.hostname.lower() if parsed_url.hostname else ""
    if "bilibili.com" in host_low or "b23.tv" in host_low:
        extracted = await extract_bilibili_content(raw, primary_discipline, prefs=model_prefs)
        return await _populate_paper_from_web(db, paper, extracted)

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/pdf,text/plain,text/markdown,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    }
    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True, headers=headers) as client:
            resp = await client.get(raw)
    except httpx.TimeoutException as e:
        raise LinkExtractionError("連線逾時，目標網站回應過慢或無法連線，請稍後再試。") from e
    except httpx.RequestError as e:
        raise LinkExtractionError(f"無法連線到該網址（{type(e).__name__}），請檢查網址是否正確。") from e

    if resp.status_code in (401, 403):
        raise LinkExtractionError(
            f"網站拒絕讀取內容（HTTP {resp.status_code}，可能設有登入牆、付費牆或反爬蟲阻擋）。建議將網頁另存為 PDF 後上傳。"
        )
    if resp.status_code == 404:
        raise LinkExtractionError("找不到此網頁內容（HTTP 404），請確認連結是否正確。")
    if resp.status_code >= 400:
        raise LinkExtractionError(
            f"目標網站回傳錯誤狀態碼 HTTP {resp.status_code}，系統無法取得內容。"
        )

    ctype = (resp.headers.get("content-type") or "").lower()
    raw_bytes = resp.content

    if "application/pdf" in ctype or raw_bytes[:5] == b"%PDF-" or parsed_url.path.lower().endswith(".pdf"):
        fname = parsed_url.path.rstrip("/").split("/")[-1] or "imported.pdf"
        if not fname.lower().endswith(".pdf"):
            fname += ".pdf"
        return await _populate_paper_from_pdf(
            db,
            paper,
            pdf_bytes=raw_bytes,
            filename=fname,
            source_type="url_pdf",
            external_id=raw[:128],
            source_url=raw,
            override_meta=(
                {"primary_discipline": primary_discipline}
                if primary_discipline != "Auto-detect"
                else None
            ),
        )

    if "text/plain" in ctype or "text/markdown" in ctype or parsed_url.path.lower().endswith((".md", ".txt")):
        extracted = extract_plaintext_content(resp.text, raw, primary_discipline)
        return await _populate_paper_from_web(db, paper, extracted)

    if "text/html" in ctype or "application/xhtml" in ctype or "<html" in resp.text[:500].lower():
        extracted = extract_html_content(resp.text, raw, primary_discipline)
        return await _populate_paper_from_web(db, paper, extracted)

    raise LinkExtractionError(
        f"不支援的連結內容格式（Content-Type: {ctype or '未知'}），目前支援網頁文章、YouTube 影片、PDF 與純文字/Markdown 連結。"
    )


async def find_existing_or_create_placeholder(
    db: AsyncSession,
    *,
    user_id: str,
    url_or_id: str,
    primary_discipline: str = "Auto-detect",
) -> tuple[Paper, bool]:
    """Return (paper, already_ready). Validates URL syntax quickly before creating a processing placeholder."""
    raw = url_or_id.strip()
    arxiv_id = extract_arxiv_id(raw)
    if arxiv_id:
        existing = (
            await db.execute(
                select(Paper).where(Paper.user_id == user_id, Paper.external_id == f"arxiv:{arxiv_id}")
            )
        ).scalar_one_or_none()
        if existing and existing.parse_status == "ready":
            return existing, True
        source_type = "arxiv"
        ext_id = f"arxiv:{arxiv_id}"
        src_url = f"https://arxiv.org/abs/{arxiv_id}"
        init_title = f"arXiv:{arxiv_id}（擷取中...）"
    else:
        parsed_url = urlparse(raw)
        if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc:
            raise LinkExtractionError(
                "請輸入有效的網址（需以 http:// 或 https:// 開頭），或直接輸入 arXiv 編號（例如 1706.03762）。"
            )
        existing_url = (
            await db.execute(
                select(Paper).where(Paper.user_id == user_id, Paper.source_url == raw)
            )
        ).scalar_one_or_none()
        if existing_url and existing_url.parse_status == "ready":
            return existing_url, True

        yt_id = extract_youtube_video_id(raw)
        bili_id = extract_bilibili_bvid(raw)
        if yt_id:
            existing_yt = (
                await db.execute(
                    select(Paper).where(Paper.user_id == user_id, Paper.external_id == f"yt:{yt_id}")
                )
            ).scalar_one_or_none()
            if existing_yt and existing_yt.parse_status == "ready":
                return existing_yt, True
            source_type = "youtube"
            ext_id = f"yt:{yt_id}"
            src_url = raw
            init_title = f"YouTube 影片解析中 ({yt_id})..."
        elif bili_id or "bilibili.com" in parsed_url.netloc.lower() or "b23.tv" in parsed_url.netloc.lower():
            if bili_id:
                existing_b = (
                    await db.execute(
                        select(Paper).where(Paper.user_id == user_id, Paper.external_id == f"bili:{bili_id}")
                    )
                ).scalar_one_or_none()
                if existing_b and existing_b.parse_status == "ready":
                    return existing_b, True
            source_type = "bilibili"
            ext_id = f"bili:{bili_id}" if bili_id else raw[:128]
            src_url = raw
            init_title = f"Bilibili 影片解析中..."
        else:
            source_type = "web_article"
            ext_id = raw[:128]
            src_url = raw
            init_title = f"正在讀取 {parsed_url.netloc} ..."

    paper = Paper(
        user_id=user_id,
        source_type=source_type,
        external_id=ext_id,
        source_url=src_url,
        title=init_title,
        authors=[],
        abstract="",
        primary_discipline=primary_discipline if primary_discipline != "Auto-detect" else "General",
        lifecycle_stage="stardust",
        source_origin="user_imported",
        parse_status="processing",
    )
    db.add(paper)
    await db.commit()
    await db.refresh(paper)
    return paper, False


async def import_from_url_or_arxiv(
    db: AsyncSession,
    *,
    user_id: str,
    url_or_id: str,
    primary_discipline: str = "Auto-detect",
    model_prefs: dict | None = None,
) -> Paper:
    raw = url_or_id.strip()
    arxiv_id = extract_arxiv_id(raw)
    if arxiv_id:
        existing = (
            await db.execute(
                select(Paper).where(
                    Paper.user_id == user_id,
                    Paper.external_id == f"arxiv:{arxiv_id}",
                )
            )
        ).scalar_one_or_none()
        if existing:
            return existing

        meta = await fetch_arxiv_metadata(arxiv_id)
        if primary_discipline != "Auto-detect":
            meta["primary_discipline"] = primary_discipline
        pdf_url = meta.get("pdf_url") or f"https://arxiv.org/pdf/{arxiv_id}.pdf"
        async with httpx.AsyncClient(timeout=45.0, follow_redirects=True) as client:
            pdf_resp = await client.get(pdf_url)
            pdf_resp.raise_for_status()
            pdf_bytes = pdf_resp.content
        return await import_pdf_bytes(
            db,
            user_id=user_id,
            pdf_bytes=pdf_bytes,
            filename=f"{arxiv_id}.pdf",
            source_type="arxiv",
            external_id=f"arxiv:{arxiv_id}",
            source_url=f"https://arxiv.org/abs/{arxiv_id}",
            override_meta=meta,
        )

    parsed_url = urlparse(raw)
    if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc:
        raise LinkExtractionError(
            "請輸入有效的網址（需以 http:// 或 https:// 開頭），或直接輸入 arXiv 編號（例如 1706.03762）。"
        )

    # Deduplicate by exact source_url
    existing_url = (
        await db.execute(
            select(Paper).where(Paper.user_id == user_id, Paper.source_url == raw)
        )
    ).scalar_one_or_none()
    if existing_url:
        return existing_url

    # 1. Check YouTube
    yt_id = extract_youtube_video_id(raw)
    if yt_id:
        existing_yt = (
            await db.execute(
                select(Paper).where(Paper.user_id == user_id, Paper.external_id == f"yt:{yt_id}")
            )
        ).scalar_one_or_none()
        if existing_yt:
            return existing_yt
        extracted = await extract_youtube_content(raw, yt_id, primary_discipline, prefs=model_prefs)
        return await _save_extracted_web_content(db, user_id=user_id, extracted=extracted)

    # 1b. Check Bilibili
    host_low = parsed_url.hostname.lower() if parsed_url.hostname else ""
    if "bilibili.com" in host_low or "b23.tv" in host_low:
        bvid = extract_bilibili_bvid(raw)
        if bvid:
            existing_bili = (
                await db.execute(
                    select(Paper).where(Paper.user_id == user_id, Paper.external_id == f"bili:{bvid}")
                )
            ).scalar_one_or_none()
            if existing_bili:
                return existing_bili
        extracted = await extract_bilibili_content(raw, primary_discipline, prefs=model_prefs)
        return await _save_extracted_web_content(db, user_id=user_id, extracted=extracted)

    # 2. Fetch general URL
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/pdf,text/plain,text/markdown,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    }
    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True, headers=headers) as client:
            resp = await client.get(raw)
    except httpx.TimeoutException as e:
        raise LinkExtractionError("連線逾時，目標網站回應過慢或無法連線，請稍後再試。") from e
    except httpx.RequestError as e:
        raise LinkExtractionError(f"無法連線到該網址（{type(e).__name__}），請檢查網址是否正確。") from e

    if resp.status_code in (401, 403):
        raise LinkExtractionError(
            f"網站拒絕讀取內容（HTTP {resp.status_code}，可能設有登入牆、付費牆或反爬蟲阻擋）。建議將網頁另存為 PDF 後上傳。"
        )
    if resp.status_code == 404:
        raise LinkExtractionError("找不到此網頁內容（HTTP 404），請確認連結是否正確。")
    if resp.status_code >= 400:
        raise LinkExtractionError(
            f"目標網站回傳錯誤狀態碼 HTTP {resp.status_code}，系統無法取得內容。"
        )

    ctype = (resp.headers.get("content-type") or "").lower()
    raw_bytes = resp.content

    # Direct PDF
    if "application/pdf" in ctype or raw_bytes[:5] == b"%PDF-" or parsed_url.path.lower().endswith(".pdf"):
        fname = parsed_url.path.rstrip("/").split("/")[-1] or "imported.pdf"
        if not fname.lower().endswith(".pdf"):
            fname += ".pdf"
        return await import_pdf_bytes(
            db,
            user_id=user_id,
            pdf_bytes=raw_bytes,
            filename=fname,
            source_type="url_pdf",
            external_id=raw[:128],
            source_url=raw,
            override_meta=(
                {"primary_discipline": primary_discipline}
                if primary_discipline != "Auto-detect"
                else None
            ),
        )

    # Plaintext / Markdown
    if "text/plain" in ctype or "text/markdown" in ctype or parsed_url.path.lower().endswith((".md", ".txt")):
        extracted = extract_plaintext_content(resp.text, raw, primary_discipline)
        return await _save_extracted_web_content(db, user_id=user_id, extracted=extracted)

    # HTML Article
    if "text/html" in ctype or "application/xhtml" in ctype or "<html" in resp.text[:500].lower():
        extracted = extract_html_content(resp.text, raw, primary_discipline)
        return await _save_extracted_web_content(db, user_id=user_id, extracted=extracted)

    raise LinkExtractionError(
        f"不支援的連結內容格式（Content-Type: {ctype or '未知'}），目前支援網頁文章、YouTube 影片、PDF 與純文字/Markdown 連結。"
    )


def _slugify(text: str) -> str:
    clean = re.sub(r"[^\w\s-]", "", text).strip().lower()
    clean = re.sub(r"[-\s]+", "-", clean)
    return clean[:60] or "paper"


async def build_markdown_vault_zip(db: AsyncSession, user_id: str) -> bytes:
    papers_res = await db.execute(
        select(Paper).where(Paper.user_id == user_id).order_by(Paper.created_at.desc())
    )
    papers = list(papers_res.scalars().all())
    papers_by_id = {p.id: p for p in papers}
    paper_filenames = {p.id: f"{_slugify(p.title)}_{p.id[:8]}.md" for p in papers}

    insights_res = await db.execute(
        select(InsightCard).where(InsightCard.user_id == user_id).order_by(InsightCard.created_at.desc())
    )
    insights = list(insights_res.scalars().all())
    insight_filenames = {c.id: f"{_slugify(c.title)}_{c.id[:8]}.md" for c in insights}

    edges_res = await db.execute(
        select(GraphEdge).where(GraphEdge.user_id == user_id).order_by(GraphEdge.created_at.desc())
    )
    edges = list(edges_res.scalars().all())

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        index_lines = ["# LearningLibrary 匯出筆記\n", "## 文獻庫 (Papers)\n"]
        for p in papers:
            arts_res = await db.execute(
                select(PaperArtifact)
                .where(PaperArtifact.paper_id == p.id, PaperArtifact.user_id == user_id)
                .order_by(PaperArtifact.created_at)
            )
            artifacts = list(arts_res.scalars().all())
            safe_name = paper_filenames[p.id]
            index_lines.append(f"- [[papers/{safe_name}]] — {p.title} (`{p.lifecycle_stage}`)")

            authors_yaml = ", ".join(f'"{a}"' for a in (p.authors or []))
            frontmatter = (
                "---\n"
                f'id: "{p.id}"\n'
                f'title: "{p.title.replace(chr(34), "")}"\n'
                f'discipline: "{p.primary_discipline}"\n'
                f'lifecycle: "{p.lifecycle_stage}"\n'
                f"authors: [{authors_yaml}]\n"
                f'source: "{p.source_url or p.external_id or p.source_type}"\n'
                "---\n\n"
            )
            sections = [frontmatter, f"# {p.title}\n"]
            if p.abstract:
                sections.append(f"## Abstract\n{p.abstract}\n")

            for art in artifacts:
                if art.layer_type == "macro_overview":
                    sections.append(f"## 解析 ({art.model_used})\n{art.content_md}\n")
                elif art.layer_type == "memory_anchors":
                    sections.append(f"## 跨領域網絡\n{art.content_md}\n")
                elif art.layer_type == "micro_section":
                    sections.append(
                        f"## 微觀嚴謹拆解：{art.section_key}\n{art.content_md}\n"
                    )
                elif art.layer_type in ("user_highlight", "qa_note"):
                    sections.append(f"## 個人筆記 ({art.layer_type})\n{art.content_md}\n")

            paper_edges = [
                e
                for e in edges
                if (e.source_node_type == "paper" and e.source_node_id == p.id)
                or (e.target_node_type == "paper" and e.target_node_id == p.id)
            ]
            if paper_edges:
                edge_lines = ["## 知識關聯圖連線 (Graph Links)"]
                for e in paper_edges:
                    other_type = (
                        e.target_node_type if e.source_node_id == p.id else e.source_node_type
                    )
                    other_id = e.target_node_id if e.source_node_id == p.id else e.source_node_id
                    if other_type == "paper" and other_id in papers_by_id:
                        target_ref = f"[[papers/{paper_filenames[other_id]}]] ({papers_by_id[other_id].title})"
                    elif other_type == "insight_card" and other_id in insight_filenames:
                        target_ref = f"[[insights/{insight_filenames[other_id]}]]"
                    else:
                        target_ref = other_id
                    edge_lines.append(
                        f"- **[{e.relation_type}]** {target_ref}"
                        + (f" — {e.explanation_md}" if e.explanation_md else "")
                    )
                sections.append("\n".join(edge_lines) + "\n")

            zf.writestr(f"papers/{safe_name}", "\n".join(sections))

        if insights:
            index_lines.append("\n## 想法卡片 (Insight Cards)\n")
            for card in insights:
                c_name = insight_filenames[card.id]
                index_lines.append(f"- [[insights/{c_name}]] — {card.title} (`{card.card_type}`)")

                src_ids = list((card.content_json or {}).get("source_paper_ids") or [])
                for e in edges:
                    if (
                        e.source_node_type == "insight_card"
                        and e.source_node_id == card.id
                        and e.target_node_type == "paper"
                        and e.target_node_id not in src_ids
                    ):
                        src_ids.append(e.target_node_id)

                src_yaml = ", ".join(f'"{pid}"' for pid in src_ids)
                c_frontmatter = (
                    "---\n"
                    f'id: "{card.id}"\n'
                    f'title: "{card.title.replace(chr(34), "")}"\n'
                    f'card_type: "{card.card_type}"\n'
                    f"source_papers: [{src_yaml}]\n"
                    f'created_at: "{card.created_at.isoformat()}"\n'
                    "---\n\n"
                )
                c_sections = [c_frontmatter, f"# {card.title}\n"]
                if src_ids:
                    link_lines = ["## 來源論文 (Collided From)"]
                    for pid in src_ids:
                        if pid in papers_by_id:
                            link_lines.append(
                                f"- [[papers/{paper_filenames[pid]}]] — {papers_by_id[pid].title}"
                            )
                        else:
                            link_lines.append(f"- `{pid}`")
                    c_sections.append("\n".join(link_lines) + "\n")
                if card.content_md:
                    c_sections.append(card.content_md + "\n")
                zf.writestr(f"insights/{c_name}", "\n".join(c_sections))

        zf.writestr("INDEX.md", "\n".join(index_lines))
    return buf.getvalue()
