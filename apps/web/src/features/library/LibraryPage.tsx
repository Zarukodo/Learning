import { ChangeEvent, DragEvent, FormEvent, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  FileUp,
  Link2,
  Search,
  Sparkles,
  Star,
  Zap,
  Trash2,
  ArrowUpRight,
  AlertTriangle,
  Youtube,
  Globe,
  FileText,
  FolderKanban,
  LayoutGrid,
  Library,
  Network,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'
import { useI18nStore } from '../../stores/i18nStore'
import { useSpatialStore } from '../../stores/spatialStore'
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

  const [papers, setPapers] = useState<PaperListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [stageFilter, setStageFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [urlInput, setUrlInput] = useState('')
  const [importing, setImporting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [confirmDeletePaper, setConfirmDeletePaper] = useState<PaperListItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [viewMode, setViewMode] = useState<'desk' | 'shelf3d'>('desk')

  const loadPapers = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (stageFilter !== 'all') params.set('lifecycle_stage', stageFilter)
      if (query.trim()) params.set('q', query.trim())
      const list = await apiFetch<PaperListItem[]>(`/api/v1/papers?${params.toString()}`)
      setPapers(list)
      if (stageFilter === 'all' && !query.trim()) {
        useSpatialStore.getState().syncLibraryPapers(list)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.loadError'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPapers()
  }, [stageFilter])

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
      void useSpatialStore.getState().refreshShelves()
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
      void useSpatialStore.getState().refreshShelves()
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
      void useSpatialStore.getState().refreshShelves()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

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
        <div className="flex flex-wrap items-center gap-3">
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

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: t('library.filterAll') },
            { id: 'stardust', label: t('library.filterStardust') },
            { id: 'star', label: t('library.filterStar') },
            { id: 'transformed', label: t('library.filterTransformed') },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStageFilter(tab.id)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-medium transition ${
                stageFilter === tab.id
                  ? 'bg-[#d6336c] text-white shadow-sm'
                  : 'bg-[#fffcf9]/90 text-[#6e4556] border border-[#c59b48]/30 hover:border-[#d6336c]/50 hover:text-[#3d1e2b]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9e7c89]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadPapers()}
              placeholder={t('library.searchPlaceholder')}
              className="rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] pl-8 pr-3 py-1.5 text-xs text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none w-56"
            />
          </div>
          <button
            onClick={loadPapers}
            className="rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] px-3 py-1.5 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
          >
            {t('library.searchButton')}
          </button>
        </div>
      </div>

      {/* Paper Cards / 3D Gallery */}
      {loading ? (
        <div className="salon-surface rounded-3xl py-16 text-center text-sm text-[#5e3646]">{t('library.loading')}</div>
      ) : papers.length === 0 ? (
        <div className="salon-surface rounded-3xl py-16 text-center space-y-2">
          <Sparkles className="h-8 w-8 text-[#d6336c]/60 mx-auto" />
          <div className="font-serif-display text-base font-semibold text-[#3d1e2b]">{t('library.emptyTitle')}</div>
          <p className="text-xs text-[#7d5a68]">{t('library.emptyHint')}</p>
        </div>
      ) : viewMode === 'shelf3d' ? (
        <LibraryBookshelf3D papers={papers} onOpenPaper={(paperId) => navigate(`/papers/${paperId}`)} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {papers.map((paper) => {
            const stage = STAGE_META[paper.lifecycle_stage] || STAGE_META.stardust
            const StageIcon = stage.icon
            return (
              <div
                key={paper.id}
                className="group relative salon-surface rounded-2xl p-5 hover:border-[#d6336c]/45 hover:shadow-lg hover:shadow-rose-900/10 transition flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${stage.badge}`}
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

                <div className="mt-4 pt-3 border-t border-[#c59b48]/20 flex items-center justify-between text-xs text-[#7d5a68]">
                  <span className="truncate max-w-[220px]">
                    {paper.venue || paper.published_year || t('library.localUpload')}
                  </span>
                  <Link
                    to={`/papers/${paper.id}`}
                    className="inline-flex items-center gap-1 font-semibold text-[#d6336c] hover:text-[#be185d] shrink-0"
                  >
                    {t('library.openReader')} <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            )
          })}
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
