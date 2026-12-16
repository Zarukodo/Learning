import hashlib
import logging
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import quote

import httpx
from bs4 import BeautifulSoup

from app.core.config import settings
from app.services.collector.credibility import (
    extract_domain,
    is_domain_allowed,
    is_safe_public_url,
    normalize_canonical_url,
)
from app.services.collector.source_config import (
    get_active_rss_feeds,
    load_discovery_source_config,
)
from app.services.link_extractor import extract_html_content

logger = logging.getLogger(__name__)

_USER_AGENT = "LearningLibraryBot/1.0 (+https://github.com/learning-library; mailto:research@localhost)"


def _strip_markup(raw: str) -> str:
    if not raw:
        return ""
    if "<" in raw and ">" in raw:
        text = BeautifulSoup(raw, "html.parser").get_text(" ", strip=True)
    else:
        text = raw
    return re.sub(r"\s+", " ", text).strip()


async def fetch_crossref_works(
    query: str,
    discipline_label: str,
    *,
    pool_track: str = "horizon",
    per_page: int = 5,
    days_back: int | None = 730,
) -> list[dict[str, Any]]:
    filter_parts = ["has-abstract:true", "type:journal-article"]
    if days_back is not None and days_back > 0:
        since_date = (datetime.now(timezone.utc) - timedelta(days=days_back)).strftime("%Y-%m-%d")
        filter_parts.insert(0, f"from-pub-date:{since_date}")
    params: dict[str, Any] = {
        "query": query,
        "filter": ",".join(filter_parts),
        "rows": min(max(1, per_page), 15),
        "sort": "is-referenced-by-count",
        "order": "desc",
    }
    if settings.OPENALEX_API_EMAIL:
        params["mailto"] = settings.OPENALEX_API_EMAIL

    async with httpx.AsyncClient(
        timeout=15.0, follow_redirects=True, headers={"User-Agent": _USER_AGENT}
    ) as client:
        resp = await client.get("https://api.crossref.org/works", params=params)
        resp.raise_for_status()
        data = resp.json()

    if not isinstance(data, dict):
        return []
    msg = data.get("message")
    if not isinstance(msg, dict) or not isinstance(msg.get("items"), list):
        return []

    items: list[dict[str, Any]] = []
    for raw in msg["items"]:
        if not isinstance(raw, dict):
            continue
        doi = str(raw.get("DOI") or "").strip()
        titles = raw.get("title") or []
        title = _strip_markup(str(titles[0] if isinstance(titles, list) and titles else titles or ""))
        abstract = _strip_markup(str(raw.get("abstract") or ""))
        if not doi or not title or len(abstract) < 40:
            continue

        authors: list[str] = []
        for auth in (raw.get("author") or [])[:12]:
            if isinstance(auth, dict):
                full = f"{auth.get('given', '')} {auth.get('family', '')}".strip()
                if full:
                    authors.append(full)

        year = None
        issued = raw.get("issued") or raw.get("published-print") or raw.get("published-online") or {}
        date_parts = issued.get("date-parts") if isinstance(issued, dict) else None
        if isinstance(date_parts, list) and date_parts and isinstance(date_parts[0], list) and date_parts[0]:
            try:
                year = int(date_parts[0][0])
            except (TypeError, ValueError):
                year = None

        containers = raw.get("container-title") or []
        venue = (
            str(containers[0]).strip()
            if isinstance(containers, list) and containers
            else "Crossref"
        )
        subjects = raw.get("subject") or []
        disc = (
            str(subjects[0]).strip()
            if isinstance(subjects, list) and subjects
            else discipline_label
        )
        source_url = str(raw.get("URL") or f"https://doi.org/{doi}")

        pdf_url = None
        for lnk in raw.get("link") or []:
            if isinstance(lnk, dict) and "pdf" in str(lnk.get("content-type") or "").lower():
                pdf_url = str(lnk.get("URL") or "").strip() or None
                if pdf_url:
                    break

        items.append(
            {
                "source_type": "crossref",
                "external_id": f"crossref:{doi[:140]}",
                "doi": doi[:160],
                "source_url": source_url,
                "pdf_url": pdf_url,
                "title": title[:500],
                "authors": authors,
                "abstract": abstract,
                "published_year": year,
                "venue": venue[:250] or "Crossref",
                "primary_discipline": disc[:120] or discipline_label,
                "pool_track": pool_track,
                "citation_count": int(raw.get("is-referenced-by-count") or 0),
                "source_domain": extract_domain(source_url) or "doi.org",
            }
        )
    return items


async def fetch_europe_pmc_works(
    query: str,
    discipline_label: str,
    *,
    pool_track: str = "horizon",
    per_page: int = 5,
    days_back: int | None = 730,
) -> list[dict[str, Any]]:
    epmc_query = f"({query}) AND HAS_ABS:Y"
    if days_back is not None and days_back > 0:
        min_year = (datetime.now(timezone.utc) - timedelta(days=days_back)).year
        epmc_query += f" AND PUB_YEAR:[{min_year} TO 2030]"
    params = {
        "query": epmc_query,
        "format": "json",
        "resultType": "core",
        "pageSize": min(max(1, per_page), 15),
        "sort": "CITED desc",
    }
    async with httpx.AsyncClient(
        timeout=15.0, follow_redirects=True, headers={"User-Agent": _USER_AGENT}
    ) as client:
        resp = await client.get(
            "https://www.ebi.ac.uk/europepmc/webservices/rest/search", params=params
        )
        resp.raise_for_status()
        data = resp.json()

    if not isinstance(data, dict):
        return []
    result_list = data.get("resultList")
    if not isinstance(result_list, dict) or not isinstance(result_list.get("result"), list):
        return []

    items: list[dict[str, Any]] = []
    for raw in result_list["result"]:
        if not isinstance(raw, dict):
            continue
        eid = str(raw.get("id") or "").strip()
        src = str(raw.get("source") or "MED").strip()
        title = _strip_markup(str(raw.get("title") or ""))
        abstract = _strip_markup(str(raw.get("abstractText") or ""))
        if not eid or not title or len(abstract) < 40:
            continue

        authors: list[str] = []
        auth_list = (raw.get("authorList") or {}).get("author") or []
        for auth in auth_list[:12]:
            if isinstance(auth, dict):
                name = str(auth.get("fullName") or "").strip()
                if name:
                    authors.append(name)
        if not authors and raw.get("authorString"):
            authors = [a.strip() for a in str(raw["authorString"]).split(",")[:8] if a.strip()]

        doi = str(raw.get("doi") or "").strip() or None
        pmcid = str(raw.get("pmcid") or "").strip()
        is_oa = str(raw.get("isOpenAccess") or "").upper() == "Y"
        pdf_url = (
            f"https://europepmc.org/articles/{pmcid}?pdf=render" if pmcid and is_oa else None
        )
        source_url = f"https://europepmc.org/article/{src}/{eid}"

        year = None
        if raw.get("pubYear") and str(raw["pubYear"]).isdigit():
            year = int(raw["pubYear"])
        venue = str(raw.get("journalTitle") or "Europe PMC").strip()

        items.append(
            {
                "source_type": "europe_pmc",
                "external_id": f"epmc:{src}:{eid}"[:150],
                "doi": doi[:160] if doi else None,
                "source_url": source_url,
                "pdf_url": pdf_url,
                "title": title[:500],
                "authors": authors,
                "abstract": abstract,
                "published_year": year,
                "venue": venue[:250],
                "primary_discipline": discipline_label[:120],
                "pool_track": pool_track,
                "citation_count": int(raw.get("citedByCount") or 0),
                "source_domain": "europepmc.org",
            }
        )
    return items


async def fetch_semantic_scholar_works(
    query: str,
    discipline_label: str,
    *,
    pool_track: str = "core",
    per_page: int = 5,
    api_key: str = "",
    days_back: int | None = None,
) -> list[dict[str, Any]]:
    headers: dict[str, str] = {"User-Agent": _USER_AGENT}
    if api_key.strip():
        headers["x-api-key"] = api_key.strip()
    params: dict[str, Any] = {
        "query": query,
        "limit": min(max(1, per_page), 15),
        "fields": "paperId,title,abstract,year,authors,venue,citationCount,externalIds,openAccessPdf,url",
    }
    if days_back is not None and days_back > 0:
        min_year = (datetime.now(timezone.utc) - timedelta(days=days_back)).year
        params["year"] = f"{min_year}-"
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True, headers=headers) as client:
        resp = await client.get(
            "https://api.semanticscholar.org/graph/v1/paper/search", params=params
        )
        if resp.status_code in (403, 429):
            logger.info("Semantic Scholar rate limited (%s), skipping", resp.status_code)
            return []
        resp.raise_for_status()
        data = resp.json()

    if not isinstance(data, dict) or not isinstance(data.get("data"), list):
        return []

    items: list[dict[str, Any]] = []
    for raw in data["data"]:
        if not isinstance(raw, dict):
            continue
        pid = str(raw.get("paperId") or "").strip()
        title = _strip_markup(str(raw.get("title") or ""))
        abstract = _strip_markup(str(raw.get("abstract") or ""))
        if not pid or not title or len(abstract) < 40:
            continue

        authors = [
            str(a.get("name") or "").strip()
            for a in (raw.get("authors") or [])[:12]
            if isinstance(a, dict) and a.get("name")
        ]
        ext_ids = raw.get("externalIds") or {}
        doi = str(ext_ids.get("DOI") or "").strip() or None if isinstance(ext_ids, dict) else None
        oa_pdf = raw.get("openAccessPdf") or {}
        pdf_url = str(oa_pdf.get("url") or "").strip() or None if isinstance(oa_pdf, dict) else None
        source_url = str(raw.get("url") or f"https://www.semanticscholar.org/paper/{pid}")

        items.append(
            {
                "source_type": "semantic_scholar",
                "external_id": f"s2:{pid}"[:150],
                "doi": doi[:160] if doi else None,
                "source_url": source_url,
                "pdf_url": pdf_url,
                "title": title[:500],
                "authors": authors,
                "abstract": abstract,
                "published_year": int(raw["year"]) if isinstance(raw.get("year"), int) else None,
                "venue": str(raw.get("venue") or "Semantic Scholar")[:250],
                "primary_discipline": discipline_label[:120],
                "pool_track": pool_track,
                "citation_count": int(raw.get("citationCount") or 0),
                "source_domain": "semanticscholar.org",
            }
        )
    return items


async def fetch_doaj_articles(
    query: str,
    discipline_label: str,
    *,
    pool_track: str = "horizon",
    per_page: int = 5,
    days_back: int | None = None,
) -> list[dict[str, Any]]:
    encoded_q = quote(query.strip(), safe="")
    url = f"https://doaj.org/api/search/articles/{encoded_q}"
    params = {"pageSize": min(max(1, per_page), 15)}
    min_year = (
        (datetime.now(timezone.utc) - timedelta(days=days_back)).year
        if days_back is not None and days_back > 0
        else None
    )
    async with httpx.AsyncClient(
        timeout=15.0, follow_redirects=True, headers={"User-Agent": _USER_AGENT}
    ) as client:
        resp = await client.get(url, params=params)
        resp.raise_for_status()
        data = resp.json()

    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        return []

    items: list[dict[str, Any]] = []
    for raw in data["results"]:
        if not isinstance(raw, dict):
            continue
        bib = raw.get("bibjson")
        if not isinstance(bib, dict):
            # Guard against unrelated mocked API shapes such as OpenAlex `results`
            continue
        item_id = str(raw.get("id") or "").strip()
        title = _strip_markup(str(bib.get("title") or ""))
        abstract = _strip_markup(str(bib.get("abstract") or ""))
        if not item_id or not title or len(abstract) < 40:
            continue

        authors = [
            str(a.get("name") or "").strip()
            for a in (bib.get("author") or [])[:12]
            if isinstance(a, dict) and a.get("name")
        ]
        doi = None
        for ident in bib.get("identifier") or []:
            if isinstance(ident, dict) and str(ident.get("type") or "").lower() == "doi":
                doi = str(ident.get("id") or "").strip() or None
                break

        fulltext_url = None
        pdf_url = None
        for lnk in bib.get("link") or []:
            if not isinstance(lnk, dict):
                continue
            u = str(lnk.get("url") or "").strip()
            if not u:
                continue
            if not fulltext_url:
                fulltext_url = u
            if "pdf" in str(lnk.get("contentType") or "").lower() or u.lower().endswith(".pdf"):
                pdf_url = u

        source_url = fulltext_url or (f"https://doi.org/{doi}" if doi else f"https://doaj.org/article/{item_id}")
        year = None
        if bib.get("year") and str(bib["year"]).isdigit():
            year = int(bib["year"])
        if min_year is not None and year is not None and year < min_year:
            continue
        venue = str(((bib.get("journal") or {}).get("title")) or "DOAJ").strip()
        subjects = bib.get("subject") or []
        disc = (
            str(subjects[0].get("term") or discipline_label)
            if isinstance(subjects, list) and subjects and isinstance(subjects[0], dict)
            else discipline_label
        )

        items.append(
            {
                "source_type": "doaj",
                "external_id": f"doaj:{item_id}"[:150],
                "doi": doi[:160] if doi else None,
                "source_url": source_url,
                "pdf_url": pdf_url,
                "title": title[:500],
                "authors": authors,
                "abstract": abstract,
                "published_year": year,
                "venue": venue[:250],
                "primary_discipline": disc[:120],
                "pool_track": pool_track,
                "citation_count": 0,
                "source_domain": extract_domain(source_url) or "doaj.org",
            }
        )
    return items


async def fetch_wikipedia_articles(
    query: str,
    discipline_label: str,
    *,
    pool_track: str = "horizon",
    per_page: int = 3,
) -> list[dict[str, Any]]:
    params = {
        "action": "query",
        "generator": "search",
        "gsrsearch": query,
        "gsrlimit": min(max(1, per_page), 6),
        "prop": "extracts|info",
        "exintro": 1,
        "explaintext": 1,
        "inprop": "url",
        "format": "json",
    }
    async with httpx.AsyncClient(
        timeout=15.0, follow_redirects=True, headers={"User-Agent": _USER_AGENT}
    ) as client:
        resp = await client.get("https://en.wikipedia.org/w/api.php", params=params)
        resp.raise_for_status()
        data = resp.json()

    if not isinstance(data, dict):
        return []
    query_obj = data.get("query")
    if not isinstance(query_obj, dict) or not isinstance(query_obj.get("pages"), dict):
        return []

    items: list[dict[str, Any]] = []
    for page_key, page in query_obj["pages"].items():
        if not isinstance(page, dict):
            continue
        pageid = page.get("pageid") or page_key
        title = _strip_markup(str(page.get("title") or ""))
        extract = _strip_markup(str(page.get("extract") or ""))
        if not title or len(extract) < 120:
            continue
        if (
            "(disambiguation)" in title.lower()
            or "may refer to:" in extract[:200].lower()
            or "may refer to " in extract[:80].lower()
        ):
            continue

        source_url = str(
            page.get("fullurl") or f"https://en.wikipedia.org/wiki/{quote(title.replace(' ', '_'))}"
        )
        items.append(
            {
                "source_type": "wikipedia",
                "external_id": f"wiki:en:{pageid}"[:150],
                "doi": None,
                "source_url": source_url,
                "pdf_url": None,
                "title": title[:500],
                "authors": ["Wikipedia Contributors"],
                "abstract": extract[:3000],
                "published_year": datetime.now(timezone.utc).year,
                "venue": "Wikipedia",
                "primary_discipline": discipline_label[:120],
                "pool_track": pool_track,
                "citation_count": 0,
                "source_domain": "en.wikipedia.org",
            }
        )
    return items


def _find_child_text(el: ET.Element, *local_names: str) -> str:
    target = set(local_names)
    for child in list(el):
        lname = child.tag.rsplit("}", 1)[-1]
        if lname in target and (child.text or "").strip():
            return (child.text or "").strip()
    return ""


def _parse_year_hint(raw_date: str) -> int | None:
    m = re.search(r"(19|20)\d{2}", raw_date or "")
    return int(m.group(0)) if m else None


def _parse_published_dt(raw_date: str) -> datetime | None:
    s = (raw_date or "").strip()
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        pass
    try:
        dt = parsedate_to_datetime(s)
        if dt is not None:
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)
    except Exception:
        pass
    return None


def parse_rss_or_atom_xml(xml_text: str, feed_meta: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse RSS 2.0 or Atom XML safely using stdlib ElementTree and BeautifulSoup."""
    raw_xml = (xml_text or "").strip()
    if not raw_xml or "<" not in raw_xml:
        return []
    try:
        root = ET.fromstring(raw_xml)
    except ET.ParseError:
        return []

    root_tag = root.tag.rsplit("}", 1)[-1].lower()
    if root_tag not in ("rss", "feed", "rdf"):
        return []

    entries: list[ET.Element] = []
    if root_tag == "feed":
        entries = [el for el in list(root) if el.tag.rsplit("}", 1)[-1].lower() == "entry"]
    elif root_tag == "rss":
        channel = next(
            (el for el in list(root) if el.tag.rsplit("}", 1)[-1].lower() == "channel"),
            None,
        )
        if channel is not None:
            entries = [
                el for el in list(channel) if el.tag.rsplit("}", 1)[-1].lower() == "item"
            ]
    else:
        entries = [el for el in list(root) if el.tag.rsplit("}", 1)[-1].lower() == "item"]

    feed_name = str(feed_meta.get("name") or "RSS Feed")
    feed_disc = str(feed_meta.get("discipline") or "General")
    is_custom = bool(feed_meta.get("is_custom"))
    items: list[dict[str, Any]] = []

    for entry in entries[:25]:
        title = _strip_markup(_find_child_text(entry, "title"))
        link = _find_child_text(entry, "link")
        if not link:
            for child in list(entry):
                if child.tag.rsplit("}", 1)[-1].lower() == "link":
                    rel = (child.attrib.get("rel") or "alternate").lower()
                    href = (child.attrib.get("href") or "").strip()
                    if href and rel in ("alternate", ""):
                        link = href
                        break
        if not link or not is_safe_public_url(link):
            continue

        desc_raw = _find_child_text(entry, "encoded", "content", "summary", "description")
        abstract = _strip_markup(desc_raw)
        if not title or len(abstract) < 60:
            continue

        author_txt = _find_child_text(entry, "creator", "author")
        if not author_txt:
            for child in list(entry):
                if child.tag.rsplit("}", 1)[-1].lower() == "author":
                    author_txt = _find_child_text(child, "name") or (child.text or "").strip()
                    if author_txt:
                        break
        authors = [author_txt] if author_txt else []

        pub_raw = _find_child_text(entry, "pubDate", "published", "updated", "date")
        pub_dt = _parse_published_dt(pub_raw)
        year = pub_dt.year if pub_dt else _parse_year_hint(pub_raw)
        canon = normalize_canonical_url(link)
        ext_hash = hashlib.sha1(canon.encode("utf-8")).hexdigest()[:24]

        items.append(
            {
                "source_type": "rss",
                "external_id": f"rss:{ext_hash}",
                "doi": None,
                "source_url": canon,
                "pdf_url": None,
                "title": title[:500],
                "authors": authors,
                "abstract": abstract[:3000],
                "published_year": year,
                "venue": feed_name[:250],
                "primary_discipline": feed_disc[:120],
                "pool_track": "horizon",
                "citation_count": 0,
                "source_domain": extract_domain(canon) or str(feed_meta.get("domain") or ""),
                "_is_custom_rss": is_custom,
                "_published_iso": pub_dt.isoformat() if pub_dt else "",
            }
        )
    return items


async def fetch_rss_feed_entries(
    feeds: list[dict[str, Any]],
    keywords: list[str],
    *,
    pool_track: str = "horizon",
    max_items: int = 6,
    days_back: int | None = None,
) -> list[dict[str, Any]]:
    if not feeds:
        return []
    cutoff_dt = (
        datetime.now(timezone.utc) - timedelta(days=days_back)
        if days_back is not None and days_back > 0
        else None
    )
    kw_tokens = {
        tok.lower()
        for kw in keywords
        for tok in re.findall(r"[a-zA-Z0-9\u4e00-\u9fff]{2,}", kw or "")
    }
    collected: list[tuple[float, dict[str, Any]]] = []

    async with httpx.AsyncClient(
        timeout=12.0, follow_redirects=True, headers={"User-Agent": _USER_AGENT}
    ) as client:
        for feed in feeds:
            feed_url = str(feed.get("url") or "").strip()
            if not is_safe_public_url(feed_url):
                continue
            try:
                resp = await client.get(feed_url)
                resp.raise_for_status()
                parsed = parse_rss_or_atom_xml(resp.text, feed)
            except Exception as exc:
                logger.debug("RSS fetch failed (%s): %s", feed.get("id") or feed_url, exc)
                continue

            for idx, item in enumerate(parsed):
                pub_iso = str(item.pop("_published_iso", "") or "")
                if cutoff_dt is not None:
                    if pub_iso:
                        pdt = _parse_published_dt(pub_iso)
                        if pdt is not None and pdt < cutoff_dt:
                            continue
                    elif item.get("published_year") and int(item["published_year"]) < cutoff_dt.year:
                        continue
                item["pool_track"] = pool_track
                txt_toks = set(
                    re.findall(
                        r"[a-zA-Z0-9\u4e00-\u9fff]{2,}",
                        f"{item['title']} {item['abstract']} {item['primary_discipline']}".lower(),
                    )
                )
                overlap = len(kw_tokens & txt_toks) if kw_tokens else 0
                score = overlap * 2.0 + max(0.0, 1.0 - idx * 0.05)
                collected.append((score, item))

    collected.sort(key=lambda pair: -pair[0])
    out: list[dict[str, Any]] = []
    seen_ext: set[str] = set()
    for _, item in collected:
        if item["external_id"] in seen_ext:
            continue
        seen_ext.add(item["external_id"])
        out.append(item)
        if len(out) >= max_items:
            break
    return out


async def fetch_credible_web_search(
    query: str,
    discipline_label: str,
    *,
    pool_track: str = "horizon",
    per_page: int = 4,
    search_cfg: dict[str, Any] | None = None,
    full_cfg: dict[str, Any] | None = None,
    days_back: int | None = None,
) -> list[dict[str, Any]]:
    cfg = full_cfg or load_discovery_source_config()
    ws = search_cfg or cfg.get("web_search") or {}
    provider = str(ws.get("provider") or "none").strip().lower()
    if provider == "none":
        return []

    raw_hits: list[dict[str, str]] = []
    async with httpx.AsyncClient(
        timeout=15.0, follow_redirects=True, headers={"User-Agent": _USER_AGENT}
    ) as client:
        if provider == "searxng":
            base_url = str(ws.get("searxng_base_url") or "").strip().rstrip("/")
            if not base_url or not is_safe_public_url(base_url, allow_local=True):
                return []
            sx_params: dict[str, Any] = {"q": query, "format": "json", "language": "en"}
            if days_back is not None and 0 < days_back <= 366:
                sx_params["time_range"] = (
                    "week" if days_back <= 7 else ("month" if days_back <= 31 else "year")
                )
            resp = await client.get(
                f"{base_url}/search",
                params=sx_params,
            )
            resp.raise_for_status()
            data = resp.json()
            if isinstance(data, dict) and isinstance(data.get("results"), list):
                for r in data["results"]:
                    if isinstance(r, dict) and r.get("url") and not r.get("abstract_inverted_index"):
                        raw_hits.append(
                            {
                                "url": str(r.get("url") or ""),
                                "title": str(r.get("title") or ""),
                                "snippet": str(r.get("content") or r.get("snippet") or ""),
                            }
                        )
        elif provider == "brave":
            api_key = str(ws.get("api_key") or "").strip()
            if not api_key:
                return []
            br_params: dict[str, Any] = {"q": query, "count": min(max(1, per_page), 10)}
            if days_back is not None and 0 < days_back <= 366:
                br_params["freshness"] = (
                    "pw" if days_back <= 7 else ("pm" if days_back <= 31 else "py")
                )
            resp = await client.get(
                "https://api.search.brave.com/res/v1/web/search",
                headers={"X-Subscription-Token": api_key, "Accept": "application/json"},
                params=br_params,
            )
            resp.raise_for_status()
            data = resp.json()
            web_results = ((data.get("web") or {}).get("results") or []) if isinstance(data, dict) else []
            for r in web_results:
                if isinstance(r, dict) and r.get("url"):
                    raw_hits.append(
                        {
                            "url": str(r.get("url") or ""),
                            "title": str(r.get("title") or ""),
                            "snippet": str(r.get("description") or ""),
                        }
                    )
        elif provider == "tavily":
            api_key = str(ws.get("api_key") or "").strip()
            if not api_key:
                return []
            tavily_body: dict[str, Any] = {
                "api_key": api_key,
                "query": query,
                "max_results": min(max(1, per_page), 10),
                "include_raw_content": False,
            }
            if days_back is not None and 1 <= days_back <= 365:
                tavily_body["days"] = int(days_back)
            resp = await client.post(
                "https://api.tavily.com/search",
                json=tavily_body,
            )
            resp.raise_for_status()
            data = resp.json()
            if isinstance(data, dict) and isinstance(data.get("results"), list):
                for r in data["results"]:
                    if isinstance(r, dict) and r.get("url"):
                        raw_hits.append(
                            {
                                "url": str(r.get("url") or ""),
                                "title": str(r.get("title") or ""),
                                "snippet": str(r.get("content") or ""),
                            }
                        )
        elif provider == "serper":
            api_key = str(ws.get("api_key") or "").strip()
            if not api_key:
                return []
            serper_body: dict[str, Any] = {"q": query, "num": min(max(1, per_page), 10)}
            if days_back is not None and 0 < days_back <= 366:
                serper_body["tbs"] = (
                    "qdr:w" if days_back <= 7 else ("qdr:m" if days_back <= 31 else "qdr:y")
                )
            resp = await client.post(
                "https://google.serper.dev/search",
                headers={"X-API-KEY": api_key, "Content-Type": "application/json"},
                json=serper_body,
            )
            resp.raise_for_status()
            data = resp.json()
            if isinstance(data, dict) and isinstance(data.get("organic"), list):
                for r in data["organic"]:
                    if isinstance(r, dict) and r.get("link"):
                        raw_hits.append(
                            {
                                "url": str(r.get("link") or ""),
                                "title": str(r.get("title") or ""),
                                "snippet": str(r.get("snippet") or ""),
                            }
                        )
        else:
            return []

        require_trusted = bool(ws.get("trusted_domains_only", True))
        items: list[dict[str, Any]] = []
        enriched_fetches = 0

        for hit in raw_hits:
            if len(items) >= per_page:
                break
            url = hit["url"].strip()
            if not is_safe_public_url(url):
                continue
            domain = extract_domain(url)
            allowed, _ = is_domain_allowed(domain, cfg, require_trusted=require_trusted)
            if not allowed:
                continue

            title = _strip_markup(hit["title"])
            abstract = _strip_markup(hit["snippet"])
            authors: list[str] = []

            if len(abstract) < 160 and enriched_fetches < 2:
                enriched_fetches += 1
                try:
                    page_resp = await client.get(url, timeout=10.0)
                    ctype = str(page_resp.headers.get("content-type") or "").lower()
                    if page_resp.status_code == 200 and ("html" in ctype or not ctype):
                        extracted = extract_html_content(page_resp.text, url, discipline_label)
                        title = extracted.title or title
                        abstract = extracted.abstract or abstract
                        authors = extracted.authors
                except Exception:
                    pass

            if not title or len(abstract) < 60:
                continue

            canon = normalize_canonical_url(url)
            ext_hash = hashlib.sha1(canon.encode("utf-8")).hexdigest()[:24]
            items.append(
                {
                    "source_type": "web_search",
                    "external_id": f"web:{ext_hash}",
                    "doi": None,
                    "source_url": canon,
                    "pdf_url": None,
                    "title": title[:500],
                    "authors": authors,
                    "abstract": abstract[:3000],
                    "published_year": None,
                    "venue": domain or "Web",
                    "primary_discipline": discipline_label[:120],
                    "pool_track": pool_track,
                    "citation_count": 0,
                    "source_domain": domain,
                }
            )

    return items


async def test_discovery_source(
    *,
    connector_id: str | None = None,
    rss_url: str | None = None,
    query: str = "complex systems",
    cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run a single lightweight probe against a configured connector, RSS URL, or web search."""
    effective_cfg = cfg or load_discovery_source_config()
    q = (query or "complex systems").strip() or "complex systems"
    started = time.perf_counter()

    if rss_url:
        target_url = rss_url.strip()
        if not is_safe_public_url(target_url):
            return {
                "ok": False,
                "connector": "rss",
                "count": 0,
                "sample_titles": [],
                "latency_ms": 0,
                "message": "RSS 網址格式不正確或指向非公開網路位置。",
            }
        try:
            items = await fetch_rss_feed_entries(
                [{"id": "test", "name": extract_domain(target_url) or "RSS", "url": target_url, "discipline": "Test"}],
                [q],
                max_items=3,
            )
            ms = int((time.perf_counter() - started) * 1000)
            return {
                "ok": len(items) > 0,
                "connector": "rss",
                "count": len(items),
                "sample_titles": [it["title"] for it in items[:3]],
                "latency_ms": ms,
                "message": (
                    f"成功讀取 RSS，取得 {len(items)} 篇可用文章。"
                    if items
                    else "已連線至 RSS 來源，但未取得符合摘要長度條件的文章。"
                ),
            }
        except Exception as exc:
            ms = int((time.perf_counter() - started) * 1000)
            return {
                "ok": False,
                "connector": "rss",
                "count": 0,
                "sample_titles": [],
                "latency_ms": ms,
                "message": f"RSS 測試失敗：{exc}",
            }

    cid = (connector_id or "openalex").strip().lower()
    time_range_days = int(effective_cfg.get("time_range_days", 730))
    days_back = None if time_range_days <= 0 else time_range_days
    try:
        items: list[dict[str, Any]]
        if cid == "openalex":
            from app.services.collector.collector_service import fetch_openalex_works

            items = await fetch_openalex_works(q, "Test", per_page=3, days_back=days_back)
        elif cid == "arxiv":
            from app.services.collector.collector_service import fetch_arxiv_recent

            items = await fetch_arxiv_recent(q, discipline_label="Test", max_results=3, days_back=days_back)
        elif cid == "crossref":
            items = await fetch_crossref_works(q, "Test", per_page=3, days_back=days_back)
        elif cid == "europe_pmc":
            items = await fetch_europe_pmc_works(q, "Test", per_page=3, days_back=days_back)
        elif cid == "semantic_scholar":
            items = await fetch_semantic_scholar_works(
                q,
                "Test",
                per_page=3,
                api_key=str(effective_cfg.get("semantic_scholar_api_key") or ""),
                days_back=days_back,
            )
        elif cid == "doaj":
            items = await fetch_doaj_articles(q, "Test", per_page=3, days_back=days_back)
        elif cid == "wikipedia":
            items = await fetch_wikipedia_articles(q, "Test", per_page=3)
        elif cid == "curated_rss":
            active_feeds = get_active_rss_feeds(effective_cfg)
            items = await fetch_rss_feed_entries(
                active_feeds[:2], [q], max_items=3, days_back=days_back
            )
        elif cid == "web_search":
            ws_cfg = effective_cfg.get("web_search") or {}
            if ws_cfg.get("provider", "none") == "none":
                return {
                    "ok": False,
                    "connector": cid,
                    "count": 0,
                    "sample_titles": [],
                    "latency_ms": 0,
                    "message": "尚未選擇全網搜尋引擎（SearXNG / Brave / Tavily / Serper）。",
                }
            items = await fetch_credible_web_search(
                q,
                "Test",
                per_page=3,
                search_cfg=ws_cfg,
                full_cfg=effective_cfg,
                days_back=days_back,
            )
        else:
            return {
                "ok": False,
                "connector": cid,
                "count": 0,
                "sample_titles": [],
                "latency_ms": 0,
                "message": f"不支援的連接器識別碼：{cid}",
            }

        ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": len(items) > 0,
            "connector": cid,
            "count": len(items),
            "sample_titles": [it["title"] for it in items[:3]],
            "latency_ms": ms,
            "message": (
                f"連線測試成功（{cid}），取得 {len(items)} 筆資料（{ms}ms）。"
                if items
                else f"已連線（{cid}），但本次測試關鍵字無回傳有效結果。"
            ),
        }
    except Exception as exc:
        ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "connector": cid,
            "count": 0,
            "sample_titles": [],
            "latency_ms": ms,
            "message": f"測試失敗（{cid}）：{exc}",
        }
