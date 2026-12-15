export type ViewMode = 'domain' | 'structure' | 'hybrid'
export type RelationType =
  | 'inherits'
  | 'improves'
  | 'contradicts'
  | 'isomorphic_to'
  | 'collided_from'

export interface NebulaNode {
  id: string
  node_type: 'paper' | 'insight_card'
  title: string
  primary_discipline: string
  lifecycle_stage: 'stardust' | 'star' | 'transformed' | string
  source_type: string
  card_type: string | null
  macro_hook: string | null
  abstract: string
  content_md: string
  content_json: Record<string, any> | null
  published_year: number | null
  venue: string
  x: number
  y: number
  domain_x: number
  domain_y: number
  struct_x: number
  struct_y: number
  hybrid_x: number
  hybrid_y: number
  cluster_id: number | null
  domain_cluster_id: number | null
  struct_cluster_id: number | null
  hybrid_cluster_id: number | null
  cluster_label: string
  source_paper_ids: string[]
  created_at: string
}

export interface NebulaCluster {
  id: string
  view_mode: ViewMode
  cluster_index: number
  label: string
  center_x: number
  center_y: number
  paper_count: number
}

export interface GraphEdgeItem {
  id: string
  source_node_type: string
  source_node_id: string
  target_node_type: string
  target_node_id: string
  relation_type: RelationType
  anchor_block_id: string | null
  anchor_excerpt: string | null
  anchor_page_number: number | null
  weight: number
  explanation_md: string
  is_user_verified: boolean
  created_at: string
}

export interface NebulaGraphPayload {
  view_mode: ViewMode
  weight: number
  paper_count: number
  insight_count: number
  nodes: NebulaNode[]
  clusters: NebulaCluster[]
  clusters_by_mode: Record<string, NebulaCluster[]>
  edges: GraphEdgeItem[]
}

export interface GraphAnchorItem {
  edge_id: string
  anchor_block_id: string | null
  block_index: number | null
  page_number: number | null
  section_path: string
  block_excerpt: string
  related_paper_id: string
  related_title: string
  related_discipline: string
  relation_type: RelationType
  weight: number
  explanation_md: string
  is_user_verified: boolean
}

export interface InsightCardItem {
  id: string
  title: string
  card_type: 'collision_synthesis' | 'research_question_tree' | 'reading_insight'
  content_json: Record<string, any>
  content_md: string
  nebula_x: number | null
  nebula_y: number | null
  nebula_struct_x: number | null
  nebula_struct_y: number | null
  source_paper_ids: string[]
  created_at: string
  updated_at: string
}
