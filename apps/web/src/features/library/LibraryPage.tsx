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
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'
import { useI18nStore } from '../../stores/i18nStore'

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
    badge: 'bg-slate-800 text-slate-300 border-slate-700',
  },
  star: {
    labelKey: 'library.stageStar',
    icon: Star,
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  transformed: {
    labelKey: 'library.stageTransformed',
    icon: Zap,
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
} as const

function SourceBadge({ sourceType }: { sourceType: string }) {
  const t = useI18nStore((s) => s.t)
  if (sourceType === 'youtube') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300 border border-rose-500/30">
        <Youtube className="h-3 w-3" /> YouTube
      </span>
    )
  }
  if (sourceType === 'bilibili') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-pink-500/15 px-1.5 py-0.5 text-[10px] text-pink-300 border border-pink-500/30">
        <Youtube className="h-3 w-3" /> Bilibili
      </span>
    )
  }
  if (sourceType === 'web_article') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-300 border border-cyan-500/30">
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
    <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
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

  const loadPapers = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (stageFilter !== 'all') params.set('lifecycle_stage', stageFilter)
      if (query.trim()) params.set('q', query.trim())
      const list = await apiFetch<PaperListItem[]>(`/api/v1/papers?${params.toString()}`)
      setPapers(list)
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
    } catch (err) {
      setError(err instanceof Error ? err.message : t('library.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
      {/* Header & Onboarding Context Pill */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">{t('library.title')}</h1>
          <p className="mt-1 text-sm text-slate-400">
            {t('library.familiarPrefix')}
            <span className="text-violet-300 font-medium">
              {user?.familiar_domains?.join(locale === 'en' ? ', ' : '、') || t('library.unset')}
            </span>
            <span className="mx-2 text-slate-700">|</span>
            {t('library.interestPrefix')}
            <span className="text-indigo-300">
              {user?.interest_domains?.slice(0, 3).join(locale === 'en' ? ', ' : '、') || t('library.unset')}
            </span>
          </p>
        </div>
        <Link
          to="/settings/models"
          className="text-xs text-slate-400 hover:text-indigo-300 transition underline underline-offset-4"
        >
          {t('library.aiSettingsLink')}
        </Link>
      </div>

      {/* Import Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-2xl border-2 border-dashed p-6 transition ${
          dragging
            ? 'border-indigo-400 bg-indigo-500/10'
            : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
        }`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-5 flex items-center gap-4">
            <label className="cursor-pointer flex items-center gap-3 rounded-xl bg-indigo-600/20 border border-indigo-500/40 px-4 py-3 hover:bg-indigo-600/30 transition w-full sm:w-auto">
              <FileUp className="h-5 w-5 text-indigo-300 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-white">
                  {importing ? t('library.uploading') : t('library.uploadTitle')}
                </div>
                <div className="text-xs text-indigo-200/70">{t('library.uploadHint')}</div>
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
                <Link2 className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  disabled={importing}
                  placeholder={t('library.urlPlaceholder')}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/70 pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={importing || !urlInput.trim()}
                className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 transition disabled:opacity-40 whitespace-nowrap"
              >
                {importing ? t('library.importing') : t('library.importButton')}
              </button>
            </form>
            <p className="text-[11px] text-slate-500 pl-1">
              {t('library.urlHint')}
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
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
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                stageFilter === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900/70 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadPapers()}
              placeholder={t('library.searchPlaceholder')}
              className="rounded-lg border border-slate-800 bg-slate-900/70 pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none w-56"
            />
          </div>
          <button
            onClick={loadPapers}
            className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            {t('library.searchButton')}
          </button>
        </div>
      </div>

      {/* Paper Cards */}
      {loading ? (
        <div className="py-16 text-center text-sm text-slate-400">{t('library.loading')}</div>
      ) : papers.length === 0 ? (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/30 py-16 text-center space-y-2">
          <Sparkles className="h-8 w-8 text-indigo-400/60 mx-auto" />
          <div className="text-sm font-medium text-slate-200">{t('library.emptyTitle')}</div>
          <p className="text-xs text-slate-400">{t('library.emptyHint')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {papers.map((paper) => {
            const stage = STAGE_META[paper.lifecycle_stage] || STAGE_META.stardust
            const StageIcon = stage.icon
            return (
              <div
                key={paper.id}
                className="group relative rounded-2xl border border-slate-800/90 bg-slate-900/60 p-5 hover:border-indigo-500/40 hover:bg-slate-900/90 transition flex flex-col justify-between"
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
                      <span className="rounded-md bg-slate-800/90 px-2 py-0.5 text-[11px] text-slate-400">
                        {paper.primary_discipline}
                      </span>
                      <button
                        onClick={() => setConfirmDeletePaper(paper)}
                        className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-400 transition"
                        title={t('library.deleteBtnTooltip')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <Link
                    to={`/papers/${paper.id}`}
                    className="block text-base font-semibold text-slate-100 group-hover:text-indigo-300 transition line-clamp-2"
                  >
                    {paper.title}
                  </Link>

                  {paper.macro_hook ? (
                    <p className="mt-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 px-3 py-2 text-xs text-indigo-200 leading-relaxed">
                      💡 {paper.macro_hook}
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-slate-400 line-clamp-3 leading-relaxed">
                      {paper.abstract || t('library.abstractFallback')}
                    </p>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-500">
                  <span className="truncate max-w-[220px]">
                    {paper.venue || paper.published_year || t('library.localUpload')}
                  </span>
                  <Link
                    to={`/papers/${paper.id}`}
                    className="inline-flex items-center gap-1 font-medium text-indigo-400 hover:text-indigo-300 shrink-0"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 px-4 backdrop-blur-sm"
          onClick={() => !deleting && setConfirmDeletePaper(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-slate-900 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-rose-500/15 p-2.5 text-rose-400 shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="text-base font-semibold text-white">{t('library.deleteModalTitle')}</h3>
                <p className="text-xs text-slate-300 leading-relaxed break-words">
                  「{confirmDeletePaper.title}」
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {t('library.deleteModalDesc')}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeletePaper(null)}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => handleDelete(confirmDeletePaper.id)}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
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
