import { ChangeEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  Bot,
  FileText,
  FileUp,
  FolderKanban,
  Globe,
  Layers,
  LayoutGrid,
  Library,
  Link2,
  Loader2,
  MessageSquareText,
  Network,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  X,
  Youtube,
  Zap,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'
import { useI18nStore } from '../../stores/i18nStore'
import { useSpatialStore } from '../../stores/spatialStore'
import { classifyPaperToCategory, groupPapersByTaxonomy } from '../../utils/shelfTaxonomy'
import { LibraryBookshelf3D } from './LibraryBookshelf3D'

export interface PaperListItem {
  id: string
  source_type: string
  external_id: string | null
  source_url: string | null
  has_pdf: boolean
  title: string
  authors: string[]
  abstract: string
  published_year: number | null
  venue: string
  primary_discipline: string
  lifecycle_stage: 'stardust' | 'star' | 'transformed'
  parse_status: string
  macro_hook: string | null
  created_at: string
  updated_at: string
}

interface LibraryChatMatch {
  paper_id: string
  title: string
  primary_discipline: string
  lifecycle_stage: 'stardust' | 'star' | 'transformed'
  source_type: string
  published_year: number | null
  venue: string
  macro_hook: string | null
  reason: string
  score: number
}

interface LibraryChatTurn {
  id: string
  role: 'user' | 'assistant'
  content: string
  matches?: LibraryChatMatch[]
  used_llm?: boolean
  model_used?: string
}

type LibraryGroupMode = 'by_category' | 'by_stage' | 'flat'

const STAGE_META = {
  stardust: {
    labelKey: 'library.stageStardust',
    icon: Sparkles,
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  star: {
    labelKey: 'library.stageStar',
    icon: Star,
    badge: 'bg-amber-50 text-[#9a6b1b] border-[#c59b48]/45',
  },
  transformed: {
    labelKey: 'library.stageTransformed',
    icon: Zap,
    badge: 'bg-sky-50 text-sky-700 border-sky-200',
  },
} as const

function SourceBadge({ sourceType }: { sourceType: string }) {
  const t = useI18nStore((s) => s.t)
  if (sourceType === 'youtube') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-rose-100/80 px-1.5 py-0.5 text-[10px] font-medium text-rose-800 border border-rose-200">
        <Youtube className="h-3 w-3" /> YouTube
      </span>
    )
  }
  if (sourceType === 'bilibili') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-pink-100/80 px-1.5 py-0.5 text-[10px] font-medium text-pink-800 border border-pink-200">
        <Youtube className="h-3 w-3" /> Bilibili
      </span>
    )
  }
  if (sourceType === 'web_article') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 border border-sky-200">
        <Globe className="h-3 w-3" /> {t('library.sourceWebArticle')}
      </span>
    )
  }
  const labelMap: Record<string, string> = {
    arxiv: 'arXiv',
    upload_md: 'Markdown',
    upload_txt: 'TXT',
    upload_docx: 'DOCX',
    upload_epub: 'EPUB',
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-[#fceef3] px-1.5 py-0.5 text-[10px] font-medium text-[#6e4556] border border-rose-200/70">
      <FileText className="h-3 w-3" /> {labelMap[sourceType] || 'PDF'}
    </span>
  )
}

export function LibraryPage() {
  const { user } = useAuthStore()
  const { locale, t } = useI18nStore()
  const navigate = useNavigate()

  const {
    shelfTaxonomy,
    deskPaperIds,
    addDeskBook,
    removeDeskBook,
    syncLibraryPapers,
    refreshShelves,
  } = useSpatialStore()

  const [papers, setPapers] = useState<PaperListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [stageFilter, setStageFilter] = useState<string>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [groupMode, setGroupMode] = useState<LibraryGroupMode>('by_category')
  const [query, setQuery] = useState('')
  const [urlInput, setUrlInput] = useState('')
  const [importing, setImporting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [confirmDeletePaper, setConfirmDeletePaper] = useState<PaperListItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [viewMode, setViewMode] = useState<'desk' | 'shelf3d'>('desk')
  const [deskBusyId, setDeskBusyId] = useState<string | null>(null)

  // Conversational AI Library Finder
  const [chatOpen, setChatOpen] = useState(false)
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)
  const [chatTurns, setChatTurns] = useState<LibraryChatTurn[]>([])
  const chatEndRef = useRef<HTMLDivElement | null>(null)

  const loadAllPapers = async () => {
    setLoading(true)
    try {
      const list = await apiFetch<PaperListItem[]>('/api/v1/papers', { cache: 'no-store' })
      setPapers(list)
      syncLibraryPapers(list)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.loadError'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAllPapers()
    void refreshShelves()
  }, [])

  useEffect(() => {
    if (categoryFilter !== 'all' && !shelfTaxonomy.categories.some((c) => c.id === categoryFilter)) {
      setCategoryFilter('all')
    }
  }, [categoryFilter, shelfTaxonomy.categories])

  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [chatTurns, chatOpen])

  const deskPaperIdSet = useMemo(() => new Set(deskPaperIds), [deskPaperIds])
  const papersById = useMemo(() => new Map(papers.map((p) => [p.id, p])), [papers])

  const deskPapers = useMemo(() => {
    const ordered: PaperListItem[] = []
    for (const pid of deskPaperIds) {
      const p = papersById.get(pid)
      if (p) ordered.push(p)
    }
    return ordered
  }, [deskPaperIds, papersById])

  const filteredPapers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return papers.filter((p) => {
      if (stageFilter !== 'all' && p.lifecycle_stage !== stageFilter) return false
      if (categoryFilter !== 'all') {
        const cat = classifyPaperToCategory(p, shelfTaxonomy)
        if (cat.id !== categoryFilter) return false
      }
      if (q) {
        const hay = `${p.title} ${p.abstract} ${p.primary_discipline} ${p.venue} ${p.macro_hook || ''} ${(p.authors || []).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [papers, stageFilter, categoryFilter, query, shelfTaxonomy])

  const groupedByCategory = useMemo(
    () => groupPapersByTaxonomy(filteredPapers, shelfTaxonomy).filter((g) => g.papers.length > 0),
    [filteredPapers, shelfTaxonomy],
  )

  const groupedByStage = useMemo(() => {
    const order: Array<'star' | 'stardust' | 'transformed'> = ['star', 'stardust', 'transformed']
    return order
      .map((stage) => ({
        stage,
        meta: STAGE_META[stage],
        papers: filteredPapers.filter((p) => p.lifecycle_stage === stage),
      }))
      .filter((g) => g.papers.length > 0)
  }, [filteredPapers])

  const handleToggleDesk = async (paperId: string) => {
    setDeskBusyId(paperId)
    try {
      if (deskPaperIdSet.has(paperId)) {
        await removeDeskBook(paperId)
      } else {
        await addDeskBook(paperId)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.deskToggleError'))
    } finally {
      setDeskBusyId(null)
    }
  }

  const sendChatSearch = async (textOverride?: string) => {
    const text = (textOverride ?? chatInput).trim()
    if (!text || chatLoading) return

    const userTurn: LibraryChatTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
    }
    const historyPayload = chatTurns.slice(-8).map((turn) => ({
      role: turn.role,
      content: turn.content,
    }))
    setChatTurns((prev) => [...prev, userTurn])
    if (!textOverride) setChatInput('')
    setChatLoading(true)

    try {
      const res = await apiFetch<{
        reply: string
        matches: LibraryChatMatch[]
        used_llm: boolean
        model_used: string
      }>('/api/v1/papers/ai-search', {
        method: 'POST',
        body: JSON.stringify({
          query: text,
          history: historyPayload,
          top_k: 5,
        }),
      })
      const aiTurn: LibraryChatTurn = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        matches: res.matches,
        used_llm: res.used_llm,
        model_used: res.model_used,
      }
      setChatTurns((prev) => [...prev, aiTurn])
    } catch (err) {
      const aiTurn: LibraryChatTurn = {
        id: `err_${Date.now()}`,
        role: 'assistant',
        content: err instanceof Error ? err.message : t('library.aiSearchError'),
      }
      setChatTurns((prev) => [...prev, aiTurn])
    } finally {
      setChatLoading(false)
    }
  }

  const uploadDocumentFile = async (file: File) => {
    setImporting(true)
    setError('')
    try {
      const fd = new FormData()
      fd.append('file', file)
      const created = await apiFetch<PaperListItem>('/api/v1/papers/import', {
        method: 'POST',
        body: fd,
      })
      void refreshShelves()
      navigate(`/papers/${created.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.fileImportError'))
    } finally {
      setImporting(false)
    }
  }

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (f) uploadDocumentFile(f)
  }

  const handleDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files?.[0]
    const allowed = ['.pdf', '.md', '.markdown', '.txt', '.docx', '.epub']
    if (f && allowed.some((ext) => f.name.toLowerCase().endsWith(ext))) {
      uploadDocumentFile(f)
    } else if (f) {
      setError(t('library.unsupportedFileError'))
    }
  }

  const handleUrlImport = async (e: FormEvent) => {
    e.preventDefault()
    if (!urlInput.trim()) return
    setImporting(true)
    setError('')
    try {
      const created = await apiFetch<PaperListItem>('/api/v1/papers/import-url?background=true', {
        method: 'POST',
        body: JSON.stringify({ url_or_id: urlInput.trim() }),
      })
      setUrlInput('')
      void refreshShelves()
      navigate(`/papers/${created.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.urlImportError'))
    } finally {
      setImporting(false)
    }
  }

  const handleDelete = async (id: string) => {
    setDeleting(true)
    try {
      await apiFetch(`/api/v1/papers/${id}`, { method: 'DELETE' })
      setPapers((prev) => prev.filter((p) => p.id !== id))
      setConfirmDeletePaper(null)
      void refreshShelves()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

  const renderPaperCard = (paper: PaperListItem) => {
    const stage = STAGE_META[paper.lifecycle_stage] || STAGE_META.stardust
    const StageIcon = stage.icon
    const shelfCat = classifyPaperToCategory(paper, shelfTaxonomy)
    const onDesk = deskPaperIdSet.has(paper.id)

    return (
      <div
        key={paper.id}
        className="group relative salon-surface rounded-2xl p-5 hover:border-[#d6336c]/45 hover:shadow-lg hover:shadow-rose-900/10 transition flex flex-col justify-between"
      >
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white shadow-sm"
                style={{ backgroundColor: shelfCat.colorHex }}
              >
                {shelfCat.name}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${stage.badge}`}
              >
                <StageIcon className="h-3 w-3" />
                {t(stage.labelKey)}
              </span>
              <SourceBadge sourceType={paper.source_type} />
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-[#fffaf0] border border-[#c59b48]/30 px-2 py-0.5 text-[11px] text-[#8f6318]">
                {paper.primary_discipline}
              </span>
              <button
                type="button"
                onClick={() => setConfirmDeletePaper(paper)}
                className="opacity-0 group-hover:opacity-100 text-[#9e7c89] hover:text-[#d6336c] transition"
                title={t('library.deleteBtnTooltip')}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <Link
            to={`/papers/${paper.id}`}
            className="block font-serif-display text-base font-bold text-[#3d1e2b] group-hover:text-[#be185d] transition line-clamp-2"
          >
            {paper.title}
          </Link>

          {paper.macro_hook ? (
            <p className="mt-2.5 rounded-xl bg-[#fceef3]/75 border border-rose-200/80 px-3 py-2 text-xs text-[#5e3646] leading-relaxed">
              💡 {paper.macro_hook}
            </p>
          ) : (
            <p className="mt-2 text-xs text-[#7d5a68] line-clamp-3 leading-relaxed">
              {paper.abstract || t('library.abstractFallback')}
            </p>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-[#c59b48]/20 flex flex-wrap items-center justify-between gap-2 text-xs text-[#7d5a68]">
          <span className="truncate max-w-[160px]">
            {paper.venue || paper.published_year || t('library.localUpload')}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={deskBusyId === paper.id}
              onClick={() => void handleToggleDesk(paper.id)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                onDesk
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-[#c59b48]/35 bg-white text-[#5e3646] hover:bg-amber-50'
              }`}
              title={onDesk ? t('library.removeFromDeskTooltip') : t('library.putOnDeskTooltip')}
            >
              {deskBusyId === paper.id ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : onDesk ? (
                <BookmarkCheck className="h-3 w-3" />
              ) : (
                <BookmarkPlus className="h-3 w-3" />
              )}
              {onDesk ? t('library.onDeskBadge') : t('library.putOnDeskBtn')}
            </button>
            <Link
              to={`/papers/${paper.id}`}
              className="inline-flex items-center gap-1 font-semibold text-[#d6336c] hover:text-[#be185d]"
            >
              {t('library.openReader')} <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const starterPrompts = [
    t('library.aiStarter1'),
    t('library.aiStarter2'),
    t('library.aiStarter3'),
  ]

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-6">
      {/* Header & Onboarding Context Pill */}
      <div className="salon-surface rounded-3xl p-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-serif-display text-3xl font-bold text-[#3d1e2b] tracking-tight">{t('library.title')}</h1>
          <p className="mt-1.5 text-sm text-[#5e3646]">
            {t('library.familiarPrefix')}
            <span className="text-[#9d174d] font-medium">
              {user?.familiar_domains?.join(locale === 'en' ? ', ' : '、') || t('library.unset')}
            </span>
            <span className="mx-2 text-[#c59b48]/60">|</span>
            {t('library.interestPrefix')}
            <span className="text-sky-700 font-medium">
              {user?.interest_domains?.slice(0, 3).join(locale === 'en' ? ', ' : '、') || t('library.unset')}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setChatOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold shadow-sm transition ${
              chatOpen
                ? 'border-[#d6336c] bg-[#d6336c] text-white'
                : 'border-[#d6336c]/40 bg-[#fceef3] text-[#9d174d] hover:bg-rose-100'
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5" />
            {t('library.aiSearchToggleBtn')}
          </button>
          <Link
            to="/nebula"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#d6336c]/35 bg-[#fceef3] px-3 py-1.5 text-xs font-semibold text-[#9d174d] shadow-sm hover:bg-rose-100 transition"
          >
            <Network className="h-3.5 w-3.5 text-[#d6336c]" />
            {t('nav.nebula')}
          </Link>
          <button
            type="button"
            onClick={() => useSpatialStore.getState().setTaxonomyOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-[#fbf6ec] px-3 py-1.5 text-xs font-semibold text-[#5b3318] shadow-sm hover:bg-[#f3e6cf] transition"
          >
            <FolderKanban className="h-3.5 w-3.5 text-[#8c5628]" />
            {t('nav.stationTaxonomyTitle')}
          </button>
          <div className="inline-flex rounded-xl bg-[#fceef3] p-1 border border-[#c59b48]/30 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('desk')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                viewMode === 'desk' ? 'bg-[#d6336c] text-white shadow-sm' : 'text-[#6e4556] hover:text-[#3d1e2b]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {t('library.viewDesk')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('shelf3d')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                viewMode === 'shelf3d' ? 'bg-[#d6336c] text-white shadow-sm' : 'text-[#6e4556] hover:text-[#3d1e2b]'
              }`}
            >
              <Library className="h-3.5 w-3.5" />
              {t('library.viewShelf3d')}
            </button>
          </div>
          <Link
            to="/settings/models"
            className="text-xs text-[#7d5a68] hover:text-[#d6336c] transition underline underline-offset-4"
          >
            {t('library.aiSettingsLink')}
          </Link>
        </div>
      </div>

      {/* Conversational AI Library Search Panel */}
      {chatOpen && (
        <section className="salon-surface rounded-3xl border-[#d6336c]/35 bg-gradient-to-br from-[#fffcf9] via-[#fff7fa] to-[#fffaf0] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#d6336c] to-[#ec4899] text-white shadow-sm">
                <Bot className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                  {t('library.aiSearchTitle')}
                </h2>
                <p className="text-[11px] text-[#7d5a68]">{t('library.aiSearchSubtitle')}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {chatTurns.length > 0 && (
                <button
                  type="button"
                  onClick={() => setChatTurns([])}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1 text-[11px] text-[#6e4556] hover:bg-rose-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t('library.aiSearchClear')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                className="rounded-lg p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
                aria-label={t('common.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {chatTurns.length === 0 ? (
            <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-3">
              <p className="text-xs text-[#5e3646]">{t('library.aiSearchEmptyHint')}</p>
              <div className="flex flex-wrap gap-1.5">
                {starterPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void sendChatSearch(p)}
                    className="rounded-xl border border-[#d6336c]/25 bg-[#fceef3]/75 px-3 py-1.5 text-[11px] text-[#9d174d] hover:bg-rose-100 transition text-left"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto space-y-3 pr-1">
              {chatTurns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                      turn.role === 'user'
                        ? 'bg-[#d6336c] text-white'
                        : 'border border-[#c59b48]/30 bg-white text-[#3d1e2b] shadow-sm space-y-3'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{turn.content}</p>

                    {turn.matches && turn.matches.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                        {turn.matches.map((m) => {
                          const linkedPaper = papersById.get(m.paper_id)
                          const cat = linkedPaper ? classifyPaperToCategory(linkedPaper, shelfTaxonomy) : null
                          const stage = STAGE_META[m.lifecycle_stage] || STAGE_META.stardust
                          const onDesk = deskPaperIdSet.has(m.paper_id)
                          return (
                            <div
                              key={m.paper_id}
                              className="rounded-xl border border-[#c59b48]/30 bg-[#fffcf9] p-3 space-y-2"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                {cat && (
                                  <span
                                    className="rounded-full px-2 py-0.5 font-semibold text-white"
                                    style={{ backgroundColor: cat.colorHex }}
                                  >
                                    {cat.name}
                                  </span>
                                )}
                                <span className={`rounded-full border px-2 py-0.5 font-medium ${stage.badge}`}>
                                  {t(stage.labelKey)}
                                </span>
                                <span className="text-[#8f6318]">{m.primary_discipline}</span>
                              </div>
                              <Link
                                to={`/papers/${m.paper_id}`}
                                className="block font-serif-display text-xs font-bold text-[#3d1e2b] hover:text-[#be185d] line-clamp-2"
                              >
                                {m.title}
                              </Link>
                              {m.reason && (
                                <p className="text-[11px] text-[#5e3646] leading-relaxed">{m.reason}</p>
                              )}
                              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#c59b48]/15">
                                <button
                                  type="button"
                                  disabled={deskBusyId === m.paper_id}
                                  onClick={() => void handleToggleDesk(m.paper_id)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                                    onDesk
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                      : 'border-[#c59b48]/35 bg-white text-[#5e3646] hover:bg-amber-50'
                                  }`}
                                >
                                  {onDesk ? (
                                    <BookmarkCheck className="h-3 w-3" />
                                  ) : (
                                    <BookmarkPlus className="h-3 w-3" />
                                  )}
                                  {onDesk ? t('library.onDeskBadge') : t('library.putOnDeskBtn')}
                                </button>
                                <Link
                                  to={`/papers/${m.paper_id}`}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#d6336c] hover:text-[#be185d]"
                                >
                                  {t('library.openReader')}
                                  <ArrowUpRight className="h-3 w-3" />
                                </Link>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {chatLoading && (
                <div className="flex items-center gap-2 text-xs text-[#7d5a68] px-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#d6336c]" />
                  <span>{t('library.aiSearching')}</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void sendChatSearch()
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              disabled={chatLoading}
              placeholder={t('library.aiSearchPlaceholder')}
              className="flex-1 rounded-xl border border-[#c59b48]/40 bg-white px-3.5 py-2 text-xs text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
            />
            <button
              type="submit"
              disabled={chatLoading || !chatInput.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              {t('library.aiSearchSend')}
            </button>
          </form>
        </section>
      )}

      {/* Dedicated Section: Currently Reading on the Desk ("當下在看的書") */}
      {viewMode === 'desk' && !loading && (
        <section className="salon-surface rounded-3xl border-[#d6336c]/35 bg-gradient-to-br from-[#fffcf9] via-[#fff6f9] to-[#fffaf2] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#fceef3] border border-[#d6336c]/30 text-[#be185d]">
                <BookOpen className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b] flex items-center gap-2">
                  {t('library.deskSectionTitle')}
                  <span className="rounded-full bg-[#fceef3] border border-[#d6336c]/25 px-2 py-0.5 text-[11px] font-semibold text-[#9d174d]">
                    {deskPapers.length}
                  </span>
                </h2>
                <p className="text-[11px] text-[#7d5a68]">{t('library.deskSectionDesc')}</p>
              </div>
            </div>
          </div>

          {deskPapers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#c59b48]/40 bg-white/75 px-4 py-5 text-center text-xs text-[#7d5a68]">
              {t('library.deskSectionEmpty')}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {deskPapers.map((paper) => {
                const shelfCat = classifyPaperToCategory(paper, shelfTaxonomy)
                const stage = STAGE_META[paper.lifecycle_stage] || STAGE_META.stardust
                const StageIcon = stage.icon
                return (
                  <div
                    key={paper.id}
                    className="rounded-2xl border border-[#c59b48]/35 bg-white/95 p-4 shadow-sm flex flex-col justify-between gap-3 hover:border-[#d6336c]/45 transition"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                          style={{ backgroundColor: shelfCat.colorHex }}
                        >
                          {shelfCat.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${stage.badge}`}
                        >
                          <StageIcon className="h-3 w-3" />
                          {t(stage.labelKey)}
                        </span>
                        <SourceBadge sourceType={paper.source_type} />
                      </div>
                      <Link
                        to={`/papers/${paper.id}`}
                        className="block font-serif-display text-sm font-bold text-[#3d1e2b] hover:text-[#be185d] line-clamp-2 leading-snug"
                      >
                        {paper.title}
                      </Link>
                      {paper.macro_hook ? (
                        <p className="text-[11px] text-[#5e3646] line-clamp-2 leading-relaxed">
                          💡 {paper.macro_hook}
                        </p>
                      ) : (
                        <p className="text-[11px] text-[#7d5a68] line-clamp-2 leading-relaxed">
                          {paper.abstract || t('library.abstractFallback')}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#c59b48]/20">
                      <button
                        type="button"
                        disabled={deskBusyId === paper.id}
                        onClick={() => void handleToggleDesk(paper.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1 text-[11px] text-[#7d5a68] hover:bg-rose-50 hover:text-[#be185d] disabled:opacity-50"
                      >
                        <X className="h-3 w-3" />
                        {t('library.removeFromDeskBtn')}
                      </button>
                      <Link
                        to={`/papers/${paper.id}`}
                        className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:brightness-105"
                      >
                        {t('library.continueReadingBtn')}
                        <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* Import Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`salon-surface rounded-3xl border-2 border-dashed p-6 transition ${
          dragging
            ? 'border-[#d6336c] bg-rose-50/95'
            : 'border-[#c59b48]/45 hover:border-[#d6336c]/55'
        }`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-5 flex items-center gap-4">
            <label className="cursor-pointer flex items-center gap-3 rounded-2xl bg-[#fceef3] border border-[#d6336c]/30 px-4 py-3 hover:bg-rose-100/80 transition w-full sm:w-auto shadow-sm">
              <FileUp className="h-5 w-5 text-[#d6336c] shrink-0" />
              <div>
                <div className="text-sm font-semibold text-[#3d1e2b]">
                  {importing ? t('library.uploading') : t('library.uploadTitle')}
                </div>
                <div className="text-xs text-[#7d5a68]">{t('library.uploadHint')}</div>
              </div>
              <input
                type="file"
                accept=".pdf,.md,.markdown,.txt,.docx,.epub"
                onChange={handleFileInput}
                disabled={importing}
                className="hidden"
              />
            </label>
          </div>

          <div className="lg:col-span-7 space-y-1.5">
            <form onSubmit={handleUrlImport} className="flex gap-2">
              <div className="relative flex-1">
                <Link2 className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9e7c89]" />
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  disabled={importing}
                  placeholder={t('library.urlPlaceholder')}
                  className="w-full rounded-xl border border-[#c59b48]/35 bg-white pl-10 pr-4 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={importing || !urlInput.trim()}
                className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 transition disabled:opacity-40 whitespace-nowrap"
              >
                {importing ? t('library.importing') : t('library.importButton')}
              </button>
            </form>
            <p className="text-[11px] text-[#7d5a68] pl-1">
              {t('library.urlHint')}
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Filters, Category Pills, Grouping Toggle & Search */}
      <div className="salon-surface rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-3 justify-between items-stretch lg:items-center">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: t('library.filterAll') },
              { id: 'stardust', label: t('library.filterStardust') },
              { id: 'star', label: t('library.filterStar') },
              { id: 'transformed', label: t('library.filterTransformed') },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStageFilter(tab.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                  stageFilter === tab.id
                    ? 'bg-[#d6336c] text-white shadow-sm'
                    : 'bg-[#fffcf9]/90 text-[#6e4556] border border-[#c59b48]/30 hover:border-[#d6336c]/50 hover:text-[#3d1e2b]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Grouping Mode Toggle */}
            <div className="inline-flex items-center rounded-xl bg-[#fceef3]/75 p-1 border border-[#c59b48]/30 text-[11px]">
              <Layers className="h-3.5 w-3.5 text-[#9a6b1b] mx-1.5" />
              {(
                [
                  { id: 'by_category', label: t('library.groupByCategory') },
                  { id: 'by_stage', label: t('library.groupByStage') },
                  { id: 'flat', label: t('library.groupFlat') },
                ] as const
              ).map((gm) => (
                <button
                  key={gm.id}
                  type="button"
                  onClick={() => setGroupMode(gm.id)}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    groupMode === gm.id
                      ? 'bg-[#d6336c] text-white shadow-sm'
                      : 'text-[#6e4556] hover:text-[#3d1e2b]'
                  }`}
                >
                  {gm.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9e7c89]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('library.searchPlaceholder')}
                className="rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] pl-8 pr-7 py-1.5 text-xs text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none w-52 sm:w-56"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9e7c89] hover:text-[#3d1e2b]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Bookshelf Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#c59b48]/20">
          <span className="text-[11px] font-medium text-[#7d5a68] mr-1">
            {t('library.shelfCategoryLabel')}
          </span>
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
              categoryFilter === 'all'
                ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d]'
                : 'border-[#c59b48]/30 bg-white text-[#6e4556] hover:bg-rose-50'
            }`}
          >
            {t('library.filterAll')} ({papers.length})
          </button>
          {shelfTaxonomy.categories.map((cat) => {
            const count = papers.filter((p) => classifyPaperToCategory(p, shelfTaxonomy).id === cat.id).length
            const active = categoryFilter === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                  active
                    ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d]'
                    : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
                }`}
              >
                <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: cat.colorHex }} />
                <span>{cat.name}</span>
                <span className="text-[10px] opacity-75">({count})</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Paper Cards / Categorized Groups / 3D Gallery */}
      {loading ? (
        <div className="salon-surface rounded-3xl py-16 text-center text-sm text-[#5e3646]">{t('library.loading')}</div>
      ) : filteredPapers.length === 0 ? (
        <div className="salon-surface rounded-3xl py-16 text-center space-y-2">
          <Sparkles className="h-8 w-8 text-[#d6336c]/60 mx-auto" />
          <div className="font-serif-display text-base font-semibold text-[#3d1e2b]">
            {papers.length === 0 ? t('library.emptyTitle') : t('library.emptyFilterTitle')}
          </div>
          <p className="text-xs text-[#7d5a68]">
            {papers.length === 0 ? t('library.emptyHint') : t('library.emptyFilterHint')}
          </p>
        </div>
      ) : viewMode === 'shelf3d' ? (
        <LibraryBookshelf3D papers={filteredPapers} onOpenPaper={(paperId) => navigate(`/papers/${paperId}`)} />
      ) : groupMode === 'by_category' ? (
        <div className="space-y-6">
          {groupedByCategory.map((group) => (
            <section key={group.category.id} className="space-y-3">
              <div className="salon-surface rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-3.5 w-3.5 rounded-full shrink-0 shadow-sm"
                    style={{ backgroundColor: group.category.colorHex }}
                  />
                  <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                    {group.category.name}
                  </h3>
                  <span className="rounded-full bg-[#fceef3] border border-rose-200 px-2 py-0.5 text-[11px] font-medium text-[#9d174d]">
                    {group.papers.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => useSpatialStore.getState().setTaxonomyOpen(true)}
                  className="text-[11px] text-[#7d5a68] hover:text-[#d6336c] underline underline-offset-4"
                >
                  {t('library.manageShelfRules')}
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {group.papers.map((paper) => renderPaperCard(paper))}
              </div>
            </section>
          ))}
        </div>
      ) : groupMode === 'by_stage' ? (
        <div className="space-y-6">
          {groupedByStage.map((group) => {
            const StageIcon = group.meta.icon
            return (
              <section key={group.stage} className="space-y-3">
                <div className="salon-surface rounded-2xl px-4 py-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${group.meta.badge}`}
                    >
                      <StageIcon className="h-3.5 w-3.5" />
                      {t(group.meta.labelKey)}
                    </span>
                    <span className="text-xs text-[#7d5a68]">({group.papers.length})</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {group.papers.map((paper) => renderPaperCard(paper))}
                </div>
              </section>
            )
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPapers.map((paper) => renderPaperCard(paper))}
        </div>
      )}

      {confirmDeletePaper && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/35 px-4 backdrop-blur-sm"
          onClick={() => !deleting && setConfirmDeletePaper(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-[#c59b48]/45 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-rose-100 p-2.5 text-[#d6336c] shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">{t('library.deleteModalTitle')}</h3>
                <p className="text-xs text-[#5e3646] leading-relaxed break-words">
                  「{confirmDeletePaper.title}」
                </p>
                <p className="text-xs text-[#7d5a68] leading-relaxed">
                  {t('library.deleteModalDesc')}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeletePaper(null)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => handleDelete(confirmDeletePaper.id)}
                className="rounded-xl bg-[#d6336c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#be185d] disabled:opacity-50"
              >
                {deleting ? t('common.deleting') : t('library.confirmDelete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
