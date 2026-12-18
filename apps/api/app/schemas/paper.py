from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


LifecycleStage = Literal["stardust", "star", "transformed"]


class PaperBlockOut(BaseModel):
    id: str
    block_index: int
    block_type: str
    section_path: str
    page_number: int
    bbox: dict | None = None
    content_md: str
    latex_raw: str | None = None


class PaperArtifactOut(BaseModel):
    id: str
    layer_type: str
    target_block_id: str | None = None
    section_key: str | None = None
    content_json: dict | None = None
    content_md: str
    model_used: str
    created_at: datetime


class PaperListItem(BaseModel):
    id: str
    source_type: str
    external_id: str | None = None
    source_url: str | None = None
    has_pdf: bool = False
    title: str
    authors: list[str]
    abstract: str
    published_year: int | None = None
    venue: str
    primary_discipline: str
    lifecycle_stage: LifecycleStage
    parse_status: str
    parse_error: str | None = None
    macro_hook: str | None = None
    created_at: datetime
    updated_at: datetime


class PaperDetailResponse(PaperListItem):
    reader_snapshot_html: str | None = None
    blocks: list[PaperBlockOut] = []
    artifacts: list[PaperArtifactOut] = []
    graph_anchors: list[dict] = Field(default_factory=list)


class ImportByUrlRequest(BaseModel):
    url_or_id: str = Field(min_length=3, max_length=500)
    primary_discipline: str = Field(default="Auto-detect", max_length=120)


class UpdateLifecycleRequest(BaseModel):
    lifecycle_stage: LifecycleStage


class AskAnalogyRequest(BaseModel):
    selected_text: str = Field(min_length=1, max_length=6000)
    question: str = Field(default="請用我熟悉的領域類比解釋這段話的核心概念", max_length=2000)
    block_id: str | None = None
    history: list[dict] = Field(default_factory=list)


class SaveNoteRequest(BaseModel):
    layer_type: Literal["user_highlight", "qa_note"] = "qa_note"
    target_block_id: str | None = None
    content_md: str = Field(min_length=1, max_length=20000)
    content_json: dict | None = None


class LibraryChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class LibraryChatSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    history: list[LibraryChatMessage] = Field(default_factory=list, max_length=12)
    top_k: int = Field(default=5, ge=1, le=10)


class LibraryChatMatch(BaseModel):
    paper_id: str
    title: str
    primary_discipline: str
    lifecycle_stage: LifecycleStage
    source_type: str
    published_year: int | None = None
    venue: str = ""
    macro_hook: str | None = None
    reason: str = ""
    score: float = 0.0


class LibraryChatSearchResponse(BaseModel):
    reply: str
    matches: list[LibraryChatMatch] = Field(default_factory=list)
    used_llm: bool = False
    model_used: str = ""


class MovePaperToCatalogResponse(BaseModel):
    catalog_paper_id: str
    cleared_paper_id: str
    title: str
    reused_existing_catalog: bool = False
