from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field

ViewModeLiteral = Literal["domain", "structure", "hybrid"]
RelationTypeLiteral = Literal[
    "inherits",
    "improves",
    "contradicts",
    "isomorphic_to",
    "collided_from",
]
CardTypeLiteral = Literal[
    "collision_synthesis",
    "research_question_tree",
    "reading_insight",
]


class NebulaNodeOut(BaseModel):
    id: str
    node_type: Literal["paper", "insight_card"]
    title: str
    primary_discipline: str = ""
    lifecycle_stage: str = "stardust"
    source_type: str = "upload_pdf"
    card_type: str | None = None
    macro_hook: str | None = None
    abstract: str = ""
    content_md: str = ""
    content_json: dict | None = None
    published_year: int | None = None
    venue: str = ""
    x: float
    y: float
    domain_x: float
    domain_y: float
    struct_x: float
    struct_y: float
    hybrid_x: float
    hybrid_y: float
    cluster_id: int | None = None
    domain_cluster_id: int | None = None
    struct_cluster_id: int | None = None
    hybrid_cluster_id: int | None = None
    cluster_label: str = ""
    source_paper_ids: list[str] = Field(default_factory=list)
    created_at: datetime


class NebulaClusterOut(BaseModel):
    id: str
    view_mode: ViewModeLiteral
    cluster_index: int
    label: str
    center_x: float
    center_y: float
    paper_count: int


class GraphEdgeOut(BaseModel):
    id: str
    source_node_type: str
    source_node_id: str
    target_node_type: str
    target_node_id: str
    relation_type: RelationTypeLiteral
    anchor_block_id: str | None = None
    anchor_excerpt: str | None = None
    anchor_page_number: int | None = None
    weight: float
    explanation_md: str
    is_user_verified: bool
    created_at: datetime


class NebulaGraphResponse(BaseModel):
    view_mode: ViewModeLiteral
    weight: float
    paper_count: int
    insight_count: int
    nodes: list[NebulaNodeOut]
    clusters: list[NebulaClusterOut]
    clusters_by_mode: dict[str, list[NebulaClusterOut]] = Field(default_factory=dict)
    edges: list[GraphEdgeOut]


class RecomputeNebulaRequest(BaseModel):
    view_mode: Literal["all", "domain", "structure", "hybrid"] = "all"
    w: float = Field(default=0.5, ge=0.0, le=1.0)


class GraphEdgeUpsertRequest(BaseModel):
    action: Literal["create", "delete"] = "create"
    edge_id: str | None = None
    source_node_type: Literal["paper", "insight_card"] = "paper"
    source_node_id: str | None = None
    target_node_type: Literal["paper", "insight_card"] = "paper"
    target_node_id: str | None = None
    relation_type: RelationTypeLiteral = "isomorphic_to"
    anchor_block_id: str | None = None
    weight: float = Field(default=0.85, ge=0.0, le=1.0)
    explanation_md: str = Field(default="", max_length=4000)


class ParagraphAnchorOut(BaseModel):
    edge_id: str
    anchor_block_id: str | None = None
    block_index: int | None = None
    page_number: int | None = None
    section_path: str = ""
    block_excerpt: str = ""
    related_paper_id: str
    related_title: str
    related_discipline: str = ""
    relation_type: RelationTypeLiteral
    weight: float = 0.8
    explanation_md: str = ""
    is_user_verified: bool = False


class DeepAnchorScanResponse(BaseModel):
    paper_id: str
    scanned_blocks: int
    anchors: list[ParagraphAnchorOut]
    note: str = ""


class CollisionRunRequest(BaseModel):
    paper_a_id: str
    paper_b_id: str
    direction: Literal["a_to_b", "b_to_a", "bidirectional"] = "a_to_b"
    user_prompt: str = Field(default="", max_length=2000)


class CreateInsightCardRequest(BaseModel):
    title: str = Field(min_length=1, max_length=512)
    card_type: CardTypeLiteral = "collision_synthesis"
    content_md: str = Field(default="", max_length=50000)
    content_json: dict = Field(default_factory=dict)
    source_paper_ids: list[str] = Field(default_factory=list)


class UpdateInsightCardRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=512)
    card_type: CardTypeLiteral | None = None
    content_md: str | None = Field(default=None, max_length=50000)
    content_json: dict | None = None


class InsightCardOut(BaseModel):
    id: str
    title: str
    card_type: CardTypeLiteral
    content_json: dict
    content_md: str
    nebula_x: float | None = None
    nebula_y: float | None = None
    nebula_struct_x: float | None = None
    nebula_struct_y: float | None = None
    source_paper_ids: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class InsightCreateResponse(BaseModel):
    card: InsightCardOut
    created_edges: list[GraphEdgeOut]
