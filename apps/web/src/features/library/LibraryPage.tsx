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
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'

export interface PaperListItem {
  id: string
  source_type: string
  external_id: string | null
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
    label: '待探索星塵',
    icon: Sparkles,
    badge: 'bg-slate-800 text-slate-300 border-slate-700',
  },
  star: {
    label: '精讀恆星',
    icon: Star,
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  transformed: {
    label: '已轉化產出',
    icon: Zap,
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
} as const

export function LibraryPage() {
  const { user } = useAuthStore()
  const navigate = useNavigate()

  const [papers, setPapers] = useState<PaperListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [stageFilter, setStageFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [urlInput, setUrlInput] = useState('')
  const [importing, setImporting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')

  const loadPapers = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (stageFilter !== 'all') params.set('lifecycle_stage', stageFilter)
      if (query.trim()) params.set('q', query.trim())
      const list = await apiFetch<PaperListItem[]>(`/api/v1/papers?${params.toString()}`)
      setPapers(list)
    } catch (err) {
      setError(err instanceof Error ? err.message : '載入文獻失敗')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPapers()
  }, [stageFilter])

  const uploadPdfFile = async (file: File) => {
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
      setError(err instanceof Error ? err.message : 'PDF 匯入失敗')
    } finally {
      setImporting(false)
    }
  }

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (f) uploadPdfFile(f)
  }

  const handleDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files?.[0]
    if (f && f.name.toLowerCase().endsWith('.pdf')) {
      uploadPdfFile(f)
    } else if (f) {
      setError('目前僅支援匯入 PDF 檔案')
    }
  }

  const handleUrlImport = async (e: FormEvent) => {
    e.preventDefault()
    if (!urlInput.trim()) return
    setImporting(true)
    setError('')
    try {
      const created = await apiFetch<PaperListItem>('/api/v1/papers/import-url', {
        method: 'POST',
        body: JSON.stringify({ url_or_id: urlInput.trim() }),
      })
      setUrlInput('')
      navigate(`/papers/${created.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '網址匯入失敗')
    } finally {
      setImporting(false)
    }
  }

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/v1/papers/${id}`, { method: 'DELETE' })
    setPapers((prev) => prev.filter((p) => p.id !== id))
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
      {/* Header & Onboarding Context Pill */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">個人學術文獻庫</h1>
          <p className="mt-1 text-sm text-slate-400">
            類比母語：
            <span className="text-violet-300 font-medium">
              {user?.familiar_domains?.join('、') || '尚未設定'}
            </span>
            <span className="mx-2 text-slate-700">|</span>
            探索興趣：
            <span className="text-indigo-300">
              {user?.interest_domains?.slice(0, 3).join('、') || '尚未設定'}
            </span>
          </p>
        </div>
        <Link
          to="/settings/models"
          className="text-xs text-slate-400 hover:text-indigo-300 transition underline underline-offset-4"
        >
          檢查雲端 API 金鑰與模型建議 →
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
            <label className="cursor-pointer flex items-center gap-3 rounded-xl bg-indigo-600/20 border border-indigo-500/40 px-4 py-3 hover:bg-indigo-600/30 transition">
              <FileUp className="h-5 w-5 text-indigo-300 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-white">
                  {importing ? '正在解析版面...' : '上傳或拖曳論文 PDF'}
                </div>
                <div className="text-xs text-indigo-200/70">自動保留雙欄順序與公式結構</div>
              </div>
              <input
                type="file"
                accept=".pdf"
                onChange={handleFileInput}
                disabled={importing}
                className="hidden"
              />
            </label>
          </div>

          <form onSubmit={handleUrlImport} className="lg:col-span-7 flex gap-2">
            <div className="relative flex-1">
              <Link2 className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                disabled={importing}
                placeholder="貼上 arXiv ID / 連結（例如 1706.03762 或 https://arxiv.org/abs/...）"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={importing || !urlInput.trim()}
              className="rounded-xl bg-slate-800 border border-slate-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-700 transition disabled:opacity-40"
            >
              匯入
            </button>
          </form>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: '全部星體' },
            { id: 'stardust', label: '待探索星塵' },
            { id: 'star', label: '精讀恆星' },
            { id: 'transformed', label: '已轉化產出' },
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
              placeholder="搜尋標題、摘要或學科..."
              className="rounded-lg border border-slate-800 bg-slate-900/70 pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none w-56"
            />
          </div>
          <button
            onClick={loadPapers}
            className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            搜尋
          </button>
        </div>
      </div>

      {/* Paper Cards */}
      {loading ? (
        <div className="py-16 text-center text-sm text-slate-400">正在掃描星塵庫...</div>
      ) : papers.length === 0 ? (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/30 py-16 text-center space-y-2">
          <Sparkles className="h-8 w-8 text-indigo-400/60 mx-auto" />
          <div className="text-sm font-medium text-slate-200">星雲中還沒有文獻</div>
          <p className="text-xs text-slate-400">拖曳一篇陌生領域的 PDF 上來，體驗 15 秒降維翻譯。</p>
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
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${stage.badge}`}
                    >
                      <StageIcon className="h-3 w-3" />
                      {stage.label}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-slate-800/90 px-2 py-0.5 text-[11px] text-slate-400">
                        {paper.primary_discipline}
                      </span>
                      <button
                        onClick={() => handleDelete(paper.id)}
                        className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-400 transition"
                        title="刪除論文"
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
                      {paper.abstract || '點擊進入閱讀艙，立即生成 15 秒宏觀意象翻譯...'}
                    </p>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-500">
                  <span>{paper.published_year || 'PDF'} · {paper.external_id || 'Local Upload'}</span>
                  <Link
                    to={`/papers/${paper.id}`}
                    className="inline-flex items-center gap-1 font-medium text-indigo-400 hover:text-indigo-300"
                  >
                    進入閱讀艙 <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
