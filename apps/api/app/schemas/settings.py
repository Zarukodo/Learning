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

ProviderLiteral = Literal["gemini", "openai", "anthropic", "ollama"]


class TaskModelConfig(BaseModel):
    provider: ProviderLiteral = "gemini"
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
    api_keys_configured: dict[str, bool]
    endpoints: dict[str, str]
    advisories: list[ModelAdvisoryItem]
    usage_summary: dict


class UpdateModelSettingsRequest(BaseModel):
    task_configs: dict[str, TaskModelConfig] | None = None
    gemini_api_key: str | None = None
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    openai_base_url: str | None = None
    ollama_base_url: str | None = None


class TestConnectionRequest(BaseModel):
    provider: ProviderLiteral
    model: str
    api_key: str | None = None
    base_url: str | None = None


class InteractionEventItem(BaseModel):
    paper_id: str | None = None
    event_type: str = Field(min_length=1, max_length=64)
    payload: dict = Field(default_factory=dict)


class BatchEventsRequest(BaseModel):
    events: list[InteractionEventItem] = Field(min_length=1, max_length=100)
