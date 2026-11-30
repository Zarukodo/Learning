import base64
import html as html_lib
import io
import os
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path

import docx
import ebooklib
from bs4 import BeautifulSoup
from ebooklib import epub

from app.services.link_extractor import _sanitize_snapshot_html
from app.services.pdf_parser.parser import ExtractedBlock


class DocumentParseError(Exception):
    """User-facing error when an uploaded document cannot be parsed."""


@dataclass
class ParsedUploadedDocument:
    source_type: str  # upload_md | upload_txt | upload_docx | upload_epub
    title: str
    authors: list[str]
    abstract: str
    primary_discipline: str
    blocks: list[ExtractedBlock]
    reader_snapshot_html: str | None = None


def _decode_text_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp950", "gb18030", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def parse_text_or_markdown_bytes(
    raw_bytes: bytes,
    *,
    filename: str,
    is_markdown: bool,
) -> ParsedUploadedDocument:
    text = _decode_text_bytes(raw_bytes)
    if not text.strip():
        raise DocumentParseError("上傳的文字檔案內容為空。")

    stem = filename.rsplit(".", 1)[0]
    title = stem
    blocks: list[ExtractedBlock] = []
    html_parts: list[str] = []
    current_section = "正文"
    idx = 0

    lines = text.splitlines()
    i = 0
    in_code = False
    code_buf: list[str] = []

    while i < len(lines):
        ln = lines[i]
        stripped = ln.strip()

        if is_markdown and stripped.startswith("```"):
            if not in_code:
                in_code = True
                code_buf = []
            else:
                in_code = False
                code_txt = "\n".join(code_buf)
                if code_txt.strip():
                    blocks.append(
                        ExtractedBlock(
                            block_index=idx,
                            block_type="equation",
                            section_path=current_section,
                            page_number=1,
                            bbox=None,
                            content_md=code_txt,
                        )
                    )
                    idx += 1
                    html_parts.append(f"<pre><code>{html_lib.escape(code_txt)}</code></pre>")
            i += 1
            continue

        if in_code:
            code_buf.append(ln)
            i += 1
            continue

        if not stripped:
            i += 1
            continue

        if is_markdown and stripped.startswith("#"):
            level = min(4, len(stripped) - len(stripped.lstrip("#")))
            heading_txt = stripped[level:].strip()
            if heading_txt:
                if idx == 0 and level == 1:
                    title = heading_txt[:240]
                current_section = heading_txt[:180]
                blocks.append(
                    ExtractedBlock(
                        block_index=idx,
                        block_type="heading",
                        section_path=current_section,
                        page_number=1,
                        bbox=None,
                        content_md=heading_txt,
                    )
                )
                idx += 1
                html_parts.append(f"<h{level}>{html_lib.escape(heading_txt)}</h{level}>")
            i += 1
            continue

        if is_markdown and stripped.startswith(">"):
            quote_txt = stripped.lstrip("> ").strip()
            if quote_txt:
                blocks.append(
                    ExtractedBlock(
                        block_index=idx,
                        block_type="paragraph",
                        section_path=current_section,
                        page_number=1,
                        bbox=None,
                        content_md=quote_txt,
                    )
                )
                idx += 1
                html_parts.append(f"<blockquote><p>{html_lib.escape(quote_txt)}</p></blockquote>")
            i += 1
            continue

        # Collect contiguous paragraph lines
        para_lines = [stripped]
        j = i + 1
        while j < len(lines):
            nxt = lines[j].strip()
            if not nxt or (is_markdown and (nxt.startswith("#") or nxt.startswith("```") or nxt.startswith(">"))):
                break
            para_lines.append(nxt)
            j += 1
        para_txt = " ".join(para_lines)
        blocks.append(
            ExtractedBlock(
                block_index=idx,
                block_type="paragraph",
                section_path=current_section,
                page_number=1,
                bbox=None,
                content_md=para_txt,
            )
        )
        idx += 1
        html_parts.append(f"<p>{html_lib.escape(para_txt)}</p>")
        i = j

    if idx == 0:
        raise DocumentParseError("檔案內找不到有效文字段落。")

    abstract = " ".join(b.content_md for b in blocks if b.block_type == "paragraph")[:1500]
    return ParsedUploadedDocument(
        source_type="upload_md" if is_markdown else "upload_txt",
        title=title[:500],
        authors=[],
        abstract=abstract,
        primary_discipline="Markdown / Notes" if is_markdown else "Text Document",
        blocks=blocks,
        reader_snapshot_html=f"<article>{''.join(html_parts)}</article>"[:500000],
    )


def parse_docx_bytes(raw_bytes: bytes, *, filename: str) -> ParsedUploadedDocument:
    try:
        doc = docx.Document(io.BytesIO(raw_bytes))
    except Exception as e:
        raise DocumentParseError(f"無法解析此 DOCX 檔案（可能檔案損毀或格式不符）：{e}") from e

    stem = filename.rsplit(".", 1)[0]
    core_title = (doc.core_properties.title or "").strip()
    core_author = (doc.core_properties.author or "").strip()
    title = core_title or stem

    blocks: list[ExtractedBlock] = []
    html_parts: list[str] = []
    current_section = "文件正文"
    idx = 0
    found_heading_title = bool(core_title)

    # Walk body children in document order so paragraphs and tables stay interleaved
    para_map = {p._element: p for p in doc.paragraphs}
    table_map = {t._element: t for t in doc.tables}

    for child in doc.element.body:
        if child in para_map:
            p = para_map[child]
            txt = re.sub(r"\s+", " ", p.text or "").strip()
            if not txt:
                continue
            style_name = (p.style.name if p.style else "") or ""
            low_style = style_name.lower()

            if "title" in low_style or "heading" in low_style:
                level = 2
                if "title" in low_style or "heading 1" in low_style:
                    level = 1
                    if not found_heading_title:
                        title = txt[:240]
                        found_heading_title = True
                elif "heading 3" in low_style:
                    level = 3
                elif "heading 4" in low_style:
                    level = 4

                current_section = txt[:180]
                blocks.append(
                    ExtractedBlock(
                        block_index=idx,
                        block_type="heading",
                        section_path=current_section,
                        page_number=1,
                        bbox=None,
                        content_md=txt,
                    )
                )
                idx += 1
                html_parts.append(f"<h{level}>{html_lib.escape(txt)}</h{level}>")
            else:
                blocks.append(
                    ExtractedBlock(
                        block_index=idx,
                        block_type="paragraph",
                        section_path=current_section,
                        page_number=1,
                        bbox=None,
                        content_md=txt,
                    )
                )
                idx += 1
                html_parts.append(f"<p>{html_lib.escape(txt)}</p>")

        elif child in table_map:
            tbl = table_map[child]
            rows_html: list[str] = []
            rows_text: list[str] = []
            for r_i, row in enumerate(tbl.rows):
                cells = [re.sub(r"\s+", " ", c.text or "").strip() for c in row.cells]
                if any(cells):
                    rows_text.append(" | ".join(cells))
                    tag = "th" if r_i == 0 else "td"
                    tds = "".join(f"<{tag}>{html_lib.escape(c)}</{tag}>" for c in cells)
                    rows_html.append(f"<tr>{tds}</tr>")
            if rows_text:
                blocks.append(
                    ExtractedBlock(
                        block_index=idx,
                        block_type="table",
                        section_path=current_section,
                        page_number=1,
                        bbox=None,
                        content_md="\n".join(rows_text),
                    )
                )
                idx += 1
                html_parts.append(f"<table><tbody>{''.join(rows_html)}</tbody></table>")

    if not blocks:
        raise DocumentParseError("此 DOCX 檔案內找不到可讀取的文字段落。")

    abstract = " ".join(b.content_md for b in blocks if b.block_type == "paragraph")[:1500]
    return ParsedUploadedDocument(
        source_type="upload_docx",
        title=title[:500],
        authors=[core_author] if core_author else [],
        abstract=abstract,
        primary_discipline="Word Document",
        blocks=blocks,
        reader_snapshot_html=f"<article>{''.join(html_parts)}</article>"[:500000],
    )


def parse_epub_bytes(raw_bytes: bytes, *, filename: str) -> ParsedUploadedDocument:
    tmp_path = ""
    try:
        with tempfile.NamedTemporaryFile(suffix=".epub", delete=False) as tf:
            tf.write(raw_bytes)
            tmp_path = tf.name

        try:
            book = epub.read_epub(tmp_path)
        except Exception as e:
            raise DocumentParseError(f"無法解析此 EPUB 電子書（可能檔案損毀或受 DRM 加密保護）：{e}") from e

        stem = filename.rsplit(".", 1)[0]
        title_meta = book.get_metadata("DC", "title")
        title = title_meta[0][0].strip() if title_meta and title_meta[0][0] else stem
        author_meta = book.get_metadata("DC", "creator")
        authors = [a[0].strip() for a in author_meta if a and a[0] and a[0].strip()]

        # Map internal EPUB images (by filename/path) to inline base64 data URIs for clean rendering
        image_data_map: dict[str, str] = {}
        for img_item in book.get_items_of_type(ebooklib.ITEM_IMAGE):
            raw_img = img_item.get_content()
            if len(raw_img) <= 1_500_000:
                mtype = img_item.media_type or "image/jpeg"
                b64 = base64.b64encode(raw_img).decode("ascii")
                data_uri = f"data:{mtype};base64,{b64}"
                name_norm = img_item.get_name().lstrip("/")
                image_data_map[name_norm] = data_uri
                image_data_map[Path(name_norm).name] = data_uri

        blocks: list[ExtractedBlock] = []
        html_chapters: list[str] = []
        idx = 0
        chap_num = 0

        for item in book.get_items_of_type(ebooklib.ITEM_DOCUMENT):
            raw_html = item.get_content().decode("utf-8", errors="replace")
            soup = BeautifulSoup(raw_html, "html.parser")
            for bad in soup(["script", "style", "noscript", "svg", "nav"]):
                bad.decompose()

            body = soup.body or soup
            text_len = len(body.get_text(" ", strip=True))
            if text_len < 30:
                continue

            chap_num += 1
            first_h = body.find(["h1", "h2", "h3"])
            chap_title = (
                re.sub(r"\s+", " ", first_h.get_text(" ", strip=True)).strip()[:180]
                if first_h
                else f"Chapter {chap_num}"
            )
            current_section = chap_title

            chap_html = _sanitize_snapshot_html(body, base_url="https://epub.local/")
            # Replace placeholder epub.local image URLs with embedded data URIs or remove broken refs
            if "epub.local" in chap_html:
                chap_soup = BeautifulSoup(chap_html, "html.parser")
                for img_el in chap_soup.find_all("img"):
                    src_val = img_el.get("src", "")
                    if src_val.startswith("https://epub.local/"):
                        rel = src_val[len("https://epub.local/"):]
                        matched = image_data_map.get(rel) or image_data_map.get(Path(rel).name)
                        if matched:
                            img_el["src"] = matched
                        else:
                            img_el.decompose()
                chap_html = str(chap_soup)
            html_chapters.append(f"<section>{chap_html}</section><hr />")

            for el in body.find_all(["h1", "h2", "h3", "h4", "p", "li", "pre", "blockquote"]):
                if el.name == "p" and el.find_parent(["li", "blockquote"]):
                    continue
                txt = re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip()
                if len(txt) < 2:
                    continue
                if el.name in ("h1", "h2", "h3", "h4"):
                    current_section = txt[:180]
                    btype = "heading"
                elif el.name == "pre":
                    btype = "equation"
                else:
                    btype = "paragraph"

                blocks.append(
                    ExtractedBlock(
                        block_index=idx,
                        block_type=btype,
                        section_path=current_section,
                        page_number=chap_num,
                        bbox=None,
                        content_md=txt,
                    )
                )
                idx += 1

        if not blocks:
            raise DocumentParseError(
                "無法從此 EPUB 擷取可讀文字（可能為純圖片掃描版或受 DRM 加密保護）。"
            )

        abstract = " ".join(b.content_md for b in blocks if b.block_type == "paragraph")[:1500]
        snapshot = f"<article>{''.join(html_chapters)}</article>"[:600000]
        return ParsedUploadedDocument(
            source_type="upload_epub",
            title=title[:500],
            authors=authors,
            abstract=abstract,
            primary_discipline="EPUB E-Book",
            blocks=blocks,
            reader_snapshot_html=snapshot,
        )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
