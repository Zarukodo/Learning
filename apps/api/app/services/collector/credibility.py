import ipaddress
import math
import re
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

DEFAULT_BLOCKED_DOMAINS: frozenset[str] = frozenset(
    {
        "pinterest.com",
        "tiktok.com",
        "facebook.com",
        "instagram.com",
        "x.com",
        "twitter.com",
        "quora.com",
        "reddit.com",
        "brainly.com",
        "chegg.com",
        "coursehero.com",
        "scribd.com",
        "slideshare.net",
        "wattpad.com",
        "buzzfeed.com",
    }
)

TRUSTED_DOMAINS: frozenset[str] = frozenset(
    {
        "nature.com",
        "science.org",
        "sciencemag.org",
        "ieee.org",
        "spectrum.ieee.org",
        "acm.org",
        "springer.com",
        "wiley.com",
        "sciencedirect.com",
        "plos.org",
        "pnas.org",
        "cell.com",
        "thelancet.com",
        "nejm.org",
        "bmj.com",
        "nih.gov",
        "ncbi.nlm.nih.gov",
        "europepmc.org",
        "arxiv.org",
        "biorxiv.org",
        "medrxiv.org",
        "ssrn.com",
        "nber.org",
        "brookings.edu",
        "mit.edu",
        "stanford.edu",
        "harvard.edu",
        "ox.ac.uk",
        "cam.ac.uk",
        "wikipedia.org",
        "en.wikipedia.org",
        "quantamagazine.org",
        "technologyreview.com",
        "aeon.co",
        "sciencedaily.com",
        "research.google",
        "deepmind.google",
        "openai.com",
        "anthropic.com",
        "blog.cloudflare.com",
        "martinfowler.com",
        "stripe.com",
        "distill.pub",
        "lilianweng.github.io",
        "ourworldindata.org",
        "who.int",
        "oecd.org",
        "worldbank.org",
    }
)

TRUSTED_TLD_SUFFIXES: tuple[str, ...] = (
    ".edu",
    ".gov",
    ".ac.uk",
    ".ac.jp",
    ".edu.tw",
    ".edu.cn",
    ".edu.au",
    ".edu.sg",
    ".gov.uk",
    ".gov.tw",
)

_HIGH_REPUTATION_RSS_DOMAINS: frozenset[str] = frozenset(
    {
        "biorxiv.org",
        "medrxiv.org",
        "nber.org",
        "nature.com",
        "science.org",
    }
)

BOT_OR_PAYWALL_MARKERS: tuple[str, ...] = (
    "just a moment...",
    "cf-browser-verification",
    "verify you are human",
    "enable javascript and cookies",
    "subscribe to continue reading",
    "access denied",
    "403 forbidden",
)

_ACADEMIC_SOURCES = frozenset({"openalex", "crossref", "europe_pmc", "semantic_scholar", "doaj"})
_PREPRINT_OR_ENCYC_SOURCES = frozenset({"arxiv", "biorxiv", "wikipedia"})
_TRACKING_PARAM_PREFIXES = ("utm_", "fbclid", "gclid", "mc_", "spm", "ref")


def extract_domain(url: str) -> str:
    try:
        host = (urlparse(url.strip()).hostname or "").lower()
    except Exception:
        return ""
    if host.startswith("www."):
        host = host[4:]
    return host[:160]


def _matches_domain_set(domain: str, domain_set: set[str] | frozenset[str]) -> bool:
    if not domain:
        return False
    for entry in domain_set:
        e = entry.lower().lstrip(".")
        if domain == e or domain.endswith(f".{e}"):
            return True
    return False


def is_safe_public_url(url: str, *, allow_local: bool = False) -> bool:
    """Block non-HTTP schemes and private/loopback SSRF targets unless allow_local=True."""
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return False
    if allow_local:
        return True
    if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    except ValueError:
        pass
    return True


def is_domain_allowed(
    domain: str, cfg: dict[str, Any], *, require_trusted: bool = False
) -> tuple[bool, bool]:
    """Return (allowed, is_trusted_domain) evaluating blocklist and trusted allowlists."""
    ws_cfg = cfg.get("web_search") or {}
    user_blocked = {str(d).lower() for d in (ws_cfg.get("blocked_domains") or []) if d}
    if _matches_domain_set(domain, DEFAULT_BLOCKED_DOMAINS | user_blocked):
        return False, False

    extra_trusted = {str(d).lower() for d in (ws_cfg.get("extra_trusted_domains") or []) if d}
    is_trusted = (
        _matches_domain_set(domain, TRUSTED_DOMAINS | extra_trusted)
        or any(domain.endswith(suf) for suf in TRUSTED_TLD_SUFFIXES)
    )
    if require_trusted and not is_trusted:
        return False, False
    return True, is_trusted


def normalize_title_key(title: str) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", (title or "").lower())


def normalize_canonical_url(url: str) -> str:
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return url.strip()
    if not parsed.scheme or not parsed.netloc:
        return url.strip()
    filtered_q = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=False)
        if not any(k.lower().startswith(pref) for pref in _TRACKING_PARAM_PREFIXES)
    ]
    clean_path = parsed.path.rstrip("/") or "/"
    return urlunparse(
        (
            parsed.scheme.lower(),
            parsed.netloc.lower(),
            clean_path,
            "",
            urlencode(filtered_q),
            "",
        )
    )


def evaluate_and_filter_candidate(
    item: dict[str, Any], cfg: dict[str, Any]
) -> dict[str, Any] | None:
    """Run Credibility Gatekeeper checks and assign category, tier, score, and domain."""
    title = re.sub(r"\s+", " ", str(item.get("title") or "")).strip()
    abstract = re.sub(r"\s+", " ", str(item.get("abstract") or "")).strip()
    source_type = str(item.get("source_type") or "openalex").strip().lower()
    source_url = str(item.get("source_url") or "").strip()

    if len(title) < 8:
        return None

    combined_lower = f"{title}\n{abstract}".lower()
    if any(marker in combined_lower for marker in BOT_OR_PAYWALL_MARKERS):
        return None

    domain = str(item.get("source_domain") or "").strip().lower() or extract_domain(source_url)
    if source_url and not is_safe_public_url(source_url):
        return None

    if source_type in _ACADEMIC_SOURCES:
        category = "academic_api"
        min_abs = 40
    elif source_type in _PREPRINT_OR_ENCYC_SOURCES:
        category = "preprint_encyclopedia"
        min_abs = 40
    elif source_type == "rss":
        category = "curated_rss"
        min_abs = 60
    else:
        category = "web_search"
        min_abs = 60

    if len(abstract) < min_abs:
        return None

    ws_cfg = cfg.get("web_search") or {}
    require_trusted = category == "web_search" and bool(ws_cfg.get("trusted_domains_only", True))
    allowed, is_trusted_domain = is_domain_allowed(
        domain, cfg, require_trusted=require_trusted
    )
    if not allowed:
        return None

    citations = max(0, int(item.get("citation_count") or 0))
    has_doi = bool(item.get("doi"))
    has_author = bool(item.get("authors"))
    has_year = bool(item.get("published_year"))

    if category == "academic_api":
        tier = 1
        score = min(0.99, 0.90 + min(0.08, math.log1p(citations) * 0.015) + (0.01 if has_doi else 0.0))
    elif category == "preprint_encyclopedia":
        tier = 2
        if source_type == "wikipedia" or any(domain.endswith(s) for s in TRUSTED_TLD_SUFFIXES):
            score = 0.85
        else:
            score = min(0.88, 0.82 + min(0.05, math.log1p(citations) * 0.012))
    elif category == "curated_rss":
        is_custom = bool(item.get("_is_custom_rss"))
        if any(domain.endswith(s) for s in TRUSTED_TLD_SUFFIXES) or _matches_domain_set(
            domain, _HIGH_REPUTATION_RSS_DOMAINS
        ):
            tier = 2
            score = 0.82
        else:
            tier = 3
            score = 0.72 if is_custom and not is_trusted_domain else 0.78
    else:
        # web_search
        if any(domain.endswith(s) for s in TRUSTED_TLD_SUFFIXES):
            tier = 2
            score = 0.80
        elif is_trusted_domain:
            tier = 3
            score = 0.75
        else:
            tier = 4
            score = 0.62
            if has_author and has_year and len(abstract) >= 200:
                score = 0.70

    min_tier = int(cfg.get("min_credibility_tier", 4))
    if tier > min_tier:
        return None

    enriched = dict(item)
    enriched.pop("_is_custom_rss", None)
    enriched["title"] = title[:500]
    enriched["abstract"] = abstract
    enriched["source_category"] = category
    enriched["credibility_tier"] = tier
    enriched["credibility_score"] = round(score, 3)
    enriched["source_domain"] = domain[:160]
    return enriched
