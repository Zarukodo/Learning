import hashlib
import io
import re
import xml.etree.ElementTree as ET
import zipfile

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.storage import storage_backend
from app.models.paper import Paper, PaperArtifact, PaperBlock
from app.services.pdf_parser.parser import parse_pdf_bytes


_ARXIV_ID_RE = re.compile(r"(\d{4}\.\d{4,5}(?:v\d+)?)")


def extract_arxiv_id(url_or_id: str) -> str | None:
    m = _ARXIV_ID_RE.search(url_or_id.strip())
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
    override_meta: dict | None = None,
) -> Paper:
    file_hash = hashlib.sha256(pdf_bytes).hexdigest()

    # Deduplicate per user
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


async def import_from_url_or_arxiv(
    db: AsyncSession,
    *,
    user_id: str,
    url_or_id: str,
    primary_discipline: str = "Auto-detect",
) -> Paper:
    arxiv_id = extract_arxiv_id(url_or_id)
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
            override_meta=meta,
        )

    # Direct PDF URL
    async with httpx.AsyncClient(timeout=45.0, follow_redirects=True) as client:
        resp = await client.get(url_or_id)
        resp.raise_for_status()
        pdf_bytes = resp.content
    fname = url_or_id.rstrip("/").split("/")[-1] or "imported.pdf"
    if not fname.lower().endswith(".pdf"):
        fname += ".pdf"
    return await import_pdf_bytes(
        db,
        user_id=user_id,
        pdf_bytes=pdf_bytes,
        filename=fname,
        source_type="url",
        external_id=url_or_id[:128],
        override_meta=(
            {"primary_discipline": primary_discipline}
            if primary_discipline != "Auto-detect"
            else None
        ),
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

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        index_lines = ["# 個人學術星雲知識庫匯出\n"]
        for p in papers:
            arts_res = await db.execute(
                select(PaperArtifact)
                .where(PaperArtifact.paper_id == p.id, PaperArtifact.user_id == user_id)
                .order_by(PaperArtifact.created_at)
            )
            artifacts = list(arts_res.scalars().all())
            safe_name = f"{_slugify(p.title)}_{p.id[:8]}.md"
            index_lines.append(f"- [[{safe_name}]] — {p.title} (`{p.lifecycle_stage}`)")

            authors_yaml = ", ".join(f'"{a}"' for a in (p.authors or []))
            frontmatter = (
                "---\n"
                f'id: "{p.id}"\n'
                f'title: "{p.title.replace(chr(34), "")}"\n'
                f'discipline: "{p.primary_discipline}"\n'
                f'lifecycle: "{p.lifecycle_stage}"\n'
                f"authors: [{authors_yaml}]\n"
                f'source: "{p.external_id or p.source_type}"\n'
                "---\n\n"
            )
            sections = [frontmatter, f"# {p.title}\n"]
            if p.abstract:
                sections.append(f"## Abstract\n{p.abstract}\n")

            for art in artifacts:
                if art.layer_type == "macro_overview":
                    sections.append(f"## 宏觀意象層 ({art.model_used})\n{art.content_md}\n")
                elif art.layer_type == "memory_anchors":
                    sections.append(f"## 個人記憶錨點\n{art.content_md}\n")
                elif art.layer_type == "micro_section":
                    sections.append(
                        f"## 微觀嚴謹拆解：{art.section_key}\n{art.content_md}\n"
                    )
                elif art.layer_type in ("user_highlight", "qa_note"):
                    sections.append(f"## 個人筆記 ({art.layer_type})\n{art.content_md}\n")

            zf.writestr(f"papers/{safe_name}", "\n".join(sections))

        zf.writestr("INDEX.md", "\n".join(index_lines))
    return buf.getvalue()
