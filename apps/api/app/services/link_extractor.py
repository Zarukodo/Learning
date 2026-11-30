import asyncio
import json
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup, Tag
from google import genai
from youtube_transcript_api import YouTubeTranscriptApi

from app.core.model_router import resolve_provider_profile
from app.services.pdf_parser.parser import ExtractedBlock


class LinkExtractionError(Exception):
    """User-facing explanation when a URL's content cannot be read."""


@dataclass
class ExtractedWebContent:
    source_type: str  # youtube | bilibili | web_article
    external_id: str
    source_url: str
    title: str
    authors: list[str]
    abstract: str
    venue: str
    primary_discipline: str
    blocks: list[ExtractedBlock]
    reader_snapshot_html: str | None = None


_YT_PATTERNS = (
    re.compile(
        r"(?:youtube\.com/watch\?.*v=|youtu\.be/|youtube\.com/shorts/|youtube\.com/live/)([A-Za-z0-9_-]{11})"
    ),
)
_BILI_BV_RE = re.compile(r"(BV[0-9A-Za-z]{10})")


def extract_youtube_video_id(url: str) -> str | None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if "youtube.com" not in host and "youtu.be" not in host:
        return None
    if "youtu.be" in host:
        vid = parsed.path.strip("/").split("/")[0]
        return vid if len(vid) == 11 else None
    qs = parse_qs(parsed.query)
    if "v" in qs and len(qs["v"][0]) == 11:
        return qs["v"][0]
    for pat in _YT_PATTERNS:
        m = pat.search(url)
        if m:
            return m.group(1)
    return None


def extract_bilibili_bvid(url: str) -> str | None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if "bilibili.com" not in host and "b23.tv" not in host:
        return None
    m = _BILI_BV_RE.search(url)
    return m.group(1) if m else None


def _fmt_ts(seconds: float) -> str:
    sec = max(0, int(seconds))
    m, s = divmod(sec, 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _group_transcript_snippets(
    snippets: list[dict],
    section_label: str = "影片逐字稿內容",
) -> list[ExtractedBlock]:
    blocks: list[ExtractedBlock] = []
    bucket_text: list[str] = []
    bucket_start = float(snippets[0].get("start", 0.0))
    bucket_end = bucket_start
    idx = 0

    for sn in snippets:
        txt = re.sub(r"\s+", " ", str(sn.get("text", ""))).strip()
        if not txt:
            continue
        start = float(sn.get("start", 0.0))
        dur = float(sn.get("duration", 4.0) or 4.0)
        bucket_end = max(bucket_end, start + dur)
        bucket_text.append(txt)
        joined = " ".join(bucket_text)
        if (start - bucket_start >= 45.0 and len(joined) >= 180) or len(joined) >= 520:
            ts_label = f"[{_fmt_ts(bucket_start)}]"
            blocks.append(
                ExtractedBlock(
                    block_index=idx,
                    block_type="paragraph",
                    section_path=section_label,
                    page_number=1,
                    bbox={"start_sec": round(bucket_start, 2), "end_sec": round(bucket_end, 2)},
                    content_md=f"{ts_label} {joined}",
                )
            )
            idx += 1
            bucket_text = []
            bucket_start = start
            bucket_end = start + dur

    if bucket_text:
        ts_label = f"[{_fmt_ts(bucket_start)}]"
        blocks.append(
            ExtractedBlock(
                block_index=idx,
                block_type="paragraph",
                section_path=section_label,
                page_number=1,
                bbox={"start_sec": round(bucket_start, 2), "end_sec": round(bucket_end, 2)},
                content_md=f"{ts_label} {' '.join(bucket_text)}",
            )
        )
    return blocks


def _fetch_yt_transcript_sync(video_id: str) -> list[dict]:
    api = YouTubeTranscriptApi()
    preferred = ["zh-TW", "zh-Hant", "zh-Hans", "zh", "en", "en-US", "ja"]
    try:
        fetched = api.fetch(video_id, languages=preferred)
        return [{"text": s.text, "start": s.start, "duration": getattr(s, "duration", 4.0)} for s in fetched]
    except Exception:
        tlist = api.list(video_id)
        for tr in tlist:
            fetched = tr.fetch()
            return [{"text": s.text, "start": s.start, "duration": getattr(s, "duration", 4.0)} for s in fetched]
    return []


def _parse_ai_transcript_json(raw_text: str) -> list[dict]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    data = json.loads(cleaned)
    items = data.get("segments", data) if isinstance(data, dict) else data
    if not isinstance(items, list):
        return []
    out: list[dict] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        text = str(it.get("text", "")).strip()
        if not text:
            continue
        start = float(it.get("start_sec", it.get("start", 0.0)) or 0.0)
        end = float(it.get("end_sec", it.get("end", start + 10.0)) or (start + 10.0))
        out.append({"text": text, "start": start, "duration": max(2.0, end - start)})
    return out


def _download_audio_sync(url: str, out_dir: str) -> Path:
    import yt_dlp

    ydl_opts = {
        "format": "bestaudio[filesize<25M]/bestaudio/worst",
        "outtmpl": str(Path(out_dir) / "audio.%(ext)s"),
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "postprocessors": [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "64",
            }
        ],
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        ydl.download([url])

    mp3 = Path(out_dir) / "audio.mp3"
    if mp3.exists():
        return mp3
    for p in Path(out_dir).glob("audio.*"):
        return p
    raise RuntimeError("yt-dlp 未能產生音訊檔")


async def _transcribe_video_via_cloud_ai(
    url: str,
    prefs: dict[str, Any] | None,
    is_youtube: bool = False,
) -> list[dict]:
    """Fallback transcription for captionless videos using Gemini multimodal or Whisper API."""
    if not prefs:
        raise LinkExtractionError(
            "此影片無 CC 字幕；請先登入並在「AI 模型顧問」設定 Gemini、OpenAI 或 Groq API Key 以啟用 AI 語音轉錄。"
        )

    gemini_prof = resolve_provider_profile("gemini", prefs)
    gemini_key = gemini_prof.get("api_key", "")
    openai_prof = resolve_provider_profile("openai", prefs)
    groq_prof = resolve_provider_profile("groq", prefs)

    prompt_transcript = (
        "請完整聽寫並整理這段影片/音訊的口述內容（若有重要簡報畫面文字也請納入），"
        "保留原語言或以繁體中文轉錄整理成時間軸段落。"
        "請只回傳純 JSON 物件，格式為："
        '{"segments": [{"start_sec": 0, "end_sec": 30, "text": "..."}]}'
    )

    # 1. Try direct YouTube URL via Gemini Interactions API (zero local download!)
    if is_youtube and gemini_key:
        try:
            client = genai.Client(api_key=gemini_key)
            gemini_model = gemini_prof.get("default_model") or "gemini-2.5-flash"
            # Interactions API accepts public YouTube URLs directly
            interaction = await client.aio.interactions.create(
                model=gemini_model,
                input=[
                    {"type": "text", "text": prompt_transcript},
                    {"type": "video", "uri": url},
                ],
            )
            segs = _parse_ai_transcript_json(interaction.output_text or "")
            if segs:
                return segs
        except Exception:
            pass

    # 2. Download audio track with yt-dlp + ffmpeg and send to Gemini Files API or Whisper API
    if not gemini_key and not openai_prof.get("api_key") and not groq_prof.get("api_key"):
        raise LinkExtractionError(
            "此影片未提供 CC 字幕；若要自動抽取音軌做 AI 轉錄，請先至「AI 模型顧問」設定 Gemini、OpenAI 或 Groq API Key。"
        )

    with tempfile.TemporaryDirectory() as tmpdir:
        try:
            audio_path = await asyncio.to_thread(_download_audio_sync, url, tmpdir)
        except Exception as e:
            raise LinkExtractionError(
                f"此影片無 CC 字幕，且無法下載音訊進行 AI 轉錄（可能是私人影片、會員專屬或來源限制存取）。（{e}）"
            ) from e

        if gemini_key:
            client = genai.Client(api_key=gemini_key)
            gemini_model = gemini_prof.get("default_model") or "gemini-2.5-flash"
            uploaded = await asyncio.to_thread(client.files.upload, file=str(audio_path))
            try:
                interaction = await client.aio.interactions.create(
                    model=gemini_model,
                    input=[
                        {"type": "text", "text": prompt_transcript},
                        {
                            "type": "audio",
                            "uri": uploaded.uri,
                            "mime_type": uploaded.mime_type or "audio/mp3",
                        },
                    ],
                )
                segs = _parse_ai_transcript_json(interaction.output_text or "")
                if segs:
                    return segs
            finally:
                try:
                    await asyncio.to_thread(client.files.delete, name=uploaded.name)
                except Exception:
                    pass

        # Whisper fallback (OpenAI or Groq)
        whisper_prof = groq_prof if groq_prof.get("api_key") else openai_prof
        w_key = whisper_prof.get("api_key", "")
        if w_key:
            w_base = (whisper_prof.get("base_url") or "https://api.openai.com/v1").rstrip("/")
            w_model = "whisper-large-v3-turbo" if whisper_prof["id"] == "groq" else "whisper-1"
            async with httpx.AsyncClient(timeout=120.0) as http:
                with open(audio_path, "rb") as f:
                    resp = await http.post(
                        f"{w_base}/audio/transcriptions",
                        headers={"Authorization": f"Bearer {w_key}"},
                        data={"model": w_model, "response_format": "verbose_json"},
                        files={"file": (audio_path.name, f, "audio/mpeg")},
                    )
                    resp.raise_for_status()
                    wdata = resp.json()
            segs = []
            for seg in wdata.get("segments", []):
                txt = str(seg.get("text", "")).strip()
                if txt:
                    start = float(seg.get("start", 0.0))
                    end = float(seg.get("end", start + 5.0))
                    segs.append({"text": txt, "start": start, "duration": max(2.0, end - start)})
            if segs:
                return segs
            if wdata.get("text"):
                return [{"text": wdata["text"], "start": 0.0, "duration": 30.0}]

    raise LinkExtractionError("AI 語音轉錄未能產生有效逐字稿，請確認 API 金鑰額度或改上傳文字檔。")


async def extract_youtube_content(
    url: str,
    video_id: str,
    discipline_hint: str,
    prefs: dict[str, Any] | None = None,
) -> ExtractedWebContent:
    title = f"YouTube Video ({video_id})"
    author = ""
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            r = await client.get(
                "https://www.youtube.com/oembed",
                params={"url": f"https://www.youtube.com/watch?v={video_id}", "format": "json"},
            )
            if r.status_code == 200:
                meta = r.json()
                title = meta.get("title") or title
                author = meta.get("author_name") or ""
    except Exception:
        pass

    snippets: list[dict] = []
    try:
        snippets = await asyncio.to_thread(_fetch_yt_transcript_sync, video_id)
    except Exception:
        snippets = []

    if not snippets:
        snippets = await _transcribe_video_via_cloud_ai(url, prefs, is_youtube=True)

    blocks = _group_transcript_snippets(snippets)
    abstract = " ".join(b.content_md for b in blocks[:3])[:1600]
    return ExtractedWebContent(
        source_type="youtube",
        external_id=f"yt:{video_id}",
        source_url=url,
        title=title[:500],
        authors=[author] if author else [],
        abstract=abstract,
        venue="YouTube",
        primary_discipline=discipline_hint if discipline_hint != "Auto-detect" else "Video / Lecture",
        blocks=blocks,
    )


async def extract_bilibili_content(
    url: str,
    discipline_hint: str,
    prefs: dict[str, Any] | None = None,
) -> ExtractedWebContent:
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Referer": "https://www.bilibili.com/",
    }
    bvid = extract_bilibili_bvid(url)
    resolved_url = url
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True, headers=headers) as client:
        if not bvid:
            r_redir = await client.get(url)
            resolved_url = str(r_redir.url)
            bvid = extract_bilibili_bvid(resolved_url)
        if not bvid:
            raise LinkExtractionError("無法從此 Bilibili 連結辨識有效的 BV 影片編號。")

        view_resp = await client.get(
            "https://api.bilibili.com/x/web-interface/view",
            params={"bvid": bvid},
        )
        if view_resp.status_code != 200:
            raise LinkExtractionError(f"無法取得 Bilibili 影片資訊（HTTP {view_resp.status_code}）。")
        view_data = view_resp.json()
        if view_data.get("code") != 0 or not view_data.get("data"):
            raise LinkExtractionError(f"讀取 Bilibili 影片失敗：{view_data.get('message', '未知錯誤')}")

        vinfo = view_data["data"]
        title = vinfo.get("title") or f"Bilibili ({bvid})"
        author = (vinfo.get("owner") or {}).get("name") or ""
        desc = vinfo.get("desc") or ""
        cid = vinfo.get("cid")

        sub_resp = await client.get(
            "https://api.bilibili.com/x/player/v2",
            params={"bvid": bvid, "cid": cid},
        )
        sub_list = []
        if sub_resp.status_code == 200:
            sub_json = sub_resp.json()
            sub_list = ((sub_json.get("data") or {}).get("subtitle") or {}).get("subtitles") or []

        snippets: list[dict] = []
        if sub_list:
            sub_url = sub_list[0].get("subtitle_url", "")
            if sub_url.startswith("//"):
                sub_url = "https:" + sub_url
            sub_data_resp = await client.get(sub_url)
            sub_data_resp.raise_for_status()
            body_items = sub_data_resp.json().get("body") or []
            snippets = [
                {
                    "text": item.get("content", ""),
                    "start": float(item.get("from", 0.0)),
                    "duration": max(1.0, float(item.get("to", 0.0)) - float(item.get("from", 0.0))),
                }
                for item in body_items
            ]

    if not snippets:
        snippets = await _transcribe_video_via_cloud_ai(resolved_url, prefs, is_youtube=False)

    blocks = _group_transcript_snippets(snippets)
    abstract = desc or " ".join(b.content_md for b in blocks[:3])[:1500]
    return ExtractedWebContent(
        source_type="bilibili",
        external_id=f"bili:{bvid}",
        source_url=resolved_url,
        title=title[:500],
        authors=[author] if author else [],
        abstract=abstract[:2500],
        venue="Bilibili",
        primary_discipline=discipline_hint if discipline_hint != "Auto-detect" else "Video / Lecture",
        blocks=blocks,
    )


_BOT_BLOCK_MARKERS = (
    "just a moment...",
    "cf-browser-verification",
    "enable javascript and cookies to continue",
    "verify you are human",
    "attention required! | cloudflare",
    "access denied",
)

_ALLOWED_HTML_TAGS = {
    "article",
    "section",
    "div",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "p",
    "ul",
    "ol",
    "li",
    "pre",
    "code",
    "blockquote",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "img",
    "a",
    "strong",
    "em",
    "b",
    "i",
    "u",
    "figure",
    "figcaption",
    "hr",
    "br",
    "span",
    "sup",
    "sub",
}


def _sanitize_snapshot_html(container: Tag, base_url: str) -> str:
    """Produce a safe, rich HTML snapshot preserving images, tables, code blocks, and headings."""
    frag = BeautifulSoup(str(container), "html.parser")
    for bad in frag(["script", "style", "noscript", "svg", "nav", "footer", "aside", "form", "iframe", "object", "embed", "button", "input"]):
        bad.decompose()

    for tag in list(frag.find_all(True)):
        if tag.name not in _ALLOWED_HTML_TAGS:
            tag.unwrap()
            continue

        new_attrs: dict[str, str] = {}
        if tag.name == "a":
            href = (tag.get("href") or "").strip()
            if href and not href.lower().startswith("javascript:"):
                new_attrs["href"] = urljoin(base_url, href)
                new_attrs["target"] = "_blank"
                new_attrs["rel"] = "noopener noreferrer"
        elif tag.name == "img":
            src = (tag.get("src") or tag.get("data-src") or tag.get("data-original") or "").strip()
            if src and not src.lower().startswith("javascript:"):
                new_attrs["src"] = urljoin(base_url, src)
                if tag.get("alt"):
                    new_attrs["alt"] = str(tag.get("alt"))[:200]
            else:
                tag.decompose()
                continue
        elif tag.name in ("th", "td"):
            for span_attr in ("colspan", "rowspan"):
                if tag.get(span_attr):
                    new_attrs[span_attr] = str(tag.get(span_attr))

        tag.attrs = new_attrs

    return str(frag)[:150000]


def extract_html_content(html: str, url: str, discipline_hint: str) -> ExtractedWebContent:
    lower_sample = html[:6000].lower()
    if any(m in lower_sample for m in _BOT_BLOCK_MARKERS) and len(html) < 40000:
        raise LinkExtractionError(
            "此網頁受到反爬蟲或人機驗證（如 Cloudflare / CAPTCHA）保護，系統無法看見頁面正文。建議先用瀏覽器將網頁列印存成 PDF 後再上傳。"
        )

    soup = BeautifulSoup(html, "html.parser")

    og_title = soup.find("meta", attrs={"property": "og:title"})
    h1_tag = soup.find("h1")
    title = (
        (og_title.get("content") if og_title else None)
        or (h1_tag.get_text(" ", strip=True) if h1_tag else None)
        or (soup.title.get_text(" ", strip=True) if soup.title else None)
        or urlparse(url).netloc
    )
    title = re.sub(r"\s+", " ", str(title)).strip()

    meta_author = soup.find("meta", attrs={"name": "author"})
    author = meta_author.get("content", "").strip() if meta_author else ""
    meta_desc = soup.find("meta", attrs={"name": "description"}) or soup.find(
        "meta", attrs={"property": "og:description"}
    )
    desc = meta_desc.get("content", "").strip() if meta_desc else ""

    for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "aside", "form", "iframe"]):
        tag.decompose()

    container = soup.find("article") or soup.find("main") or soup.body or soup
    snapshot_html = _sanitize_snapshot_html(container, url)

    elements = container.find_all(["h1", "h2", "h3", "h4", "p", "li", "pre", "blockquote"])
    blocks: list[ExtractedBlock] = []
    current_section = "文章主體"
    seen_texts: set[str] = set()
    idx = 0

    for el in elements:
        if el.name == "p" and el.find_parent(["li", "blockquote"]):
            continue
        text = re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip()
        if len(text) < 20 and el.name not in ("h1", "h2", "h3", "h4"):
            continue
        if len(text) < 2 or text in seen_texts:
            continue
        seen_texts.add(text)

        if el.name in ("h1", "h2", "h3", "h4"):
            current_section = text[:180]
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
                page_number=1,
                bbox=None,
                content_md=text,
            )
        )
        idx += 1

    if sum(len(b.content_md) for b in blocks) < 150:
        raw_lines = [
            re.sub(r"\s+", " ", ln).strip()
            for ln in container.get_text("\n").splitlines()
        ]
        filtered = [ln for ln in raw_lines if len(ln) >= 35]
        if sum(len(ln) for ln in filtered) >= 150:
            blocks = [
                ExtractedBlock(
                    block_index=i,
                    block_type="paragraph",
                    section_path="網頁正文",
                    page_number=1,
                    bbox=None,
                    content_md=ln,
                )
                for i, ln in enumerate(filtered[:500])
            ]

    total_chars = sum(len(b.content_md) for b in blocks if b.block_type != "heading")
    if total_chars < 120:
        raise LinkExtractionError(
            "系統已開啟此網頁，但無法擷取足夠的正文內容（可能是需要 JavaScript 登入後才能顯示的動態頁面、純圖片內容或付費牆）。建議在瀏覽器將網頁「列印 → 另存為 PDF」後再拖曳上傳。"
        )

    abstract = desc or " ".join(
        b.content_md for b in blocks if b.block_type == "paragraph"
    )[:1500]
    host = urlparse(url).netloc
    return ExtractedWebContent(
        source_type="web_article",
        external_id=url[:128],
        source_url=url,
        title=title[:500],
        authors=[author] if author else [],
        abstract=abstract[:2500],
        venue=host,
        primary_discipline=discipline_hint if discipline_hint != "Auto-detect" else "Web Article",
        blocks=blocks,
        reader_snapshot_html=snapshot_html,
    )


def extract_plaintext_content(text: str, url: str, discipline_hint: str) -> ExtractedWebContent:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if sum(len(ln) for ln in lines) < 80:
        raise LinkExtractionError("此純文字連結幾乎沒有內容可供閱讀。")

    title = lines[0].lstrip("# ").strip()[:200] if lines else urlparse(url).netloc
    blocks: list[ExtractedBlock] = []
    current_sec = "正文"
    for idx, ln in enumerate(lines[:500]):
        if ln.startswith("#"):
            current_sec = ln.lstrip("# ").strip()[:180]
            btype = "heading"
        else:
            btype = "paragraph"
        blocks.append(
            ExtractedBlock(
                block_index=idx,
                block_type=btype,
                section_path=current_sec,
                page_number=1,
                bbox=None,
                content_md=ln.lstrip("# ").strip() if btype == "heading" else ln,
            )
        )
    return ExtractedWebContent(
        source_type="web_article",
        external_id=url[:128],
        source_url=url,
        title=title,
        authors=[],
        abstract=" ".join(b.content_md for b in blocks[:5])[:1500],
        venue=urlparse(url).netloc,
        primary_discipline=discipline_hint if discipline_hint != "Auto-detect" else "Web Article",
        blocks=blocks,
        reader_snapshot_html=None,
    )
