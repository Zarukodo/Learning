import re
from dataclasses import dataclass
import pymupdf


@dataclass
class ExtractedBlock:
    block_index: int
    block_type: str  # heading | paragraph | equation | figure | table
    section_path: str
    page_number: int
    bbox: dict
    content_md: str
    latex_raw: str | None = None


@dataclass
class ParsedPaperDocument:
    title: str
    abstract: str
    blocks: list[ExtractedBlock]


_HEADING_RE = re.compile(
    r"^(?:\d+(?:\.\d+)*\.?\s+[A-Z]|[IVX]+\.\s+[A-Z]|Abstract$|Introduction$|Related Work$|Method|Methodology|Experiments|Evaluation|Discussion|Conclusion|References$)",
    re.IGNORECASE,
)
_EQUATION_CHARS = set("=∑∫∏∇∂≈≤≥∈∀∃λθσμΔΩαβγ→←")


def _sort_two_column_blocks(raw_blocks: list[tuple], page_width: float) -> list[tuple]:
    """Order blocks cleanly for single- or two-column academic PDF layouts."""
    mid = page_width * 0.5
    full_width = []
    left_col = []
    right_col = []

    for b in raw_blocks:
        x0, y0, x1, y1, text, *_ = b
        width = x1 - x0
        if width > page_width * 0.58 or (x0 < mid * 0.85 and x1 > mid * 1.15):
            full_width.append(b)
        elif (x0 + x1) / 2.0 <= mid:
            left_col.append(b)
        else:
            right_col.append(b)

    # Sort top-to-bottom within buckets, interleaving full-width banners (e.g. title/abstract)
    full_width.sort(key=lambda b: (round(b[1], 1), round(b[0], 1)))
    left_col.sort(key=lambda b: (round(b[1], 1), round(b[0], 1)))
    right_col.sort(key=lambda b: (round(b[1], 1), round(b[0], 1)))

    if not left_col or not right_col:
        combined = full_width + left_col + right_col
        combined.sort(key=lambda b: (round(b[1], 1), round(b[0], 1)))
        return combined

    # Top full-width blocks (above first column y0) go first; bottom full-width go last
    first_col_y = min(left_col[0][1], right_col[0][1])
    top_banners = [b for b in full_width if b[3] <= first_col_y + 15]
    mid_or_bottom = [b for b in full_width if b[3] > first_col_y + 15]
    return top_banners + left_col + right_col + mid_or_bottom


def _clean_text(text: str) -> str:
    # Rejoin hyphenated line breaks typical in academic two-column PDFs
    text = re.sub(r"-\s*\n\s*", "", text)
    text = re.sub(r"\s*\n\s*", " ", text)
    return re.sub(r"\s{2,}", " ", text).strip()


def _detect_block_type(text: str, max_font_size: float, body_font_size: float) -> str:
    stripped = text.strip()
    if len(stripped) < 120 and (
        max_font_size >= body_font_size * 1.15 or _HEADING_RE.match(stripped)
    ):
        return "heading"
    if stripped.lower().startswith(("fig.", "figure ", "table ")):
        return "figure" if stripped.lower().startswith("fig") else "table"
    math_hits = sum(1 for ch in stripped if ch in _EQUATION_CHARS)
    if math_hits >= 3 and len(stripped) < 260 and not stripped.endswith("."):
        return "equation"
    return "paragraph"


def parse_pdf_bytes(pdf_bytes: bytes, fallback_title: str = "Untitled Paper") -> ParsedPaperDocument:
    """Layout-aware PDF parser preserving block_id order, section hierarchy, bbox, and equations."""
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        # Estimate typical body font size from page 1-2 spans
        font_sizes: list[float] = []
        for page_idx in range(min(2, len(doc))):
            page_dict = doc[page_idx].get_text("dict")
            for blk in page_dict.get("blocks", []):
                for line in blk.get("lines", []):
                    for span in line.get("spans", []):
                        if span.get("text", "").strip():
                            font_sizes.append(float(span.get("size", 10.0)))
        body_font_size = sorted(font_sizes)[len(font_sizes) // 2] if font_sizes else 10.0

        # Detect title from largest text on page 1
        title = fallback_title
        max_title_size = 0.0
        if len(doc) > 0:
            p1_dict = doc[0].get_text("dict")
            for blk in p1_dict.get("blocks", []):
                blk_text_parts = []
                blk_max_sz = 0.0
                for line in blk.get("lines", []):
                    for span in line.get("spans", []):
                        t = span.get("text", "").strip()
                        if t:
                            blk_text_parts.append(t)
                            blk_max_sz = max(blk_max_sz, float(span.get("size", 0.0)))
                candidate = " ".join(blk_text_parts).strip()
                if (
                    blk_max_sz > max_title_size
                    and 8 <= len(candidate) <= 240
                    and not candidate.lower().startswith("arxiv:")
                ):
                    max_title_size = blk_max_sz
                    title = candidate

        blocks: list[ExtractedBlock] = []
        current_section = "Front Matter"
        abstract_parts: list[str] = []
        in_abstract = False
        idx = 0

        for page_num, page in enumerate(doc, start=1):
            page_width = float(page.rect.width or 612.0)
            page_height = float(page.rect.height or 792.0)
            raw_blocks = [
                b for b in page.get_text("blocks") if b[6] == 0 and b[4].strip()
            ]
            ordered = _sort_two_column_blocks(raw_blocks, page_width)

            # Build quick font size lookup per bbox via dict
            page_dict = page.get_text("dict")
            span_sizes: list[tuple[tuple, float]] = []
            for blk in page_dict.get("blocks", []):
                if "bbox" in blk and "lines" in blk:
                    mx = body_font_size
                    for line in blk["lines"]:
                        for sp in line.get("spans", []):
                            mx = max(mx, float(sp.get("size", body_font_size)))
                    span_sizes.append((blk["bbox"], mx))

            for b in ordered:
                x0, y0, x1, y1, raw_text, *_ = b
                cleaned = _clean_text(raw_text)
                if len(cleaned) < 2:
                    continue

                # Find matching max font size
                blk_max_font = body_font_size
                for s_bbox, s_sz in span_sizes:
                    if abs(s_bbox[0] - x0) < 12 and abs(s_bbox[1] - y0) < 12:
                        blk_max_font = s_sz
                        break

                btype = _detect_block_type(cleaned, blk_max_font, body_font_size)
                if btype == "heading":
                    current_section = cleaned[:180]
                    low = current_section.lower()
                    in_abstract = low.startswith("abstract")
                elif in_abstract:
                    abstract_parts.append(cleaned)
                    if len(" ".join(abstract_parts)) > 2500:
                        in_abstract = False

                # Capture fallback abstract if "Abstract" prefix inline
                if not abstract_parts and cleaned.lower().startswith("abstract"):
                    abstract_parts.append(re.sub(r"^abstract[:.\s-]*", "", cleaned, flags=re.I))

                latex_raw = cleaned if btype == "equation" else None
                blocks.append(
                    ExtractedBlock(
                        block_index=idx,
                        block_type=btype,
                        section_path=current_section,
                        page_number=page_num,
                        bbox={
                            "x0": round(x0, 2),
                            "y0": round(y0, 2),
                            "x1": round(x1, 2),
                            "y1": round(y1, 2),
                            "pw": round(page_width, 2),
                            "ph": round(page_height, 2),
                        },
                        content_md=cleaned,
                        latex_raw=latex_raw,
                    )
                )
                idx += 1

        abstract_text = " ".join(abstract_parts).strip()
        if not abstract_text:
            # Fallback to first substantial paragraph
            for blk in blocks:
                if blk.block_type == "paragraph" and len(blk.content_md) > 100:
                    abstract_text = blk.content_md[:1500]
                    break

        return ParsedPaperDocument(
            title=title[:500],
            abstract=abstract_text[:3000],
            blocks=blocks,
        )
    finally:
        doc.close()
