from typing import Literal
from pydantic import BaseModel, Field


TaskTypeLiteral = Literal[
    "macro_overview",
    "micro_rigor",
    "analogy_chat",
    "skeleton_extract",
    "embedding_domain",
    "embedding_structure",
    "collision_synthesis",
    "academic_brain_mcp",
]

ProtocolLiteral = Literal["gemini", "openai_compatible", "anthropic", "ollama"]


class ProviderProfileOut(BaseModel):
    id: str
    name: str
    protocol: ProtocolLiteral
    deployment: Literal["cloud", "local"] = "cloud"
    base_url: str = ""
    default_model: str = ""
    has_api_key: bool = False
    extra_headers: dict[str, str] = Field(default_factory=dict)
    is_custom: bool = False


class ProviderProfileUpsert(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    protocol: ProtocolLiteral
    deployment: Literal["cloud", "local"] = "cloud"
    base_url: str = ""
    default_model: str = ""
    api_key: str | None = None
    extra_headers: dict[str, str] = Field(default_factory=dict)
    is_custom: bool = True


class TaskModelConfig(BaseModel):
    provider: str = "gemini"
    model: str = "gemini-3.8-flash"
    deployment: Literal["cloud", "local"] = "cloud"


class ModelAdvisoryItem(BaseModel):
    task_type: TaskTypeLiteral
    label: str
    phase: str
    current_config: TaskModelConfig
    recommended_deployment: Literal["cloud", "local"]
    recommendation_badge: str
    rationale: str
    local_candidate: str | None = None


class ModelSettingsResponse(BaseModel):
    task_configs: dict[str, TaskModelConfig]
    providers: list[ProviderProfileOut]
    api_keys_configured: dict[str, bool]
    endpoints: dict[str, str]
    advisories: list[ModelAdvisoryItem]
    usage_summary: dict


class UpdateModelSettingsRequest(BaseModel):
    task_configs: dict[str, TaskModelConfig] | None = None
    providers: list[ProviderProfileUpsert] | None = None
    delete_provider_ids: list[str] | None = None
    # Legacy shorthand compatibility
    gemini_api_key: str | None = None
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    openai_base_url: str | None = None
    ollama_base_url: str | None = None


class TestConnectionRequest(BaseModel):
    provider: str
    protocol: ProtocolLiteral | None = None
    model: str
    api_key: str | None = None
    base_url: str | None = None
    extra_headers: dict[str, str] | None = None


class ListModelsRequest(BaseModel):
    provider: str
    protocol: ProtocolLiteral | None = None
    api_key: str | None = None
    base_url: str | None = None
    extra_headers: dict[str, str] | None = None


class ListModelsResponse(BaseModel):
    ok: bool = True
    provider: str
    models: list[str] = Field(default_factory=list)


class InteractionEventItem(BaseModel):
    paper_id: str | None = None
    event_type: str = Field(min_length=1, max_length=64)
    payload: dict = Field(default_factory=dict)


class BatchEventsRequest(BaseModel):
    events: list[InteractionEventItem] = Field(min_length=1, max_length=100)


class ReindexEmbeddingsRequest(BaseModel):
    space: Literal["domain", "structure", "both"] = "both"
    background: bool = True


class ReindexEmbeddingsResponse(BaseModel):
    ok: bool = True
    space: Literal["domain", "structure", "both"]
    queued: bool = True
    reindexed_count: int = 0
    message: str = ""
