from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, Field


class CatalogPaperSummary(BaseModel):
    id: str
    source_type: str
    external_id: str
    doi: str | None = None
    source_url: str
    pdf_url: str | None = None
    title: str
    authors: list[str] = Field(default_factory=list)
    abstract: str = ""
    published_year: int | None = None
    venue: str = ""
    primary_discipline: str = "General"
    pool_track: str = "horizon"
    citation_count: int = 0
    source_category: str = "academic_api"
    credibility_tier: int = 1
    credibility_score: float = 0.9
    source_domain: str = ""
    core_tension: str = ""
    mechanism_pattern: str = ""
    constraints_and_tradeoffs: str = ""
    abstract_analogy: str = ""
    keywords_de_domainized: list[str] = Field(default_factory=list)


class DailyRecommendationOut(BaseModel):
    id: str
    rec_date: date
    track_type: Literal["core_deep_dive", "cross_domain_isomorphic"]
    matched_user_paper_id: str | None = None
    isomorphic_score: float
    domain_sim: float
    structure_sim: float
    plain_reason_json: dict = Field(default_factory=dict)
    preview_json: dict | None = None
    feedback_status: Literal["pending", "accepted", "dismissed", "saved"]
    feedback_reason: str | None = None
    saved_paper_id: str | None = None
    catalog_paper: CatalogPaperSummary
    created_at: datetime


class DailyDiscoveryResponse(BaseModel):
    rec_date: date
    cross_domain_ratio: float
    daily_rec_count: int
    recommendations: list[DailyRecommendationOut] = Field(default_factory=list)
    catalog_size: int = 0


class CatalogPoolItemOut(BaseModel):
    catalog_paper: CatalogPaperSummary
    saved_paper_id: str | None = None


class CatalogSaveResponse(BaseModel):
    catalog_paper_id: str
    saved_paper_id: str
    title: str
    already_in_library: bool = False


class DiscoveryJobStatusResponse(BaseModel):
    status: Literal["idle", "running", "completed", "failed"] = "idle"
    stage: str = "idle"
    message: str = ""
    completed_items: int = 0
    total_items: int = 0
    percent: int = 0
    collect_fresh: bool = False
    started_at: str | None = None
    updated_at: str | None = None
    error: str | None = None
    result_count: int = 0


class DiscoveryPreferencesUpdate(BaseModel):
    cross_domain_ratio: float = Field(ge=0.0, le=1.0)
    daily_rec_count: int = Field(default=5, ge=1, le=5)


class RecommendationFeedbackRequest(BaseModel):
    status: Literal["accepted", "dismissed", "saved"]
    reason: str | None = Field(default=None, max_length=500)


class RecommendationFeedbackResponse(BaseModel):
    id: str
    feedback_status: str
    feedback_reason: str | None = None
    saved_paper_id: str | None = None
    already_in_library: bool = False


class CatalogPreviewResponse(BaseModel):
    recommendation_id: str
    catalog_paper_id: str
    one_line_hook: str
    pain_point_story: str
    core_trick: str
    familiar_analogy: str
    worth_deep_reading_for: str
    model_used: str


class TasteProfileResponse(BaseModel):
    taste_summary_md: str
    taste_updated_at: datetime | None = None
    dimensions: dict[str, float] = Field(default_factory=dict)
    top_mechanisms: list[str] = Field(default_factory=list)
    positive_disciplines: dict[str, float] = Field(default_factory=dict)
    negative_disciplines: dict[str, float] = Field(default_factory=dict)
    signal_stats: dict = Field(default_factory=dict)
    history: list[dict] = Field(default_factory=list)
    interest_domains: list[str] = Field(default_factory=list)
    familiar_domains: list[str] = Field(default_factory=list)


class TasteOverrideRequest(BaseModel):
    taste_summary_md: str | None = Field(default=None, max_length=2000)
    dimensions: dict[str, float] | None = None
    top_mechanisms: list[str] | None = None


class CustomRssFeedItem(BaseModel):
    id: str | None = None
    name: str = Field(min_length=1, max_length=120)
    url: str = Field(min_length=8, max_length=500)
    discipline: str = Field(default="Custom Feed", max_length=120)
    enabled: bool = True


class WebSearchConfigUpdate(BaseModel):
    provider: Literal["none", "searxng", "brave", "tavily", "serper"] = "none"
    searxng_base_url: str | None = None
    api_key: str | None = None
    trusted_domains_only: bool | None = None
    extra_trusted_domains: list[str] | None = None
    blocked_domains: list[str] | None = None


class DiscoverySourcesUpdateRequest(BaseModel):
    enabled_categories: dict[str, bool] | None = None
    enabled_connectors: dict[str, bool] | None = None
    min_credibility_tier: int | None = Field(default=None, ge=1, le=4)
    time_range_days: int | None = Field(default=None, ge=0, le=36500)
    fetch_limit_per_pool: int | None = Field(default=None, ge=1, le=25)
    max_catalog_entries: int | None = Field(default=None, ge=100, le=18000)
    custom_search_domains: list[str] | None = None
    custom_domain_mode: Literal["append", "override"] | None = None
    semantic_scholar_api_key: str | None = None
    disabled_builtin_rss_ids: list[str] | None = None
    custom_rss_feeds: list[CustomRssFeedItem] | None = None
    web_search: WebSearchConfigUpdate | None = None


class DiscoverySourceTestRequest(BaseModel):
    connector_id: str | None = None
    rss_url: str | None = None
    query: str = Field(default="complex adaptive systems", max_length=200)
