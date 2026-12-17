export type BoardStance = 'must_follow' | 'devils_advocate' | 'analogy_only' | 'notes_only'
export type BriefingLens = 'academic' | 'editorial' | 'plain'
export type BoardItemType = 'paper' | 'insight_card' | 'category'
export type BoardLinkRelation = 'supports' | 'contradicts' | 'extends' | 'analogous'

export interface BoardTemplate {
  id: string
  title_zh: string
  title_en: string
  description_zh: string
  description_en: string
  default_lens: BriefingLens
  default_handoff_zh: string
  default_handoff_en: string
}

export interface BoardLink {
  source_item_id: string
  target_item_id: string
  relation: BoardLinkRelation
  label?: string
}

export interface KnowledgeBoardItem {
  id: string
  board_id: string
  item_type: BoardItemType
  ref_id: string
  ref_title: string
  stance: BoardStance
  user_note: string
  included_in_briefing: boolean
  sort_order: number
  pos_x: number
  pos_y: number
  created_at: string | null
  updated_at: string | null
}

export interface KnowledgeBoardSummary {
  id: string
  title: string
  description: string
  template_type: string
  briefing_lens: BriefingLens
  handoff_note: string
  links: BoardLink[]
  is_active: boolean
  item_count: number
  pending_inbox_count: number
  created_at: string | null
  updated_at: string | null
}

export interface KnowledgeBoardDetail extends KnowledgeBoardSummary {
  items: KnowledgeBoardItem[]
}

export interface BoardBriefingResponse {
  board_id: string
  title: string
  briefing_lens: BriefingLens
  handoff_note: string
  included_count: number
  excluded_count: number
  total_chars: number
  estimated_tokens: number
  progressive_guide_map: Array<Record<string, unknown>>
  items_breakdown: Array<{
    item_id: string
    title: string
    stance: BoardStance
    chars: number
  }>
  briefing_md: string
}

export interface InboxItem {
  id: string
  board_id: string | null
  entry_type: 'insight_draft' | 'paper_note' | 'supplement_suggestion' | 'open_question'
  title: string
  content_md: string
  source_paper_ids: string[]
  suggested_paper_id: string | null
  suggested_stance: BoardStance | null
  source_agent: string
  status: 'pending' | 'approved' | 'dismissed'
  created_at: string | null
  reviewed_at: string | null
}

export interface LibrarianSuggestion {
  paper_id: string
  title: string
  primary_discipline: string
  score: number
  recommended_stance: BoardStance
  reason: string
}

export interface LibrarianAuditCheck {
  level: 'warning' | 'tip' | 'info' | 'ok'
  title: string
  detail: string
}

export interface InsightCardSummary {
  id: string
  title: string
  card_type: string
  content_md: string
  source_paper_ids: string[]
}
