import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Compass,
  Eye,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Target,
  ThumbsDown,
  X,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import {
  CatalogPreview,
  DailyRecommendation,
  useDiscoveryStore,
} from '../../stores/discoveryStore'

const PIPELINE_STEPS: Array<{ key: string; label: string; stages: string[] }> = [
  { key: 'plan', label: '規劃關鍵字', stages: ['starting', 'planning_queries'] },
  { key: 'collect', label: '採集雙軌文獻', stages: ['collecting_sources', 'collecting_fallback'] },
  { key: 'index', label: '書庫種子索引', stages: ['indexing_library'] },
  { key: 'stage1', label: '領域向量粗篩', stages: ['stage1_domain_filter'] },
  { key: 'skeleton', label: '抽取問題骨架', stages: ['stage2_skeletons'] },
  { key: 'struct', label: '結構向量比對', stages: ['stage2_structure_embed'] },
  { key: 'rerank', label: '撰寫白話橋樑', stages: ['stage3_rerank'] },
]

function getStepOrder(stage: string): number {
  const idx = PIPELINE_STEPS.findIndex((s) => s.stages.includes(stage))
  return idx
}

export function DiscoveryPage() {
  const {
    data,
    loadingDaily,
    jobStatus,
    ratio,
    dailyCount,
    error,
    statusMsg,
    setRatio,
    setDailyCount,
    setData,
    setError,
    setStatusMsg,
    fetchDaily,
    syncStatus,
    startRefresh,
  } = useDiscoveryStore()

  const [busyCardId, setBusyCardId] = useState<string | null>(null)
  const [previewCard, setPreviewCard] = useState<{
    rec: DailyRecommendation
    preview: CatalogPreview
  } | null>(null)
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null)

  const [dismissTarget, setDismissTarget] = useState<DailyRecommendation | null>(null)
  const [dismissReason, setDismissReason] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())

  const isRefreshing = jobStatus?.status === 'running'

  useEffect(() => {
    void fetchDaily()
    void syncStatus()
  }, [fetchDaily, syncStatus])

  useEffect(() => {
    if (!isRefreshing) return
    const t = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [isRefreshing])

  const elapsedSeconds =
    isRefreshing && jobStatus?.started_at
      ? Math.max(0, Math.floor((nowMs - new Date(jobStatus.started_at).getTime()) / 1000))
      : 0

  const handleSaveToStardust = async (rec: DailyRecommendation) => {
    setBusyCardId(rec.id)
    setError('')
    try {
      const res = await apiFetch<{
        id: string
        feedback_status: 'saved'
        saved_paper_id: string | null
      }>(`/api/v1/discovery/recommendations/${rec.id}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ status: 'saved' }),
      })
      setData((prev) =>
        prev
          ? {
              ...prev,
              recommendations: prev.recommendations.map((item) =>
                item.id === rec.id
                  ? {
                      ...item,
                      feedback_status: 'saved',
                      saved_paper_id: res.saved_paper_id,
                    }
                  : item,
              ),
            }
          : prev,
      )
      setStatusMsg(`已將《${rec.catalog_paper.title}》收進「星塵」書庫，並複用既有問題骨架！`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '收入書庫失敗')
    } finally {
      setBusyCardId(null)
    }
  }

  const handleOpenPreview = async (rec: DailyRecommendation) => {
    if (rec.preview_json) {
      setPreviewCard({ rec, preview: rec.preview_json })
      return
    }
    setPreviewLoadingId(rec.id)
    setError('')
    try {
      const preview = await apiFetch<CatalogPreview>(
        `/api/v1/discovery/recommendations/${rec.id}/preview`,
        { method: 'POST' },
      )
      setData((prev) =>
        prev
          ? {
              ...prev,
              recommendations: prev.recommendations.map((item) =>
                item.id === rec.id ? { ...item, preview_json: preview } : item,
              ),
            }
          : prev,
      )
      setPreviewCard({ rec, preview })
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成宏觀預覽失敗')
    } finally {
      setPreviewLoadingId(null)
    }
  }

  const handleConfirmDismiss = async () => {
    if (!dismissTarget) return
    const target = dismissTarget
    setBusyCardId(target.id)
    setError('')
    try {
      await apiFetch(`/api/v1/discovery/recommendations/${target.id}/feedback`, {
        method: 'POST',
        body: JSON.stringify({
          status: 'dismissed',
          reason: dismissReason.trim() || undefined,
        }),
      })
      setData((prev) =>
        prev
          ? {
              ...prev,
              recommendations: prev.recommendations.map((item) =>
                item.id === target.id
                  ? {
                      ...item,
                      feedback_status: 'dismissed',
                      feedback_reason: dismissReason.trim() || null,
                    }
                  : item,
              ),
            }
          : prev,
      )
      setDismissTarget(null)
      setDismissReason('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交回饋失敗')
    } finally {
      setBusyCardId(null)
    }
  }

  const crossPct = Math.round(ratio * 100)
  const corePct = 100 - crossPct

  const visibleRecs = (data?.recommendations || []).filter(
    (r) => r.feedback_status !== 'dismissed',
  )
  const coreRecs = visibleRecs.filter((r) => r.track_type === 'core_deep_dive')
  const crossRecs = visibleRecs.filter((r) => r.track_type === 'cross_domain_isomorphic')
  const activeStepIdx = jobStatus ? getStepOrder(jobStatus.stage) : -1

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
      {/* Header & Dual-Track Control Cabin */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Phase 2 結構同構探索艙</span>
              {data && (
                <span className="rounded-full border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-300">
                  共用探索池 {data.catalog_size} 篇
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold text-white tracking-tight">每日雙軌探索推薦</h1>
            <p className="text-xs text-slate-400">
              不靠表面關鍵字，直接以去領域化「問題骨架」媒合不同學科的高同構解法，跳脫學術同溫層。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/taste"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:border-indigo-500/50 transition"
            >
              <Compass className="h-3.5 w-3.5 text-indigo-400" />
              檢視個人品味畫像
            </Link>
            <button
              type="button"
              disabled={isRefreshing}
              onClick={() => void startRefresh(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50 transition"
            >
              {isRefreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {isRefreshing ? '背景採集運算中...' : '採集新論文並刷新'}
            </button>
          </div>
        </div>

        {/* Dual-track Ratio Slider */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center gap-4 justify-between">
            <div className="flex-1 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-indigo-300">
                  <Target className="h-3.5 w-3.5" />
                  核心深耕 {corePct}%
                </span>
                <span className="inline-flex items-center gap-1 text-slate-400">
                  <SlidersHorizontal className="h-3 w-3" />
                  雙軌自由比例滑桿
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-amber-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  跨界驚喜 {crossPct}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={10}
                value={crossPct}
                onChange={(e) => setRatio(Number(e.target.value) / 100)}
                className="w-full accent-amber-400 cursor-pointer"
              />
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                每日篇數
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={dailyCount}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10)
                    setDailyCount(Number.isNaN(v) ? 1 : Math.min(5, Math.max(1, v)))
                  }}
                  className="w-16 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white text-center focus:border-indigo-500 focus:outline-none"
                />
                <span className="text-slate-400">篇</span>
              </label>
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => void startRefresh(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
              >
                {isRefreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                套用比例並重抽
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            提醒：可自訂 1–5 篇；實際抽出篇數會受限於目前共用探索池的可用論文數與跨界過濾條件，若探索池存量不足可能抽不滿設定篇數。
          </p>
        </div>
      </section>

      {/* Real-time Persistent Progress Card (survives route switching!) */}
      {isRefreshing && jobStatus && (
        <section className="rounded-2xl border border-indigo-500/40 bg-indigo-950/25 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-400 shrink-0" />
              <span className="text-sm font-semibold text-white">
                {jobStatus.message || '正在執行雙軌結構同構搜尋...'}
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-300">
              {jobStatus.total_items > 0 && (
                <span className="rounded-md bg-slate-900/80 px-2 py-0.5 font-mono text-indigo-300">
                  {jobStatus.completed_items}/{jobStatus.total_items}
                </span>
              )}
              <span className="inline-flex items-center gap-1 font-mono text-slate-300">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                已耗時 {elapsedSeconds}s
              </span>
              <span className="font-mono font-semibold text-amber-300">{jobStatus.percent}%</span>
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-amber-400 transition-all duration-500"
              style={{ width: `${Math.max(4, jobStatus.percent)}%` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {PIPELINE_STEPS.map((step, idx) => {
              const isDone = activeStepIdx > idx
              const isCurrent = activeStepIdx === idx
              return (
                <div
                  key={step.key}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                    isCurrent
                      ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-100 font-medium'
                      : isDone
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        : 'border-slate-800 bg-slate-900/50 text-slate-500'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                  ) : isCurrent ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-indigo-300" />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-slate-700 shrink-0" />
                  )}
                  <span className="truncate">{step.label}</span>
                </div>
              )
            })}
          </div>
          <p className="text-[11px] text-slate-400">
            可自由切換至其他頁面閱讀或設定，搜尋會在背景持續執行並自動更新結果。
          </p>
        </section>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          {statusMsg}
        </div>
      )}

      {loadingDaily && !data ? (
        <div className="flex items-center justify-center py-20 text-sm text-slate-400 gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
          正在讀取今日探索狀態...
        </div>
      ) : visibleRecs.length === 0 && !isRefreshing ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center space-y-4">
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-slate-200">
              尚未執行今日探索搜尋（切換到此頁面不會自動消耗 Token）
            </p>
            <p className="text-xs text-slate-400">
              確認開始後，系統將依你設定的「{corePct}% 核心深耕 / {crossPct}% 跨界驚喜」比例搜尋並生成推薦白話卡。
            </p>
          </div>
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void startRefresh((data?.catalog_size || 0) === 0)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            確認開始今日探索搜尋
          </button>
        </div>
      ) : visibleRecs.length === 0 && isRefreshing ? null : (
        <div className="space-y-8">
          {data && visibleRecs.length < data.daily_rec_count && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                本次目標 {data.daily_rec_count} 篇，實際抽出 {visibleRecs.length} 篇（探索池目前僅 {data.catalog_size} 篇或部分候選已被過濾／略過，可能抽不滿目標篇數）。
              </span>
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => void startRefresh(true)}
                className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30 disabled:opacity-50"
              >
                採集更多論文補充探索池
              </button>
            </div>
          )}

          {/* Cross-Domain Isomorphic Cards */}
          {crossRecs.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-amber-200 flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-amber-400" />
                  跨界驚喜軌（高結構同構 × 低表面領域重疊）
                </h2>
                <span className="text-xs text-slate-400">{crossRecs.length} 篇跨學科橋樑</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {crossRecs.map((rec) => {
                  const cp = rec.catalog_paper
                  const reason = rec.plain_reason_json || {}
                  return (
                    <article
                      key={rec.id}
                      className="rounded-2xl border border-amber-400/35 bg-gradient-to-br from-slate-900/95 via-slate-900/90 to-amber-950/20 p-5 shadow-[0_0_30px_-10px_rgba(251,191,36,0.3)] flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200">
                            {reason.bridge_label ||
                              `🌉 跨領域橋樑：來自《${cp.primary_discipline}》`}
                          </span>
                          <span className="shrink-0 rounded-md bg-slate-800/90 px-2 py-0.5 text-[11px] font-mono text-amber-300">
                            同構分 {rec.isomorphic_score.toFixed(2)}
                          </span>
                        </div>

                        <div>
                          <h3 className="text-base font-semibold text-white leading-snug">
                            {cp.title}
                          </h3>
                          <p className="mt-1 text-[11px] text-slate-400">
                            {cp.primary_discipline} · {cp.venue || cp.source_type}
                            {cp.published_year ? ` · ${cp.published_year}` : ''}
                            {` · 結構相似度 ${(rec.structure_sim * 100).toFixed(0)}% / 領域重疊 ${(rec.domain_sim * 100).toFixed(0)}%`}
                          </p>
                        </div>

                        <div className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5 text-xs leading-relaxed">
                          <div>
                            <span className="font-semibold text-amber-300">共同矛盾是什麼：</span>
                            <span className="text-slate-200">{reason.common_tension}</span>
                          </div>
                          <div>
                            <span className="font-semibold text-cyan-300">
                              這篇解法帶來什麼新靈感：
                            </span>
                            <span className="text-slate-200">{reason.new_perspective}</span>
                          </div>
                        </div>

                        {cp.keywords_de_domainized && cp.keywords_de_domainized.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {cp.keywords_de_domainized.map((kw) => (
                              <span
                                key={kw}
                                className="rounded-md border border-slate-700/80 bg-slate-800/60 px-2 py-0.5 text-[11px] text-slate-300"
                              >
                                #{kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
                        {rec.feedback_status === 'saved' && rec.saved_paper_id ? (
                          <Link
                            to={`/papers/${rec.saved_paper_id}`}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition"
                          >
                            已收入星塵 · 開啟閱讀室
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={busyCardId === rec.id}
                            onClick={() => handleSaveToStardust(rec)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition"
                          >
                            {busyCardId === rec.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <BookmarkPlus className="h-3.5 w-3.5" />
                            )}
                            收進星塵閱讀
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={previewLoadingId === rec.id}
                          onClick={() => handleOpenPreview(rec)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition"
                        >
                          {previewLoadingId === rec.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5 text-cyan-400" />
                          )}
                          看宏觀預覽
                        </button>

                        {rec.feedback_status !== 'saved' && (
                          <button
                            type="button"
                            onClick={() => setDismissTarget(rec)}
                            className="ml-auto inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition"
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                            暫不感興趣
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            </section>
          )}

          {/* Core Deep-Dive Cards */}
          {coreRecs.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-indigo-200 flex items-center gap-2">
                  <Target className="h-4 w-4 text-indigo-400" />
                  核心深耕軌（主關注領域前沿與方法推進）
                </h2>
                <span className="text-xs text-slate-400">{coreRecs.length} 篇精選</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {coreRecs.map((rec) => {
                  const cp = rec.catalog_paper
                  const reason = rec.plain_reason_json || {}
                  return (
                    <article
                      key={rec.id}
                      className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200">
                            {cp.primary_discipline}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {cp.venue || cp.source_type}
                            {cp.published_year ? ` · ${cp.published_year}` : ''}
                          </span>
                        </div>

                        <h3 className="text-base font-semibold text-white leading-snug">
                          {cp.title}
                        </h3>

                        <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5 text-xs leading-relaxed text-slate-200 space-y-1.5">
                          <div>
                            <span className="font-semibold text-indigo-300">核心突破點：</span>
                            <span>{reason.core_breakthrough || cp.mechanism_pattern}</span>
                          </div>
                          {reason.common_tension && (
                            <div className="text-slate-400">
                              <span className="font-medium text-slate-300">解決張力：</span>
                              {reason.common_tension}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
                        {rec.feedback_status === 'saved' && rec.saved_paper_id ? (
                          <Link
                            to={`/papers/${rec.saved_paper_id}`}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition"
                          >
                            已收入星塵 · 開啟閱讀室
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={busyCardId === rec.id}
                            onClick={() => handleSaveToStardust(rec)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
                          >
                            {busyCardId === rec.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <BookmarkPlus className="h-3.5 w-3.5" />
                            )}
                            收進星塵閱讀
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={previewLoadingId === rec.id}
                          onClick={() => handleOpenPreview(rec)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition"
                        >
                          {previewLoadingId === rec.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5 text-cyan-400" />
                          )}
                          看宏觀預覽
                        </button>

                        {rec.feedback_status !== 'saved' && (
                          <button
                            type="button"
                            onClick={() => setDismissTarget(rec)}
                            className="ml-auto inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition"
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                            暫不感興趣
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Macro Preview Modal (No library import yet) */}
      {previewCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 backdrop-blur-sm"
          onClick={() => setPreviewCard(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border border-cyan-500/35 bg-slate-900 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-medium text-cyan-300">
                  15 秒宏觀預覽（尚未收入個人書庫）· {previewCard.preview.model_used}
                </span>
                <h3 className="mt-1 text-lg font-bold text-white">
                  {previewCard.rec.catalog_paper.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs leading-relaxed">
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3.5">
                <div className="font-semibold text-indigo-300 mb-1">一句話看懂</div>
                <div className="text-slate-100">{previewCard.preview.one_line_hook}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="font-semibold text-slate-300 mb-1">痛點故事</div>
                <div className="text-slate-200">{previewCard.preview.pain_point_story}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="font-semibold text-amber-300 mb-1">核心招式</div>
                <div className="text-slate-200">{previewCard.preview.core_trick}</div>
              </div>
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
                <div className="font-semibold text-amber-200 mb-1">以你的熟悉領域類比</div>
                <div className="text-slate-100">{previewCard.preview.familiar_analogy}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="font-semibold text-emerald-300 mb-1">誰適合深讀</div>
                <div className="text-slate-200">{previewCard.preview.worth_deep_reading_for}</div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                先不用
              </button>
              {previewCard.rec.feedback_status !== 'saved' && (
                <button
                  type="button"
                  onClick={async () => {
                    const target = previewCard.rec
                    setPreviewCard(null)
                    await handleSaveToStardust(target)
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  收進星塵閱讀
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Dismiss Reason Modal */}
      {dismissTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 px-4 backdrop-blur-sm"
          onClick={() => setDismissTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-white">告訴品味引擎為何暫不感興趣（選填）</h3>
            <div className="flex flex-wrap gap-1.5">
              {['太偏離目前主題', '已讀過類似機制', '偏純理論推導', '想要更多實作細節'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDismissReason(preset)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] transition ${
                    dismissReason === preset
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={dismissReason}
              onChange={(e) => setDismissReason(e.target.value)}
              placeholder="可補充自訂原因..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDismissTarget(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyCardId === dismissTarget.id}
                onClick={handleConfirmDismiss}
                className="rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                確認略過並記錄品味
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
