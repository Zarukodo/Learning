import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  HelpCircle,
  Inbox,
  LayoutGrid,
  Lightbulb,
  Link2,
  Loader2,
  Plus,
  Presentation,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { HelpPopover } from '../../components/HelpPopover'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
import { useNebulaStore } from '../../stores/nebulaStore'
import { useSpatialStore } from '../../stores/spatialStore'
import type {
  BoardBriefingResponse,
  BoardLinkRelation,
  BoardStance,
  BoardTemplate,
  BriefingLens,
  InboxItem,
  InsightCardSummary,
  KnowledgeBoardDetail,
  KnowledgeBoardItem,
  KnowledgeBoardSummary,
} from './types'

const STANCE_CONFIG: Record<
  BoardStance,
  { zh: string; en: string; badgeClass: string; borderClass: string }
> = {
  must_follow: {
    zh: '📌 核心基準',
    en: '📌 Must-Follow',
    badgeClass: 'bg-rose-50 text-[#9d174d] border-rose-200',
    borderClass: 'border-rose-300/70',
  },
  devils_advocate: {
    zh: '⚔️ 反方檢核',
    en: "⚔️ Devil's Advocate",
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
    borderClass: 'border-amber-300/80',
  },
  analogy_only: {
    zh: '💡 跨領域借鏡',
    en: '💡 Analogy Only',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    borderClass: 'border-sky-300/70',
  },
  notes_only: {
    zh: '📝 僅用我的筆記',
    en: '📝 Notes Only',
    badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    borderClass: 'border-emerald-300/70',
  },
}

const LENS_OPTIONS: Array<{ id: BriefingLens; zh: string; en: string; hintZh: string; hintEn: string }> = [
  {
    id: 'academic',
    zh: '嚴謹學術視角',
    en: 'Rigorous Academic',
    hintZh: '零擅自改寫、保留原文定位與反例對照',
    hintEn: 'No silent rewriting; preserves citations & counterpoints',
  },
  {
    id: 'editorial',
    zh: '報告／寫作邏輯',
    en: 'Report & Writing',
    hintZh: '依核心論點、證據與警示整理結構',
    hintEn: 'Structured around claims, evidence, and caveats',
  },
  {
    id: 'plain',
    zh: '白話共學視角',
    en: 'Plain Analogies',
    hintZh: '帶入你熟悉的領域背景與白話筆記',
    hintEn: 'Brings your familiar domains for clearer analogies',
  },
]

const LINK_RELATIONS: Array<{ id: BoardLinkRelation; zh: string; en: string; color: string }> = [
  { id: 'supports', zh: '支持', en: 'Supports', color: '#be185d' },
  { id: 'contradicts', zh: '反對', en: 'Contradicts', color: '#d97706' },
  { id: 'extends', zh: '延伸', en: 'Extends', color: '#0284c7' },
  { id: 'analogous', zh: '類比', en: 'Analogous', color: '#059669' },
]

export function OrganizePage() {
  const { locale } = useI18nStore()
  const isEn = locale === 'en'
  const { libraryPapers, shelfTaxonomy, refreshShelvesIfStale, setLibrarianOpen } =
    useSpatialStore()
  const { organizeGuideDismissed, markOrganizeGuideDismissed } = useNebulaStore()
  const [guideOpen, setGuideOpen] = useState(() => !organizeGuideDismissed)

  const toggleGuide = () => {
    setGuideOpen((prev) => {
      if (prev) markOrganizeGuideDismissed()
      return !prev
    })
  }

  const closeGuide = () => {
    setGuideOpen(false)
    markOrganizeGuideDismissed()
  }

  const [templates, setTemplates] = useState<BoardTemplate[]>([])
  const [boards, setBoards] = useState<KnowledgeBoardSummary[]>([])
  const [activeBoard, setActiveBoard] = useState<KnowledgeBoardDetail | null>(null)
  const [briefing, setBriefing] = useState<BoardBriefingResponse | null>(null)
  const [inboxItems, setInboxItems] = useState<InboxItem[]>([])
  const [insightCards, setInsightCards] = useState<InsightCardSummary[]>([])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')

  // Left shelf drawer state
  const [sourceTab, setSourceTab] = useState<'papers' | 'insights' | 'categories'>('papers')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCatId, setSelectedCatId] = useState<string>('all')

  // Right panel tabs
  const [rightTab, setRightTab] = useState<'preview' | 'inbox'>('preview')
  const [previewRawMd, setPreviewRawMd] = useState(false)
  const [copiedBriefing, setCopiedBriefing] = useState(false)

  // New board modal
  const [newModalOpen, setNewModalOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newTemplate, setNewTemplate] = useState('literature_review')
  const [creating, setCreating] = useState(false)

  // Canvas interaction state
  const [linkingFromId, setLinkingFromId] = useState<string | null>(null)
  const [linkRelation, setLinkRelation] = useState<BoardLinkRelation>('supports')
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{
    itemId: string
    startClientX: number
    startClientY: number
    origX: number
    origY: number
  } | null>(null)

  const showToast = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600)
  }

  const loadBriefing = useCallback(async (boardId: string) => {
    try {
      const b = await apiFetch<BoardBriefingResponse>(`/api/v1/boards/${boardId}/briefing`)
      setBriefing(b)
    } catch {
      setBriefing(null)
    }
  }, [])

  const loadInbox = useCallback(async (boardId: string | null) => {
    try {
      const qs = boardId ? `?board_id=${encodeURIComponent(boardId)}` : ''
      const res = await apiFetch<{ items: InboxItem[] }>(`/api/v1/boards/inbox${qs}`)
      setInboxItems(res.items || [])
    } catch {
      setInboxItems([])
    }
  }, [])

  const selectBoard = useCallback(
    async (boardId: string) => {
      try {
        const detail = await apiFetch<KnowledgeBoardDetail>(`/api/v1/boards/${boardId}`)
        setActiveBoard(detail)
        await Promise.all([loadBriefing(boardId), loadInbox(boardId)])
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load board')
      }
    },
    [loadBriefing, loadInbox],
  )

  const bootstrap = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      await refreshShelvesIfStale(5000)
      const [tplRes, boardsRes, insightsRes] = await Promise.all([
        apiFetch<{ templates: BoardTemplate[] }>('/api/v1/boards/templates'),
        apiFetch<{ boards: KnowledgeBoardSummary[] }>('/api/v1/boards'),
        apiFetch<InsightCardSummary[]>('/api/v1/insights').catch(() => []),
      ])
      setTemplates(tplRes.templates || [])
      setInsightCards(insightsRes || [])
      const list = boardsRes.boards || []
      setBoards(list)
      if (list.length > 0) {
        const preferred = list.find((b) => b.is_active) ?? list[0]
        await selectBoard(preferred.id)
      } else {
        setActiveBoard(null)
        setBriefing(null)
        await loadInbox(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize Organize page')
    } finally {
      setLoading(false)
    }
  }, [loadInbox, refreshShelvesIfStale, selectBoard])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  const refreshBoardsListRef = useRef<(keepBoardId?: string) => Promise<void>>(async () => {})
  const refreshBoardsList = async (keepBoardId?: string) => {
    const res = await apiFetch<{ boards: KnowledgeBoardSummary[] }>('/api/v1/boards')
    setBoards(res.boards || [])
    const targetId = keepBoardId || activeBoard?.id
    if (targetId && res.boards?.some((b) => b.id === targetId)) {
      await selectBoard(targetId)
    } else if (res.boards?.length) {
      await selectBoard(res.boards[0].id)
    } else {
      setActiveBoard(null)
      setBriefing(null)
    }
  }
  refreshBoardsListRef.current = refreshBoardsList

  useEffect(() => {
    const onRefresh = () => {
      void refreshBoardsListRef.current()
    }
    window.addEventListener('boards:refresh', onRefresh)
    return () => window.removeEventListener('boards:refresh', onRefresh)
  }, [])

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) return
    setCreating(true)
    setError('')
    try {
      const created = await apiFetch<KnowledgeBoardDetail>('/api/v1/boards', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc.trim(),
          template_type: newTemplate,
          is_active: true,
        }),
      })
      setNewTitle('')
      setNewDesc('')
      setNewModalOpen(false)
      await refreshBoardsList(created.id)
      showToast(isEn ? 'Whiteboard created & set active' : '已建立玻璃白板並設為外部助手目前焦點')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create board')
    } finally {
      setCreating(false)
    }
  }

  const handleUpdateBoard = async (patch: Partial<KnowledgeBoardDetail>) => {
    if (!activeBoard) return
    try {
      const updated = await apiFetch<KnowledgeBoardDetail>(`/api/v1/boards/${activeBoard.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
      setActiveBoard(updated)
      const listRes = await apiFetch<{ boards: KnowledgeBoardSummary[] }>('/api/v1/boards')
      setBoards(listRes.boards || [])
      await loadBriefing(updated.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update board')
    }
  }

  const handleDeleteBoard = async () => {
    if (!activeBoard) return
    try {
      await apiFetch(`/api/v1/boards/${activeBoard.id}`, { method: 'DELETE' })
      await refreshBoardsList()
      showToast(isEn ? 'Whiteboard deleted' : '已刪除白板')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete board')
    }
  }

  const handleAddItem = async (
    itemType: 'paper' | 'insight_card' | 'category',
    refId: string,
    refTitle: string,
  ) => {
    let targetBoardId = activeBoard?.id
    if (!targetBoardId) {
      const created = await apiFetch<KnowledgeBoardDetail>('/api/v1/boards', {
        method: 'POST',
        body: JSON.stringify({
          title: isEn ? 'My Study Whiteboard' : '我的整理知識白板',
          template_type: 'literature_review',
          is_active: true,
        }),
      })
      targetBoardId = created.id
    }

    try {
      await apiFetch(`/api/v1/boards/${targetBoardId}/items`, {
        method: 'POST',
        body: JSON.stringify({
          item_type: itemType,
          ref_id: refId,
          ref_title: refTitle,
          stance: 'must_follow',
        }),
      })
      await refreshBoardsList(targetBoardId)
      showToast(isEn ? `Pinned "${refTitle}"` : `已將《${refTitle}》貼上玻璃白板`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pin item')
    }
  }

  const handleUpdateItem = async (
    itemId: string,
    patch: Partial<Pick<KnowledgeBoardItem, 'stance' | 'user_note' | 'included_in_briefing' | 'pos_x' | 'pos_y'>>,
  ) => {
    if (!activeBoard) return
    try {
      const updated = await apiFetch<KnowledgeBoardItem>(
        `/api/v1/boards/${activeBoard.id}/items/${itemId}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      )
      setActiveBoard((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) => (it.id === itemId ? updated : it)),
            }
          : prev,
      )
      await loadBriefing(activeBoard.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update card')
    }
  }

  const handleDeleteItem = async (itemId: string) => {
    if (!activeBoard) return
    try {
      await apiFetch(`/api/v1/boards/${activeBoard.id}/items/${itemId}`, { method: 'DELETE' })
      await refreshBoardsList(activeBoard.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove card')
    }
  }

  const handleAutoArrange = async () => {
    if (!activeBoard || !activeBoard.items.length) return
    const updatedItems = activeBoard.items.map((it, idx) => ({
      ...it,
      pos_x: 32 + (idx % 2) * 285,
      pos_y: 28 + Math.floor(idx / 2) * 220,
    }))
    setActiveBoard({ ...activeBoard, items: updatedItems })
    await Promise.all(
      updatedItems.map((it) =>
        apiFetch(`/api/v1/boards/${activeBoard.id}/items/${it.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ pos_x: it.pos_x, pos_y: it.pos_y }),
        }),
      ),
    )
  }

  const handleCardConnect = async (targetItemId: string) => {
    if (!activeBoard || !linkingFromId) return
    if (linkingFromId === targetItemId) {
      setLinkingFromId(null)
      return
    }
    const existing = activeBoard.links || []
    const deduped = existing.filter(
      (lk) => !(lk.source_item_id === linkingFromId && lk.target_item_id === targetItemId),
    )
    const nextLinks = [
      ...deduped,
      { source_item_id: linkingFromId, target_item_id: targetItemId, relation: linkRelation },
    ]
    setLinkingFromId(null)
    await handleUpdateBoard({ links: nextLinks })
  }

  const handleRemoveLink = async (sourceId: string, targetId: string) => {
    if (!activeBoard) return
    const nextLinks = (activeBoard.links || []).filter(
      (lk) => !(lk.source_item_id === sourceId && lk.target_item_id === targetId),
    )
    await handleUpdateBoard({ links: nextLinks })
  }

  const handleCopyBriefing = async () => {
    if (!briefing?.briefing_md) return
    try {
      await navigator.clipboard.writeText(briefing.briefing_md)
      setCopiedBriefing(true)
      showToast(isEn ? 'Briefing pack copied!' : '已複製整理好的知識簡報包，可直接貼給任何 AI 使用')
      window.setTimeout(() => setCopiedBriefing(false), 2200)
    } catch {
      setError('Clipboard permission unavailable')
    }
  }

  const handleReviewInbox = async (
    inboxId: string,
    action: 'approve_to_nebula' | 'approve_to_board' | 'approve_to_paper_note' | 'dismiss',
  ) => {
    try {
      await apiFetch(`/api/v1/boards/inbox/${inboxId}/review`, {
        method: 'POST',
        body: JSON.stringify({ action, target_board_id: activeBoard?.id }),
      })
      if (activeBoard) {
        await refreshBoardsList(activeBoard.id)
      } else {
        await loadInbox(null)
      }
      showToast(isEn ? 'Inbox item processed' : '已處理歸還項目')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to review inbox item')
    }
  }

  // Dragging cards gently across the Glass Whiteboard
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current
      if (!drag || !activeBoard) return
      const dx = e.clientX - drag.startClientX
      const dy = e.clientY - drag.startClientY
      const nextX = Math.max(12, Math.round(drag.origX + dx))
      const nextY = Math.max(12, Math.round(drag.origY + dy))
      setActiveBoard((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.id === drag.itemId ? { ...it, pos_x: nextX, pos_y: nextY } : it,
              ),
            }
          : prev,
      )
    }
    const onUp = () => {
      const drag = dragRef.current
      if (!drag || !activeBoard) return
      dragRef.current = null
      const moved = activeBoard.items.find((it) => it.id === drag.itemId)
      if (moved) {
        void apiFetch(`/api/v1/boards/${activeBoard.id}/items/${moved.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ pos_x: moved.pos_x, pos_y: moved.pos_y }),
        })
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [activeBoard])

  const pinnedRefSet = useMemo(() => {
    const s = new Set<string>()
    for (const it of activeBoard?.items || []) {
      s.add(`${it.item_type}:${it.ref_id}`)
    }
    return s
  }, [activeBoard?.items])

  const filteredPapers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const cat =
      selectedCatId === 'all'
        ? null
        : shelfTaxonomy.categories.find((c) => c.id === selectedCatId) ?? null
    return libraryPapers.filter((p) => {
      if (cat) {
        if (cat.stages.length > 0 && !cat.stages.includes(p.lifecycle_stage)) return false
        if (cat.keywords.length > 0) {
          const hay = `${p.title} ${p.primary_discipline}`.toLowerCase()
          if (!cat.keywords.some((k) => hay.includes(k.toLowerCase()))) return false
        }
      }
      if (q) {
        return (
          p.title.toLowerCase().includes(q) ||
          p.primary_discipline.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [libraryPapers, searchQuery, selectedCatId, shelfTaxonomy.categories])

  const filteredInsights = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return insightCards.filter(
      (c) =>
        !q ||
        c.title.toLowerCase().includes(q) ||
        (c.content_md || '').toLowerCase().includes(q),
    )
  }, [insightCards, searchQuery])

  const pendingInbox = inboxItems.filter((i) => i.status === 'pending')

  const canvasMinHeight = useMemo(() => {
    const ys = (activeBoard?.items || []).map((i) => i.pos_y + 210)
    return Math.max(540, ...ys)
  }, [activeBoard?.items])

  const canvasMinWidth = useMemo(() => {
    const xs = (activeBoard?.items || []).map((i) => i.pos_x + 275)
    return Math.max(600, ...xs)
  }, [activeBoard?.items])

  return (
    <div className="mx-auto max-w-[1440px] px-4 pt-8 pb-16 space-y-5">
      {/* Top Bar: Title, Board Switcher & Focus Toggle */}
      <div className="salon-surface rounded-3xl border border-[#c59b48]/40 bg-[#fffcf9]/92 px-5 py-4 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#d6336c] to-[#c59b48] text-white shadow">
            <Presentation className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-serif-display text-xl font-bold text-[#3d1e2b]">
              {isEn ? 'Organize Knowledge on the Glass Whiteboard' : '在白板上整理知識'}
            </h1>
            <p className="text-xs text-[#7d5a68]">
              {isEn
                ? 'Pick just the slice you need from your library, mark each role, and preview exactly what your AI assistant sees.'
                : '從大書庫挑出本次需要的局部知識切片，貼上角色標籤與備註，所見即所得整理給 AI 助手。'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={toggleGuide}
            aria-expanded={guideOpen}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3 py-2 text-xs font-semibold text-[#7c5615] hover:bg-amber-50 transition"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#c59b48]" />
            <span>
              {guideOpen
                ? isEn
                  ? 'Hide Guide'
                  : '收起用途與教學'
                : isEn
                ? 'Purpose & Guide'
                : '用途說明與教學'}
            </span>
            {guideOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {boards.length > 0 && (
            <select
              value={activeBoard?.id ?? ''}
              onChange={(e) => e.target.value && void selectBoard(e.target.value)}
              className="rounded-xl border border-[#c59b48]/45 bg-white px-3 py-2 text-xs font-semibold text-[#3d1e2b] shadow-xs"
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.is_active ? `★ ${b.title}` : b.title} ({b.item_count})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setNewModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isEn ? 'New Board' : '新建白板'}</span>
          </button>

          {activeBoard && (
            <>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void handleUpdateBoard({ is_active: !activeBoard.is_active })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    activeBoard.is_active
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-[#c59b48]/40 bg-white text-[#5b1831] hover:bg-rose-50'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {activeBoard.is_active
                      ? isEn
                        ? 'Active for External Agent'
                        : '已設為外部助手活躍白板'
                      : isEn
                      ? 'Set Active for Agent'
                      : '設為外部助手焦點'}
                  </span>
                </button>
                <HelpPopover
                  title={isEn ? 'Active Whiteboard Scope (MCP)' : '什麼是「外部助手活躍白板」？'}
                  description={
                    isEn
                      ? 'When connected via MCP (Cursor, Claude, Antigravity), external AI agents will only read this active whiteboard instead of mixing in your entire library.'
                      : '當你透過 MCP 連線外部 AI（如 Cursor、Claude、Antigravity）時，系統只會讓外部助手看到這張活躍白板的資料邊界，避免全書庫雜訊干擾。'
                  }
                  bullets={
                    isEn
                      ? [
                          'Only one whiteboard is active at a time.',
                          'If you copy the Briefing Pack manually to a web AI, you do not need MCP setup.',
                        ]
                      : [
                          '同時只會有一張白板處於活躍焦點狀態，可隨時切換。',
                          '若你只是「一鍵複製簡報包」貼到網頁版 AI，不需開啟 MCP 也能直接使用。',
                        ]
                  }
                />
              </div>

              <button
                type="button"
                onClick={() => void handleDeleteBoard()}
                title={isEn ? 'Delete this board' : '刪除目前白板'}
                className="rounded-xl border border-rose-200 bg-white p-2 text-rose-700 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Collapsible Purpose Description & Usage Tutorial */}
      {guideOpen && (
        <div className="rounded-3xl border border-[#c59b48]/45 bg-gradient-to-br from-[#fffdf8] via-[#fff9fb] to-[#fbf4e6]/85 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 max-w-3xl">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#c59b48]/40 bg-[#fffaf0] px-2.5 py-0.5 text-[11px] font-semibold text-[#8c5a18]">
                <Sparkles className="h-3 w-3 text-[#c59b48]" />
                <span>{isEn ? 'Purpose & Walkthrough' : '用途說明與使用教學'}</span>
              </div>
              <h2 className="font-serif-display text-base sm:text-lg font-bold text-[#3d1e2b]">
                {isEn
                  ? 'What Is This For? — Curate a Focused Knowledge Slice Before Talking to AI'
                  : '為什麼要用「整理知識」？—— 大書庫、小切片的透明 AI 備料桌'}
              </h2>
              <p className="text-xs text-[#5e3646] leading-relaxed">
                {isEn
                  ? 'When your library holds dozens or thousands of papers, handing everything to an AI causes noise, misquotes, or black-box guessing. Use this glass whiteboard to pick only the 3–15 items needed for one task, label how each item should be treated, preview the exact compiled text, and deliver it cleanly—either by one-click copy to any web AI, or via MCP to an external agent.'
                  : '當個人書庫累積了數十甚至上千篇資料，直接讓 AI 搜尋全庫容易混入無關雜訊、斷章取義或遺漏前提。你可以為單一研究或寫作任務開一張「玻璃白板」，只挑出需要的 3～15 份資料，標註立場與關聯、所見即所得預覽 AI 會收到的簡報，再「一鍵複製」貼給任何網頁 AI，或交給已連線的 MCP 外部助手精準取用。'}
              </p>
            </div>
            <button
              type="button"
              onClick={closeGuide}
              aria-label={isEn ? 'Close guide' : '收起教學'}
              className="rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* 3-Card Core Value */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-2xl border border-[#c59b48]/30 bg-white/90 p-3.5 space-y-1">
              <div className="font-bold text-[#9d174d]">
                {isEn ? '1. Isolate Noise by Task' : '一、依任務切出乾淨邊界'}
              </div>
              <p className="text-[11px] text-[#5e3646] leading-relaxed">
                {isEn
                  ? 'Keep separate boards for thesis chapters, reports, or self-study topics so unrelated papers never pollute your current AI discussion.'
                  : '為碩論章節、報告企畫或跨領域自學各自建立白板；彼此互不干擾，無需重新整理整座書庫分類。'}
              </p>
            </div>
            <div className="rounded-2xl border border-[#c59b48]/30 bg-white/90 p-3.5 space-y-1">
              <div className="font-bold text-[#6b3f1c]">
                {isEn ? '2. Transparent Role Control' : '二、人主導立場，拒絕黑箱改寫'}
              </div>
              <p className="text-[11px] text-[#5e3646] leading-relaxed">
                {isEn
                  ? 'Tell the AI which papers are core baselines, counterarguments, analogies, or notes-only—and check the exact compiled Markdown before sharing.'
                  : '明確告訴 AI 哪些資料是核心依據、哪些負責挑錯或只取類比骨架；交付前可逐字預覽並勾選／隱藏個別卡片。'}
              </p>
            </div>
            <div className="rounded-2xl border border-[#c59b48]/30 bg-white/90 p-3.5 space-y-1">
              <div className="font-bold text-sky-900">
                {isEn ? '3. Works With Any AI or MCP' : '三、零門檻複製，也支援 MCP 連線'}
              </div>
              <p className="text-[11px] text-[#5e3646] leading-relaxed">
                {isEn
                  ? 'No technical setup required: copy the compiled briefing into ChatGPT, Claude, or Gemini, or set an active board for your MCP client.'
                  : '不懂技術也能用：右側「一鍵複製簡報包」可直接貼進任何 AI 對話框；進階用戶可再搭配 MCP 讓外部助手即時讀取。'}
              </p>
            </div>
          </div>

          {/* 4-Step Usage Tutorial */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-[#3d1e2b]">
              {isEn ? '4-Step Quick Tutorial' : '四步驟使用教學（對應下方左・中・右三欄）'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-2xl border border-rose-200/80 bg-white p-3 space-y-1">
                <div className="font-bold text-[#9d174d]">
                  {isEn ? 'Step 1 · Pick Materials (Left)' : '步驟 1｜選書上板（左欄）'}
                </div>
                <p className="text-[11px] text-[#5e3646] leading-relaxed">
                  {isEn
                    ? 'Click "New Board" to pick a template, or click "+ Pin" on books, insight cards, or entire shelf categories on the left.'
                    : '點上方「新建白板」挑一個場景範本，或直接在左側「選書籃」點「+ 貼上白板」（尚無白板時會自動建立）。'}
                </p>
              </div>
              <div className="rounded-2xl border border-[#c59b48]/35 bg-white p-3 space-y-1">
                <div className="font-bold text-[#6b3f1c]">
                  {isEn ? 'Step 2 · Tag & Connect (Center)' : '步驟 2｜標註與連線（中欄）'}
                </div>
                <p className="text-[11px] text-[#5e3646] leading-relaxed">
                  {isEn
                    ? 'Drag cards freely, choose a role tag, jot a key note, click 🔗 to link cards (Supports / Contradicts / Extends / Analogous), or click 👁️ to mute.'
                    : '拖曳卡片自由擺位（或按「整理排版」）；切換角色便利貼並寫一句備註，點 🔗 連向另一張卡標記支持／反對／延伸／類比，點 👁️ 可暫時隱藏。'}
                </p>
              </div>
              <div className="rounded-2xl border border-sky-200 bg-white p-3 space-y-1">
                <div className="font-bold text-sky-900">
                  {isEn ? 'Step 3 · Preview & Copy (Right)' : '步驟 3｜選視角並交付（右欄）'}
                </div>
                <p className="text-[11px] text-[#5e3646] leading-relaxed">
                  {isEn
                    ? 'Switch between Rigorous Academic, Report, or Plain Analogies, add a handoff note, inspect token count, and click "One-Click Copy Briefing Pack".'
                    : '在白板頂端切換「嚴謹學術／報告寫作／白話共學」視角與「交辦一句話」，在右側確認預覽與 Token 數後，按「一鍵複製整理好的簡報包」。'}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-200 bg-white p-3 space-y-1">
                <div className="font-bold text-emerald-900">
                  {isEn ? 'Step 4 · Librarian & Inbox' : '步驟 4｜管理員與收件匣'}
                </div>
                <p className="text-[11px] text-[#5e3646] leading-relaxed">
                  {isEn
                    ? 'Click "Summon AI Librarian" (bottom-right) to find missing books or audit blind spots. External agent drafts wait in "Return Inbox" for your approval.'
                    : '想補找漏網好書或檢查缺漏反方時，點右下角「呼叫 AI 圖書管理員」；外部助手寫回的草稿會停在「歸還收件匣」等你拍板。'}
                </p>
              </div>
            </div>
          </div>

          {/* Role Tags Quick Reference + Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#c59b48]/25 pt-3">
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#5e3646]">
              <span className="font-semibold text-[#3d1e2b]">
                {isEn ? 'Role tags:' : '角色標籤說明：'}
              </span>
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[#9d174d]">
                {isEn ? '📌 Must-Follow (core baseline)' : '📌 核心基準：主要理論依據'}
              </span>
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-900">
                {isEn ? "⚔️ Devil's Advocate (find flaws)" : '⚔️ 反方檢核：專找反例與限制'}
              </span>
              <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-sky-800">
                {isEn ? '💡 Analogy Only (structure only)' : '💡 跨領域借鏡：只取解題骨架'}
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-900">
                {isEn ? '📝 Notes Only (my notes only)' : '📝 僅用我的筆記：不展開全文'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <Link
                to="/settings/mcp"
                className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#5b1831] hover:bg-rose-50 transition"
              >
                <span>{isEn ? 'External MCP Connection Settings' : '外部代理 (MCP) 連線設定'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={closeGuide}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:brightness-105"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isEn ? 'Got it, Start Organizing' : '我知道了，開始整理'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 inline-flex items-center gap-2 rounded-full border border-[#c59b48]/60 bg-[#fffcf9]/95 px-4 py-2 text-xs font-semibold text-[#5b1831] shadow-xl">
          <Check className="h-3.5 w-3.5 text-[#d6336c]" />
          <span>{toast}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-24 text-sm text-[#7d5a68] gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{isEn ? 'Opening your glass whiteboard...' : '正在擦亮玻璃白板…'}</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Column 1: Left Basket & Shelf Drawer */}
          <section className="lg:col-span-3 rounded-3xl border border-[#c59b48]/35 bg-[#fffcf9]/92 p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <h2 className="font-serif-display text-sm font-bold text-[#3d1e2b]">
                  {isEn ? 'Library Basket' : '選書籃與分類抽屜'}
                </h2>
                <HelpPopover
                  title={isEn ? 'How to Pick Materials' : '左側「選書籃」怎麼用？'}
                  description={
                    isEn
                      ? 'Pick individual books, insight cards synthesized in the Collision Lab, or pin an entire shelf category as a knowledge slice.'
                      : '可從「我的藏書」單篇挑選、貼入你在雙論文討論沉澱的「想法卡片」，或從「書架分類」把某個主題區塊整類貼上白板。'
                  }
                  bullets={
                    isEn
                      ? [
                          'If no board exists yet, clicking "+ Pin" creates one automatically.',
                          'Pinning only references your library—it never copies or alters originals.',
                        ]
                      : [
                          '若尚未建立白板，直接點「+ 貼上白板」系統會自動幫你開新白板。',
                          '貼上白板只是選取引用，不會搬動或改寫書庫原檔。',
                        ]
                  }
                />
              </div>
              <span className="text-[11px] text-[#7d5a68]">
                {libraryPapers.length} {isEn ? 'books' : '篇'}
              </span>
            </div>

            <div className="flex rounded-xl bg-[#fbf6ec] p-1 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setSourceTab('papers')}
                className={`flex-1 rounded-lg py-1.5 transition ${
                  sourceTab === 'papers'
                    ? 'bg-white text-[#9d174d] shadow-xs font-semibold'
                    : 'text-[#6e4556]'
                }`}
              >
                {isEn ? 'Books' : '我的藏書'}
              </button>
              <button
                type="button"
                onClick={() => setSourceTab('insights')}
                className={`flex-1 rounded-lg py-1.5 transition ${
                  sourceTab === 'insights'
                    ? 'bg-white text-[#9d174d] shadow-xs font-semibold'
                    : 'text-[#6e4556]'
                }`}
              >
                {isEn ? 'Insights' : '想法卡片'}
              </button>
              <button
                type="button"
                onClick={() => setSourceTab('categories')}
                className={`flex-1 rounded-lg py-1.5 transition ${
                  sourceTab === 'categories'
                    ? 'bg-white text-[#9d174d] shadow-xs font-semibold'
                    : 'text-[#6e4556]'
                }`}
              >
                {isEn ? 'Shelves' : '書架分類'}
              </button>
            </div>

            {sourceTab !== 'categories' && (
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#9f7d8b]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isEn ? 'Filter title or field...' : '搜尋標題或領域…'}
                  className="w-full rounded-xl border border-[#c59b48]/35 bg-white pl-8 pr-3 py-1.5 text-xs text-[#3d1e2b]"
                />
              </div>
            )}

            {sourceTab === 'papers' && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCatId('all')}
                    className={`rounded-full px-2.5 py-0.5 text-[10px] border transition ${
                      selectedCatId === 'all'
                        ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] font-semibold'
                        : 'border-[#c59b48]/30 bg-white text-[#6e4556]'
                    }`}
                  >
                    {isEn ? 'All' : '全部'}
                  </button>
                  {shelfTaxonomy.categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCatId(cat.id)}
                      className={`rounded-full px-2.5 py-0.5 text-[10px] border transition ${
                        selectedCatId === cat.id
                          ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] font-semibold'
                          : 'border-[#c59b48]/30 bg-white text-[#6e4556]'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>

                <div className="max-h-[470px] overflow-y-auto space-y-2 pr-1">
                  {filteredPapers.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[#8d6b78]">
                      {isEn ? 'No matching papers found.' : '書庫裡暫無符合條件的藏書。'}
                    </p>
                  ) : (
                    filteredPapers.map((p) => {
                      const pinned = pinnedRefSet.has(`paper:${p.id}`)
                      return (
                        <div
                          key={p.id}
                          className="rounded-2xl border border-[#c59b48]/25 bg-white p-2.5 space-y-1.5 hover:border-[#c59b48]/60 transition"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-xs font-semibold text-[#3d1e2b] line-clamp-2 leading-snug">
                              {p.title}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] text-[#7d5a68] truncate">
                              <BookOpen className="inline h-2.5 w-2.5 mr-1" />
                              {p.primary_discipline}
                            </span>
                            <button
                              type="button"
                              disabled={pinned}
                              onClick={() => void handleAddItem('paper', p.id, p.title)}
                              className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-semibold transition ${
                                pinned
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-[#fceef3] text-[#9d174d] hover:bg-rose-200/70'
                              }`}
                            >
                              {pinned
                                ? isEn
                                  ? 'Pinned'
                                  : '已在板上'
                                : isEn
                                ? '+ Pin'
                                : '+ 貼上白板'}
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </>
            )}

            {sourceTab === 'insights' && (
              <div className="max-h-[490px] overflow-y-auto space-y-2 pr-1">
                {filteredInsights.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#8d6b78]">
                    {isEn ? 'No insight cards yet.' : '目前尚無想法卡片，可在雙論文討論或閱讀中沉澱。'}
                  </p>
                ) : (
                  filteredInsights.map((c) => {
                    const pinned = pinnedRefSet.has(`insight_card:${c.id}`)
                    return (
                      <div
                        key={c.id}
                        className="rounded-2xl border border-[#c59b48]/25 bg-white p-2.5 space-y-1.5"
                      >
                        <div className="text-xs font-semibold text-[#3d1e2b] flex items-center gap-1.5">
                          <Lightbulb className="h-3.5 w-3.5 shrink-0 text-[#c59b48]" />
                          <span className="line-clamp-2">{c.title}</span>
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={pinned}
                            onClick={() => void handleAddItem('insight_card', c.id, c.title)}
                            className={`rounded-lg px-2 py-1 text-[10px] font-semibold ${
                              pinned
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-[#fceef3] text-[#9d174d] hover:bg-rose-200/70'
                            }`}
                          >
                            {pinned ? (isEn ? 'Pinned' : '已在板上') : isEn ? '+ Pin' : '+ 貼上白板'}
                          </button>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            )}

            {sourceTab === 'categories' && (
              <div className="max-h-[490px] overflow-y-auto space-y-2 pr-1">
                {shelfTaxonomy.categories.map((cat) => {
                  const pinned = pinnedRefSet.has(`category:${cat.id}`)
                  return (
                    <div
                      key={cat.id}
                      className="rounded-2xl border border-[#c59b48]/25 bg-white p-3 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-3 w-3 rounded-full shrink-0"
                          style={{ backgroundColor: cat.colorHex }}
                        />
                        <span className="text-xs font-semibold text-[#3d1e2b] truncate">
                          <FolderOpen className="inline h-3 w-3 mr-1 text-[#c59b48]" />
                          {cat.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={pinned}
                        onClick={() => void handleAddItem('category', cat.id, cat.name)}
                        className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-semibold ${
                          pinned
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-[#fceef3] text-[#9d174d] hover:bg-rose-200/70'
                        }`}
                      >
                        {pinned ? (isEn ? 'Pinned' : '已在板上') : isEn ? '+ Pin Slice' : '+ 整類貼上'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Column 2: Center Frosted Glass Whiteboard */}
          <section className="lg:col-span-5 rounded-3xl border border-[#c59b48]/45 bg-gradient-to-br from-white/85 via-[#fffcf9]/80 to-[#fbf6ec]/75 backdrop-blur-md p-4 shadow-md space-y-3">
            {!activeBoard ? (
              <div className="py-16 px-4 text-center space-y-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fceef3] text-[#9d174d]">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div className="space-y-1">
                  <h3 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
                    {isEn ? 'Pick a Scene Template to Begin' : '選擇一個場景範本，展開你的玻璃白板'}
                  </h3>
                  <p className="text-xs text-[#7d5a68]">
                    {isEn
                      ? 'Start from a ready-made study template or click any book on the left.'
                      : '不用重新分類整座書庫，選好手邊任務需要的幾篇資料擺上白板即可。'}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setNewTemplate(tpl.id)
                        setNewTitle(isEn ? tpl.title_en : tpl.title_zh)
                        setNewDesc(isEn ? tpl.description_en : tpl.description_zh)
                        setNewModalOpen(true)
                      }}
                      className="rounded-2xl border border-[#c59b48]/35 bg-white/90 p-3 hover:border-[#d6336c]/50 hover:bg-[#fff8fa] transition space-y-1"
                    >
                      <div className="text-xs font-bold text-[#5b1831]">
                        {isEn ? tpl.title_en : tpl.title_zh}
                      </div>
                      <div className="text-[11px] text-[#7d5a68] leading-snug">
                        {isEn ? tpl.description_en : tpl.description_zh}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {/* Lens Switcher + Arrange + Link Mode */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {LENS_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        title={isEn ? opt.hintEn : opt.hintZh}
                        onClick={() => void handleUpdateBoard({ briefing_lens: opt.id })}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition ${
                          activeBoard.briefing_lens === opt.id
                            ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] shadow-xs'
                            : 'border-[#c59b48]/30 bg-white/80 text-[#6e4556] hover:bg-white'
                        }`}
                      >
                        {isEn ? opt.en : opt.zh}
                      </button>
                    ))}
                    <HelpPopover
                      title={isEn ? 'Briefing Lens & Card Controls' : '編譯視角與白板卡片操作'}
                      description={
                        isEn
                          ? 'Briefing lenses change how your pinned materials are structured in the right-hand preview without altering your source papers.'
                          : '切換上方「編譯視角」會即時改變右側簡報的整理語氣與結構，完全不會改動你的原始論文與筆記。'
                      }
                      bullets={
                        isEn
                          ? [
                              'Rigorous Academic: forbids silent rewriting and keeps citations/counterpoints.',
                              'Report & Writing: groups into claims, evidence, and caveats.',
                              'Plain Analogies: uses your familiar domains for intuitive explanation.',
                              'On each card: drag header to move, 🔗 to connect two cards, 👁️ to mute temporarily.',
                            ]
                          : [
                              '嚴謹學術視角：禁止擅自改寫，保留原文定位與衝突點。',
                              '報告／寫作邏輯：依論點、證據與警示整理，方便寫報告。',
                              '白話共學視角：帶入你熟悉的領域背景做白話類比。',
                              '卡片上：按住頂部拖移、點 🔗 與他卡連線（點擊線上標籤可刪除）、點 👁️ 暫時隱藏。',
                            ]
                      }
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    {linkingFromId && (
                      <select
                        value={linkRelation}
                        onChange={(e) => setLinkRelation(e.target.value as BoardLinkRelation)}
                        className="rounded-lg border border-[#c59b48]/40 bg-white px-2 py-1 text-[10px] font-semibold text-[#5b1831]"
                      >
                        {LINK_RELATIONS.map((r) => (
                          <option key={r.id} value={r.id}>
                            {isEn ? r.en : r.zh}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleAutoArrange()}
                      className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/35 bg-white/85 px-2.5 py-1 text-[11px] font-medium text-[#5b1831] hover:bg-white"
                    >
                      <LayoutGrid className="h-3 w-3" />
                      <span>{isEn ? 'Tidy' : '整理排版'}</span>
                    </button>
                  </div>
                </div>

                {/* Handoff Note */}
                <div className="rounded-2xl border border-[#c59b48]/30 bg-white/80 px-3 py-2 flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-[#9d174d] shrink-0">
                    {isEn ? 'Note to AI:' : '交辦一句話：'}
                  </span>
                  <input
                    type="text"
                    defaultValue={activeBoard.handoff_note}
                    key={activeBoard.id}
                    onBlur={(e) => {
                      if (e.target.value !== activeBoard.handoff_note) {
                        void handleUpdateBoard({ handoff_note: e.target.value })
                      }
                    }}
                    placeholder={
                      isEn
                        ? 'e.g., Compare assumptions first before suggesting implementation'
                        : '例如：先比對這幾篇的前提差異與盲點，再給建議…'
                    }
                    className="flex-1 bg-transparent text-xs text-[#3d1e2b] placeholder:text-[#a88995] focus:outline-none"
                  />
                </div>

                {linkingFromId && (
                  <div className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-1.5 text-[11px] text-sky-900 flex items-center justify-between">
                    <span>
                      {isEn
                        ? 'Click another card on the glass whiteboard to draw a connection.'
                        : '請點選白板上的另一張卡片完成連線，或點右側取消。'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setLinkingFromId(null)}
                      className="font-semibold underline"
                    >
                      {isEn ? 'Cancel' : '取消'}
                    </button>
                  </div>
                )}

                {/* Glass Whiteboard Canvas */}
                <div
                  ref={canvasRef}
                  className="relative overflow-auto rounded-2xl border border-white/90 bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.92),rgba(251,246,236,0.78))] shadow-inner"
                  style={{ height: '500px' }}
                >
                  <div
                    className="relative"
                    style={{
                      width: `${canvasMinWidth}px`,
                      height: `${canvasMinHeight}px`,
                      backgroundImage:
                        'radial-gradient(rgba(197, 155, 72, 0.22) 1px, transparent 1px)',
                      backgroundSize: '22px 22px',
                    }}
                  >
                    {/* SVG Connector Lines */}
                    <svg
                      className="pointer-events-none absolute inset-0"
                      width={canvasMinWidth}
                      height={canvasMinHeight}
                    >
                      {(activeBoard.links || []).map((lk, idx) => {
                        const s = activeBoard.items.find((i) => i.id === lk.source_item_id)
                        const t = activeBoard.items.find((i) => i.id === lk.target_item_id)
                        if (!s || !t) return null
                        const x1 = s.pos_x + 125
                        const y1 = s.pos_y + 85
                        const x2 = t.pos_x + 125
                        const y2 = t.pos_y + 85
                        const mx = (x1 + x2) / 2
                        const my = (y1 + y2) / 2 - 24
                        const relMeta =
                          LINK_RELATIONS.find((r) => r.id === lk.relation) ?? LINK_RELATIONS[0]
                        return (
                          <g key={`${lk.source_item_id}-${lk.target_item_id}-${idx}`}>
                            <path
                              d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
                              fill="none"
                              stroke={relMeta.color}
                              strokeWidth={2}
                              strokeDasharray="5 4"
                              opacity={0.75}
                            />
                            <g
                              className="pointer-events-auto cursor-pointer"
                              onClick={() => void handleRemoveLink(lk.source_item_id, lk.target_item_id)}
                            >
                              <rect
                                x={mx - 22}
                                y={my - 10}
                                width={44}
                                height={20}
                                rx={10}
                                fill="#fffcf9"
                                stroke={relMeta.color}
                                strokeWidth={1}
                              />
                              <text
                                x={mx}
                                y={my + 4}
                                textAnchor="middle"
                                fontSize={10}
                                fontWeight={600}
                                fill={relMeta.color}
                              >
                                {isEn ? relMeta.en : relMeta.zh}
                              </text>
                            </g>
                          </g>
                        )
                      })}
                    </svg>

                    {activeBoard.items.length === 0 && (
                      <div className="flex h-full items-center justify-center p-8 text-center text-xs text-[#8d6b78]">
                        {isEn
                          ? 'Your glass whiteboard is clean. Pin books or insight cards from the left basket!'
                          : '這面玻璃白板還是空的，從左側「選書籃」點選幾篇藏書或想法卡貼上來吧！'}
                      </div>
                    )}

                    {activeBoard.items.map((it) => {
                      const stCfg = STANCE_CONFIG[it.stance] || STANCE_CONFIG.must_follow
                      const isLinkSrc = linkingFromId === it.id
                      return (
                        <div
                          key={it.id}
                          onClick={() => {
                            if (linkingFromId) {
                              void handleCardConnect(it.id)
                            }
                          }}
                          style={{ left: `${it.pos_x}px`, top: `${it.pos_y}px` }}
                          className={`absolute w-[252px] rounded-2xl border bg-white/92 backdrop-blur-md p-3 shadow-md transition-opacity ${
                            stCfg.borderClass
                          } ${!it.included_in_briefing ? 'opacity-50' : ''} ${
                            isLinkSrc ? 'ring-2 ring-sky-400' : ''
                          } ${linkingFromId && !isLinkSrc ? 'cursor-crosshair hover:ring-2 hover:ring-[#d6336c]' : ''}`}
                        >
                          {/* Draggable Sticky Header */}
                          <div
                            onMouseDown={(e) => {
                              if (linkingFromId) return
                              dragRef.current = {
                                itemId: it.id,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                origX: it.pos_x,
                                origY: it.pos_y,
                              }
                            }}
                            className="flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing pb-1.5 border-b border-[#c59b48]/15"
                          >
                            <select
                              value={it.stance}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                void handleUpdateItem(it.id, {
                                  stance: e.target.value as BoardStance,
                                })
                              }
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${stCfg.badgeClass}`}
                            >
                              {(Object.keys(STANCE_CONFIG) as BoardStance[]).map((st) => (
                                <option key={st} value={st}>
                                  {isEn ? STANCE_CONFIG[st].en : STANCE_CONFIG[st].zh}
                                </option>
                              ))}
                            </select>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                title={isEn ? 'Connect to another card' : '連向另一張卡片'}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setLinkingFromId(isLinkSrc ? null : it.id)
                                }}
                                className={`rounded-md p-1 hover:bg-sky-50 ${
                                  isLinkSrc ? 'text-sky-600' : 'text-[#8d6b78]'
                                }`}
                              >
                                <Link2 className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title={
                                  it.included_in_briefing
                                    ? isEn
                                      ? 'Included in briefing'
                                      : '點擊暫時從簡報隱藏'
                                    : isEn
                                    ? 'Muted from briefing'
                                    : '已暫時隱藏（點擊恢復納入）'
                                }
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void handleUpdateItem(it.id, {
                                    included_in_briefing: !it.included_in_briefing,
                                  })
                                }}
                                className="rounded-md p-1 text-[#8d6b78] hover:bg-rose-50"
                              >
                                {it.included_in_briefing ? (
                                  <Eye className="h-3 w-3" />
                                ) : (
                                  <EyeOff className="h-3 w-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void handleDeleteItem(it.id)
                                }}
                                className="rounded-md p-1 text-[#8d6b78] hover:bg-rose-50 hover:text-rose-700"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          <div className="mt-2 text-xs font-bold text-[#3d1e2b] line-clamp-2 leading-snug">
                            {it.ref_title}
                          </div>

                          <textarea
                            rows={2}
                            defaultValue={it.user_note}
                            key={`${it.id}-${it.user_note}`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            onBlur={(e) => {
                              if (e.target.value !== it.user_note) {
                                void handleUpdateItem(it.id, { user_note: e.target.value })
                              }
                            }}
                            placeholder={
                              isEn ? 'Why did I pin this?...' : '寫一句這份資料的重點或備註…'
                            }
                            className="mt-2 w-full resize-none rounded-xl border border-[#c59b48]/25 bg-[#fbf6ec]/60 px-2.5 py-1.5 text-[11px] text-[#4e2d3b] placeholder:text-[#a88995] focus:outline-none focus:border-[#c59b48]"
                          />
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            )}
          </section>

          {/* Column 3: WYSIWYG Preview & Return Inbox */}
          <section className="lg:col-span-4 rounded-3xl border border-[#c59b48]/35 bg-[#fffcf9]/92 p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex rounded-xl bg-[#fbf6ec] p-1 text-xs font-medium flex-1">
                <button
                  type="button"
                  onClick={() => setRightTab('preview')}
                  className={`flex-1 rounded-lg py-1.5 transition ${
                    rightTab === 'preview'
                      ? 'bg-white text-[#9d174d] shadow-xs font-semibold'
                      : 'text-[#6e4556]'
                  }`}
                >
                  {isEn ? 'Agent View Preview' : '助手視角預覽'}
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('inbox')}
                  className={`flex-1 rounded-lg py-1.5 transition inline-flex items-center justify-center gap-1.5 ${
                    rightTab === 'inbox'
                      ? 'bg-white text-[#9d174d] shadow-xs font-semibold'
                      : 'text-[#6e4556]'
                  }`}
                >
                  <Inbox className="h-3.5 w-3.5" />
                  <span>{isEn ? 'Return Inbox' : '歸還收件匣'}</span>
                  {pendingInbox.length > 0 && (
                    <span className="rounded-full bg-[#d6336c] px-1.5 py-0.2 text-[10px] text-white">
                      {pendingInbox.length}
                    </span>
                  )}
                </button>
              </div>
              <HelpPopover
                title={isEn ? 'Preview & Return Inbox' : '助手視角預覽 ＆ 歸還收件匣'}
                description={
                  isEn
                    ? 'Preview shows the exact Briefing Pack your AI will receive. Return Inbox holds drafts submitted by external MCP agents until you approve them.'
                    : '「助手視角預覽」所見即所得呈現 AI 實際會收到的內容；「歸還收件匣」則暫存外部助手討論出的結論草稿，由你審核後才寫入書庫。'
                }
                bullets={
                  isEn
                    ? [
                        'One-Click Copy works with any web chat AI (ChatGPT, Claude, Gemini).',
                        'Inbox drafts never modify your Knowledge Map or notes without your click.',
                      ]
                    : [
                        '「一鍵複製」不需設定 MCP，可直接貼進 ChatGPT、Claude 或 Gemini。',
                        '收件匣內的草稿在未經你點選核可前，絕不會擅自改動你的星圖或筆記。',
                      ]
                }
              />
            </div>

            {rightTab === 'preview' ? (
              briefing ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#c59b48]/25 bg-[#fbf6ec]/70 px-3 py-2 text-[11px] text-[#5b1831]">
                    <span>
                      {isEn
                        ? `${briefing.included_count} items · ~${briefing.total_chars} chars (~${briefing.estimated_tokens} tokens)`
                        : `共納入 ${briefing.included_count} 項知識 · 約 ${briefing.total_chars} 字（約 ${briefing.estimated_tokens} tokens）`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewRawMd((v) => !v)}
                      className="font-semibold text-[#9d174d] hover:underline"
                    >
                      {previewRawMd
                        ? isEn
                          ? 'Formatted'
                          : '排版閱讀'
                        : isEn
                        ? 'Markdown'
                        : '檢視原文'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyBriefing}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6b252b] to-[#9d174d] px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:brightness-110 transition"
                  >
                    {copiedBriefing ? (
                      <>
                        <Check className="h-4 w-4" />
                        <span>{isEn ? 'Copied Briefing Pack!' : '已複製整份簡報包'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        <span>{isEn ? 'One-Click Copy Briefing Pack' : '一鍵複製整理好的簡報包'}</span>
                      </>
                    )}
                  </button>

                  <div className="max-h-[450px] overflow-y-auto rounded-2xl border border-[#c59b48]/25 bg-white p-3.5">
                    {previewRawMd ? (
                      <pre className="whitespace-pre-wrap text-[11px] leading-relaxed text-[#3d1e2b] font-mono">
                        {briefing.briefing_md}
                      </pre>
                    ) : (
                      <MarkdownMath content={briefing.briefing_md} />
                    )}
                  </div>
                </div>
              ) : (
                <div className="py-16 text-center text-xs text-[#8d6b78]">
                  {isEn
                    ? 'Select or create a whiteboard to preview the compiled briefing.'
                    : '建立白板並貼上幾份知識後，這裡會透明呈現工作助手實際看到的內容。'}
                </div>
              )
            ) : (
              <div className="max-h-[520px] overflow-y-auto space-y-2.5 pr-1">
                {pendingInbox.length === 0 ? (
                  <div className="py-14 text-center text-xs text-[#8d6b78] space-y-1">
                    <p>{isEn ? 'Return inbox is clear.' : '歸還收件匣目前沒有待審項目。'}</p>
                    <p className="text-[11px]">
                      {isEn
                        ? 'External agent drafts and librarian supplement suggestions appear here for your approval.'
                        : '外部助手討論出的結論草稿或管理員補書建議，都會先停在這裡等你拍板。'}
                    </p>
                  </div>
                ) : (
                  pendingInbox.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-2xl border border-[#c59b48]/35 bg-white p-3 space-y-2 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-bold text-[#3d1e2b]">{entry.title}</div>
                        <span className="shrink-0 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-800 border border-sky-200">
                          {entry.source_agent}
                        </span>
                      </div>
                      {entry.content_md && (
                        <div className="text-[11px] text-[#5e3646] line-clamp-4 leading-relaxed">
                          {entry.content_md}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleReviewInbox(entry.id, 'approve_to_board')}
                          className="rounded-lg bg-[#fceef3] px-2.5 py-1 text-[10px] font-semibold text-[#9d174d] hover:bg-rose-200/70"
                        >
                          {isEn ? 'Pin to Board' : '貼上白板'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReviewInbox(entry.id, 'approve_to_nebula')}
                          className="rounded-lg bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-900 border border-amber-200 hover:bg-amber-100"
                        >
                          {isEn ? 'Save to Nebula' : '收入星圖'}
                        </button>
                        {(entry.suggested_paper_id || entry.source_paper_ids.length > 0) && (
                          <button
                            type="button"
                            onClick={() => void handleReviewInbox(entry.id, 'approve_to_paper_note')}
                            className="rounded-lg bg-sky-50 px-2.5 py-1 text-[10px] font-semibold text-sky-800 border border-sky-200 hover:bg-sky-100"
                          >
                            {isEn ? 'Save as Paper Note' : '存為論文筆記'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleReviewInbox(entry.id, 'dismiss')}
                          className="rounded-lg bg-stone-100 px-2.5 py-1 text-[10px] font-medium text-stone-600 hover:bg-stone-200"
                        >
                          {isEn ? 'Dismiss' : '略過'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Quiet Standby AI Librarian Floating Call Button (stacked cleanly above Roam Hall toggle) */}
      <button
        type="button"
        onClick={() => setLibrarianOpen(true)}
        className="fixed bottom-[4.5rem] right-5 z-30 inline-flex items-center gap-2 rounded-full border border-[#c59b48]/60 bg-[#fffcf9]/95 px-4 py-2 text-xs font-semibold text-[#5b1831] shadow-xl backdrop-blur-md hover:bg-[#fff6f9] hover:scale-[1.02] transition"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-[#6b252b] to-[#c59b48] text-white">
          <Bot className="h-3.5 w-3.5" />
        </span>
        <span>{isEn ? 'Summon AI Librarian' : '呼叫 AI 圖書管理員'}</span>
      </button>

      {/* New Whiteboard Modal */}
      {newModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/35 px-4 backdrop-blur-sm"
          onClick={() => setNewModalOpen(false)}
        >
          <form
            onSubmit={handleCreateBoard}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-3xl border border-[#c59b48]/50 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
                {isEn ? 'Create Glass Whiteboard' : '新建整理知識白板'}
              </h3>
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="rounded-xl p-1 text-[#7d5a68] hover:bg-rose-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setNewTemplate(tpl.id)
                    if (!newTitle.trim()) {
                      setNewTitle(isEn ? tpl.title_en : tpl.title_zh)
                    }
                  }}
                  className={`rounded-2xl border p-2.5 text-left transition ${
                    newTemplate === tpl.id
                      ? 'border-[#d6336c] bg-[#fceef3]'
                      : 'border-[#c59b48]/30 bg-white hover:bg-rose-50/40'
                  }`}
                >
                  <div className="text-xs font-bold text-[#3d1e2b]">
                    {isEn ? tpl.title_en : tpl.title_zh}
                  </div>
                  <div className="text-[10px] text-[#7d5a68] mt-0.5 line-clamp-2">
                    {isEn ? tpl.description_en : tpl.description_zh}
                  </div>
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#5b1831]">
                {isEn ? 'Whiteboard Title' : '白板主題名稱'}
              </label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={isEn ? 'e.g., Chapter 3 Literature Synthesis' : '例如：碩論第三章文獻比對'}
                className="w-full rounded-xl border border-[#c59b48]/40 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#5b1831]">
                {isEn ? 'Goal / Notes (Optional)' : '目標說明（選填）'}
              </label>
              <textarea
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="w-full rounded-xl border border-[#c59b48]/40 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b]"
              >
                {isEn ? 'Cancel' : '取消'}
              </button>
              <button
                type="submit"
                disabled={creating || !newTitle.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
              >
                {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isEn ? 'Create' : '建立白板'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
