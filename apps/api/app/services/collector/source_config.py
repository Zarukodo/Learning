import json
import uuid
from copy import deepcopy
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.core.config import settings
from app.core.storage import storage_backend

RIGHT_BOOKSHELF_MAX_CAPACITY = 18_000

BUILTIN_RSS_FEEDS: list[dict[str, str]] = [
    {
        "id": "quanta",
        "name": "Quanta Magazine",
        "url": "https://api.quantamagazine.org/feed/",
        "discipline": "Mathematics & Fundamental Science",
        "category_label": "science_magazine",
        "domain": "quantamagazine.org",
    },
    {
        "id": "mit_tech_review",
        "name": "MIT Technology Review",
        "url": "https://www.technologyreview.com/feed/",
        "discipline": "Emerging Technology & Computing",
        "category_label": "science_magazine",
        "domain": "technologyreview.com",
    },
    {
        "id": "aeon",
        "name": "Aeon Essays",
        "url": "https://aeon.co/feed.rss",
        "discipline": "Philosophy, Humanities & Ideas",
        "category_label": "science_magazine",
        "domain": "aeon.co",
    },
    {
        "id": "nature_news",
        "name": "Nature News",
        "url": "https://www.nature.com/nature.rss",
        "discipline": "Multidisciplinary Science",
        "category_label": "science_magazine",
        "domain": "nature.com",
    },
    {
        "id": "sciencedaily",
        "name": "ScienceDaily Top Science",
        "url": "https://www.sciencedaily.com/rss/top/science.xml",
        "discipline": "General Science",
        "category_label": "science_magazine",
        "domain": "sciencedaily.com",
    },
    {
        "id": "ieee_spectrum",
        "name": "IEEE Spectrum",
        "url": "https://spectrum.ieee.org/feeds/feed.rss",
        "discipline": "Engineering & Technology",
        "category_label": "engineering_magazine",
        "domain": "spectrum.ieee.org",
    },
    {
        "id": "google_research",
        "name": "Google Research Blog",
        "url": "https://research.google/blog/rss/",
        "discipline": "AI & Computer Science",
        "category_label": "research_lab",
        "domain": "research.google",
    },
    {
        "id": "deepmind",
        "name": "Google DeepMind Blog",
        "url": "https://deepmind.google/blog/rss.xml",
        "discipline": "AI & Scientific Discovery",
        "category_label": "research_lab",
        "domain": "deepmind.google",
    },
    {
        "id": "openai_news",
        "name": "OpenAI News",
        "url": "https://openai.com/news/rss.xml",
        "discipline": "AI Systems & Safety",
        "category_label": "research_lab",
        "domain": "openai.com",
    },
    {
        "id": "cloudflare_blog",
        "name": "Cloudflare Blog",
        "url": "https://blog.cloudflare.com/rss/",
        "discipline": "Distributed Systems & Networking",
        "category_label": "engineering_blog",
        "domain": "blog.cloudflare.com",
    },
    {
        "id": "martinfowler",
        "name": "Martin Fowler",
        "url": "https://martinfowler.com/feed.atom",
        "discipline": "Software Architecture",
        "category_label": "engineering_blog",
        "domain": "martinfowler.com",
    },
    {
        "id": "stripe_eng",
        "name": "Stripe Blog",
        "url": "https://stripe.com/blog/feed.rss",
        "discipline": "Systems & Product Engineering",
        "category_label": "engineering_blog",
        "domain": "stripe.com",
    },
    {
        "id": "biorxiv",
        "name": "bioRxiv",
        "url": "https://connect.biorxiv.org/biorxiv_xml.php?subject=all",
        "discipline": "Biology & Life Sciences",
        "category_label": "preprint_feed",
        "domain": "biorxiv.org",
    },
    {
        "id": "nber",
        "name": "NBER Working Papers",
        "url": "https://www.nber.org/rss/new.xml",
        "discipline": "Economics & Social Policy",
        "category_label": "institution_feed",
        "domain": "nber.org",
    },
]

_DEFAULT_CATEGORIES: dict[str, bool] = {
    "academic_api": True,
    "preprint_encyclopedia": True,
    "curated_rss": True,
    "web_search": False,
}

_DEFAULT_CONNECTORS: dict[str, bool] = {
    "openalex": True,
    "crossref": True,
    "europe_pmc": True,
    "semantic_scholar": True,
    "doaj": True,
    "arxiv": True,
    "wikipedia": True,
}

_VALID_SEARCH_PROVIDERS = ("none", "searxng", "brave", "tavily", "serper")


def get_discovery_sources_path() -> Path:
    data_dir = storage_backend.base_path.parent
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir / "discovery_sources.json"


def _is_valid_http_url(url: str) -> bool:
    try:
        parsed = urlparse(url.strip())
        return parsed.scheme in ("http", "https") and bool(parsed.netloc)
    except Exception:
        return False


def _default_config() -> dict[str, Any]:
    env_provider = str(settings.WEB_SEARCH_PROVIDER or "").strip().lower()
    if env_provider not in _VALID_SEARCH_PROVIDERS:
        env_provider = "none"
    env_searxng = str(settings.SEARXNG_BASE_URL or "").strip()
    env_search_key = str(settings.WEB_SEARCH_API_KEY or "").strip()

    if env_provider == "none":
        if env_searxng:
            env_provider = "searxng"
    web_search_enabled = bool(
        (env_provider == "searxng" and env_searxng)
        or (env_provider in ("brave", "tavily", "serper") and env_search_key)
    )

    cats = dict(_DEFAULT_CATEGORIES)
    cats["web_search"] = web_search_enabled

    return {
        "enabled_categories": cats,
        "enabled_connectors": dict(_DEFAULT_CONNECTORS),
        "min_credibility_tier": 4,
        "time_range_days": 730,
        "fetch_limit_per_pool": 6,
        "max_catalog_entries": RIGHT_BOOKSHELF_MAX_CAPACITY,
        "custom_search_domains": [],
        "custom_domain_mode": "append",
        "semantic_scholar_api_key": str(settings.SEMANTIC_SCHOLAR_API_KEY or "").strip(),
        "disabled_builtin_rss_ids": [],
        "custom_rss_feeds": [],
        "web_search": {
            "provider": env_provider,
            "searxng_base_url": env_searxng,
            "api_key": env_search_key,
            "trusted_domains_only": True,
            "extra_trusted_domains": [],
            "blocked_domains": [],
        },
    }


def _normalize_search_domains(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    out: list[str] = []
    seen_low: set[str] = set()
    for raw in items:
        clean = str(raw or "").strip()[:100]
        low = clean.lower()
        if clean and low not in seen_low:
            seen_low.add(low)
            out.append(clean)
        if len(out) >= 20:
            break
    return out


def _normalize_domain_list(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    out: list[str] = []
    for raw in items:
        d = str(raw or "").strip().lower()
        if d.startswith("www."):
            d = d[4:]
        if d and "." in d and d not in out:
            out.append(d[:160])
    return out


def _normalize_custom_feeds(items: Any) -> list[dict[str, Any]]:
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for raw in items:
        if not isinstance(raw, dict):
            continue
        url = str(raw.get("url") or "").strip()
        if not _is_valid_http_url(url) or url in seen_urls:
            continue
        seen_urls.add(url)
        feed_id = str(raw.get("id") or "").strip() or f"custom-{uuid.uuid4().hex[:10]}"
        name = str(raw.get("name") or urlparse(url).netloc).strip()[:120]
        discipline = str(raw.get("discipline") or "Custom Feed").strip()[:120]
        enabled = bool(raw.get("enabled", True))
        out.append(
            {
                "id": feed_id,
                "name": name,
                "url": url,
                "discipline": discipline,
                "enabled": enabled,
            }
        )
    return out


def load_discovery_source_config() -> dict[str, Any]:
    """Load discovery source config from data/discovery_sources.json merged with defaults & env."""
    cfg = _default_config()
    path = get_discovery_sources_path()
    file_cfg: dict[str, Any] = {}
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                file_cfg = loaded
        except Exception:
            file_cfg = {}

    if not file_cfg:
        return cfg

    if isinstance(file_cfg.get("enabled_categories"), dict):
        for k in _DEFAULT_CATEGORIES:
            if k in file_cfg["enabled_categories"]:
                cfg["enabled_categories"][k] = bool(file_cfg["enabled_categories"][k])

    if isinstance(file_cfg.get("enabled_connectors"), dict):
        for k in _DEFAULT_CONNECTORS:
            if k in file_cfg["enabled_connectors"]:
                cfg["enabled_connectors"][k] = bool(file_cfg["enabled_connectors"][k])

    if "min_credibility_tier" in file_cfg:
        try:
            tier = int(file_cfg["min_credibility_tier"])
            cfg["min_credibility_tier"] = max(1, min(4, tier))
        except (TypeError, ValueError):
            pass

    if "time_range_days" in file_cfg:
        try:
            days = int(file_cfg["time_range_days"])
            cfg["time_range_days"] = max(0, min(36500, days))
        except (TypeError, ValueError):
            pass

    if "fetch_limit_per_pool" in file_cfg:
        try:
            lim = int(file_cfg["fetch_limit_per_pool"])
            cfg["fetch_limit_per_pool"] = max(1, min(25, lim))
        except (TypeError, ValueError):
            pass

    if "max_catalog_entries" in file_cfg:
        try:
            cap = int(file_cfg["max_catalog_entries"])
            cfg["max_catalog_entries"] = max(100, min(RIGHT_BOOKSHELF_MAX_CAPACITY, cap))
        except (TypeError, ValueError):
            pass

    if "custom_search_domains" in file_cfg:
        cfg["custom_search_domains"] = _normalize_search_domains(
            file_cfg["custom_search_domains"]
        )

    if str(file_cfg.get("custom_domain_mode") or "").lower() in ("append", "override"):
        cfg["custom_domain_mode"] = str(file_cfg["custom_domain_mode"]).lower()

    if isinstance(file_cfg.get("semantic_scholar_api_key"), str) and file_cfg["semantic_scholar_api_key"].strip():
        cfg["semantic_scholar_api_key"] = file_cfg["semantic_scholar_api_key"].strip()

    if isinstance(file_cfg.get("disabled_builtin_rss_ids"), list):
        valid_ids = {f["id"] for f in BUILTIN_RSS_FEEDS}
        cfg["disabled_builtin_rss_ids"] = [
            str(x) for x in file_cfg["disabled_builtin_rss_ids"] if str(x) in valid_ids
        ]

    if "custom_rss_feeds" in file_cfg:
        cfg["custom_rss_feeds"] = _normalize_custom_feeds(file_cfg["custom_rss_feeds"])

    if isinstance(file_cfg.get("web_search"), dict):
        ws = file_cfg["web_search"]
        provider = str(ws.get("provider") or cfg["web_search"]["provider"]).strip().lower()
        if provider in _VALID_SEARCH_PROVIDERS:
            cfg["web_search"]["provider"] = provider
        if isinstance(ws.get("searxng_base_url"), str):
            raw_url = ws["searxng_base_url"].strip()
            cfg["web_search"]["searxng_base_url"] = raw_url if _is_valid_http_url(raw_url) else ""
        if isinstance(ws.get("api_key"), str) and ws["api_key"].strip():
            cfg["web_search"]["api_key"] = ws["api_key"].strip()
        if "trusted_domains_only" in ws:
            cfg["web_search"]["trusted_domains_only"] = bool(ws["trusted_domains_only"])
        if "extra_trusted_domains" in ws:
            cfg["web_search"]["extra_trusted_domains"] = _normalize_domain_list(
                ws["extra_trusted_domains"]
            )
        if "blocked_domains" in ws:
            cfg["web_search"]["blocked_domains"] = _normalize_domain_list(ws["blocked_domains"])

    return cfg


def save_discovery_source_config(patch: dict[str, Any]) -> dict[str, Any]:
    """Persist discovery source settings while preserving existing secrets when omitted/blank."""
    current = load_discovery_source_config()
    merged = deepcopy(current)

    if isinstance(patch.get("enabled_categories"), dict):
        for k in _DEFAULT_CATEGORIES:
            if k in patch["enabled_categories"]:
                merged["enabled_categories"][k] = bool(patch["enabled_categories"][k])

    if isinstance(patch.get("enabled_connectors"), dict):
        for k in _DEFAULT_CONNECTORS:
            if k in patch["enabled_connectors"]:
                merged["enabled_connectors"][k] = bool(patch["enabled_connectors"][k])

    if patch.get("min_credibility_tier") is not None:
        merged["min_credibility_tier"] = max(1, min(4, int(patch["min_credibility_tier"])))

    if patch.get("time_range_days") is not None:
        merged["time_range_days"] = max(0, min(36500, int(patch["time_range_days"])))

    if patch.get("fetch_limit_per_pool") is not None:
        merged["fetch_limit_per_pool"] = max(1, min(25, int(patch["fetch_limit_per_pool"])))

    if patch.get("max_catalog_entries") is not None:
        merged["max_catalog_entries"] = max(
            100, min(RIGHT_BOOKSHELF_MAX_CAPACITY, int(patch["max_catalog_entries"]))
        )

    if "custom_search_domains" in patch and patch["custom_search_domains"] is not None:
        merged["custom_search_domains"] = _normalize_search_domains(
            patch["custom_search_domains"]
        )

    if patch.get("custom_domain_mode") in ("append", "override"):
        merged["custom_domain_mode"] = patch["custom_domain_mode"]

    s2_key = patch.get("semantic_scholar_api_key")
    if isinstance(s2_key, str) and s2_key.strip():
        merged["semantic_scholar_api_key"] = s2_key.strip()

    if "disabled_builtin_rss_ids" in patch and isinstance(patch["disabled_builtin_rss_ids"], list):
        valid_ids = {f["id"] for f in BUILTIN_RSS_FEEDS}
        merged["disabled_builtin_rss_ids"] = [
            str(x) for x in patch["disabled_builtin_rss_ids"] if str(x) in valid_ids
        ]

    if "custom_rss_feeds" in patch and patch["custom_rss_feeds"] is not None:
        merged["custom_rss_feeds"] = _normalize_custom_feeds(patch["custom_rss_feeds"])

    if isinstance(patch.get("web_search"), dict):
        ws = patch["web_search"]
        if "provider" in ws:
            provider = str(ws["provider"] or "none").strip().lower()
            merged["web_search"]["provider"] = (
                provider if provider in _VALID_SEARCH_PROVIDERS else "none"
            )
        if "searxng_base_url" in ws and ws["searxng_base_url"] is not None:
            raw_url = str(ws["searxng_base_url"]).strip()
            merged["web_search"]["searxng_base_url"] = (
                raw_url.rstrip("/") if _is_valid_http_url(raw_url) else ""
            )
        ws_key = ws.get("api_key")
        if isinstance(ws_key, str) and ws_key.strip():
            merged["web_search"]["api_key"] = ws_key.strip()
        if "trusted_domains_only" in ws and ws["trusted_domains_only"] is not None:
            merged["web_search"]["trusted_domains_only"] = bool(ws["trusted_domains_only"])
        if "extra_trusted_domains" in ws and ws["extra_trusted_domains"] is not None:
            merged["web_search"]["extra_trusted_domains"] = _normalize_domain_list(
                ws["extra_trusted_domains"]
            )
        if "blocked_domains" in ws and ws["blocked_domains"] is not None:
            merged["web_search"]["blocked_domains"] = _normalize_domain_list(ws["blocked_domains"])

    path = get_discovery_sources_path()
    path.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
    return load_discovery_source_config()


def serialize_discovery_source_config(cfg: dict[str, Any]) -> dict[str, Any]:
    """Return an API-safe representation with masked secret keys and built-in feed metadata."""
    disabled_set = set(cfg.get("disabled_builtin_rss_ids") or [])
    builtin_with_state = [
        {**feed, "enabled": feed["id"] not in disabled_set} for feed in BUILTIN_RSS_FEEDS
    ]
    ws = cfg.get("web_search") or {}
    return {
        "enabled_categories": dict(cfg.get("enabled_categories") or _DEFAULT_CATEGORIES),
        "enabled_connectors": dict(cfg.get("enabled_connectors") or _DEFAULT_CONNECTORS),
        "min_credibility_tier": int(cfg.get("min_credibility_tier", 4)),
        "time_range_days": int(cfg.get("time_range_days", 730)),
        "fetch_limit_per_pool": int(cfg.get("fetch_limit_per_pool", 6)),
        "max_catalog_entries": int(cfg.get("max_catalog_entries", RIGHT_BOOKSHELF_MAX_CAPACITY)),
        "right_bookshelf_capacity": RIGHT_BOOKSHELF_MAX_CAPACITY,
        "custom_search_domains": list(cfg.get("custom_search_domains") or []),
        "custom_domain_mode": str(cfg.get("custom_domain_mode") or "append"),
        "has_semantic_scholar_api_key": bool(cfg.get("semantic_scholar_api_key")),
        "disabled_builtin_rss_ids": list(disabled_set),
        "builtin_rss_feeds": builtin_with_state,
        "custom_rss_feeds": list(cfg.get("custom_rss_feeds") or []),
        "web_search": {
            "provider": ws.get("provider", "none"),
            "searxng_base_url": ws.get("searxng_base_url", ""),
            "has_api_key": bool(ws.get("api_key")),
            "trusted_domains_only": bool(ws.get("trusted_domains_only", True)),
            "extra_trusted_domains": list(ws.get("extra_trusted_domains") or []),
            "blocked_domains": list(ws.get("blocked_domains") or []),
        },
    }


def get_active_rss_feeds(cfg: dict[str, Any]) -> list[dict[str, Any]]:
    """Return all enabled RSS/Atom feeds (custom feeds first, then active built-in feeds)."""
    disabled_set = set(cfg.get("disabled_builtin_rss_ids") or [])
    active: list[dict[str, Any]] = []
    for cf in cfg.get("custom_rss_feeds") or []:
        if cf.get("enabled", True):
            active.append({**cf, "is_custom": True})
    for bf in BUILTIN_RSS_FEEDS:
        if bf["id"] not in disabled_set:
            active.append({**bf, "is_custom": False})
    return active
