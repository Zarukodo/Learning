import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BookmarkPlus,
  CalendarClock,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Eye,
  Globe2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  ThumbsDown,
  X,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { HelpPopover } from '../../components/HelpPopover'
import {
  CatalogPreview,
  CatalogPaperSummary,
  DailyRecommendation,
  useDiscoveryStore,
} from '../../stores/discoveryStore'
import { useI18nStore } from '../../stores/i18nStore'
import { useSpatialStore } from '../../stores/spatialStore'
import { DiscoverySourcesModal, DiscoverySourcesResponse } from './DiscoverySourcesModal'

const PIPELINE_STEPS: Array<{ key: string; labelKey: string; stages: string[] }> = [
  { key: 'plan', labelKey: 'discovery.steps.plan', stages: ['starting', 'planning_queries'] },
  { key: 'collect', labelKey: 'discovery.steps.collect', stages: ['collecting_sources', 'collecting_fallback'] },
  { key: 'index', labelKey: 'discovery.steps.index', stages: ['indexing_library'] },
  { key: 'stage1', labelKey: 'discovery.steps.stage1', stages: ['stage1_domain_filter'] },
  { key: 'skeleton', labelKey: 'discovery.steps.skeleton', stages: ['stage2_skeletons'] },
  { key: 'struct', labelKey: 'discovery.steps.struct', stages: ['stage2_structure_embed'] },
  { key: 'rerank', labelKey: 'discovery.steps.rerank', stages: ['stage3_rerank'] },
]

function getStepOrder(stage: string): number {
  const idx = PIPELINE_STEPS.findIndex((s) => s.stages.includes(stage))
  return idx
}

function parseRecommendationTimeMs(iso: string | undefined, recDate: string): number {
  if (iso && iso.trim()) {
    let trimmed = iso.trim()
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
      trimmed = `${trimmed}Z`
    }
    const ms = Date.parse(trimmed)
    if (Number.isFinite(ms)) return ms
  }
  if (recDate) {
    const fallbackMs = Date.parse(`${recDate}T00:00:00`)
    if (Number.isFinite(fallbackMs)) return fallbackMs
  }
  return 0
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatCompactTimestamp(ms: number, includeSeconds: boolean, fallback: string): string {
  if (!Number.isFinite(ms) || ms <= 0) return fallback
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return fallback
  const base = `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return includeSeconds ? `${base}:${pad2(d.getSeconds())}` : base
}

function formatFullTimestamp(ms: number, locale: string, fallback: string): string {
  if (!Number.isFinite(ms) || ms <= 0) return fallback
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return fallback
  return d.toLocaleString(locale === 'en' ? 'en-US' : 'zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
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
  const { t, tArray, locale } = useI18nStore()
  const dismissReasons = tArray('discovery.dismissReasons')

  const [busyCardId, setBusyCardId] = useState<string | null>(null)
  const [previewCard, setPreviewCard] = useState<{
    rec: DailyRecommendation
    preview: CatalogPreview
  } | null>(null)
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null)

  const [dismissTarget, setDismissTarget] = useState<DailyRecommendation | null>(null)
  const [dismissReason, setDismissReason] = useState('')
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false)
  const [sourceSummary, setSourceSummary] = useState<{
    timeRangeDays: number
    fetchLimitPerPool: number
    maxCatalogEntries: number
    customDomains: string[]
    customDomainMode: 'append' | 'override'
  } | null>(null)
  const [selectedBatchKey, setSelectedBatchKey] = useState<string>('all')
  const prevLatestBatchKeyRef = useRef<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const loadSourceSummary = useCallback(() => {
    apiFetch<DiscoverySourcesResponse>('/api/v1/discovery/sources')
      .then((res) => {
        setSourceSummary({
          timeRangeDays: typeof res.time_range_days === 'number' ? res.time_range_days : 730,
          fetchLimitPerPool: typeof res.fetch_limit_per_pool === 'number' ? res.fetch_limit_per_pool : 6,
          maxCatalogEntries: typeof res.max_catalog_entries === 'number' ? res.max_catalog_entries : 18000,
          customDomains: res.custom_search_domains || [],
          customDomainMode: res.custom_domain_mode || 'append',
        })
      })
      .catch(() => {
        // Silent background summary read
      })
  }, [])

  const renderTierBadge = (cp: CatalogPaperSummary) => {
    const level = Math.min(4, Math.max(1, cp.credibility_tier || 1))
    const colorClass =
      level === 1
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : level === 2
          ? 'border-sky-200 bg-sky-50 text-sky-800'
          : level === 3
            ? 'border-amber-200 bg-[#fffbeb] text-amber-800'
            : 'border-stone-200 bg-stone-50 text-stone-700'
    const tierLabel = t(`discovery.tiers.t${level}`)
    const scorePct = Math.round(
      (typeof cp.credibility_score === 'number' ? cp.credibility_score : 0.9) * 100,
    )
    const domain = cp.source_domain || cp.venue || cp.source_type
    return (
      <HelpPopover
        title={t(`discovery.sources.help.t${level}Title`)}
        description={t('discovery.sources.help.cardTierDesc', {
          tier: tierLabel,
          domain,
          score: scorePct,
        })}
      >
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold cursor-help ${colorClass}`}
        >
          <ShieldCheck className="h-3 w-3" />
          {tierLabel}
        </span>
      </HelpPopover>
    )
  }

  const isRefreshing = jobStatus?.status === 'running'

  useEffect(() => {
    void fetchDaily()
    void syncStatus()
    loadSourceSummary()
  }, [fetchDaily, syncStatus, loadSourceSummary])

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
        already_in_library?: boolean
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
      setStatusMsg(
        res.already_in_library
          ? t('discovery.alreadyInLibraryToast', { title: rec.catalog_paper.title })
          : t('discovery.savedToast', { title: rec.catalog_paper.title }),
      )
      void useSpatialStore.getState().refreshShelves()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('discovery.saveError'))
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
      setError(err instanceof Error ? err.message : t('discovery.previewError'))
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
      setError(err instanceof Error ? err.message : t('discovery.dismissError'))
    } finally {
      setBusyCardId(null)
    }
  }

  const crossPct = Math.round(ratio * 100)
  const corePct = 100 - crossPct

  const visibleRecs = (data?.recommendations || []).filter(
    (r) => r.feedback_status !== 'dismissed',
  )

  const { sortedVisibleRecs, batches, recTimeMeta } = useMemo(() => {
    const withTime = visibleRecs.map((rec) => ({
      rec,
      ms: parseRecommendationTimeMs(rec.created_at, rec.rec_date),
    }))
    withTime.sort((a, b) => {
      if (b.ms !== a.ms) return b.ms - a.ms
      return (b.rec.rec_date || '').localeCompare(a.rec.rec_date || '')
    })

    const rawClusters: Array<{
      key: string
      anchorMs: number
      items: Array<{ rec: DailyRecommendation; ms: number }>
    }> = []

    for (const item of withTime) {
      const last = rawClusters[rawClusters.length - 1]
      if (last && Math.abs(last.anchorMs - item.ms) <= 5000) {
        last.items.push(item)
      } else {
        rawClusters.push({
          key: `${item.ms}-${rawClusters.length}`,
          anchorMs: item.ms,
          items: [item],
        })
      }
    }

    const minuteCounts = new Map<string, number>()
    const minuteLabels = rawClusters.map((c) => {
      const label = formatCompactTimestamp(c.anchorMs, false, c.items[0]?.rec.rec_date || '')
      minuteCounts.set(label, (minuteCounts.get(label) || 0) + 1)
      return label
    })

    const metaMap = new Map<
      string,
      {
        batchKey: string
        ms: number
        label: string
        fullTooltip: string
        isLatest: boolean
      }
    >()

    const computedBatches = rawClusters.map((c, idx) => {
      const baseLabel = minuteLabels[idx]
      const includeSeconds = (minuteCounts.get(baseLabel) || 0) > 1
      const label = includeSeconds
        ? formatCompactTimestamp(c.anchorMs, true, c.items[0]?.rec.rec_date || '')
        : baseLabel
      const isLatest = idx === 0
      for (const item of c.items) {
        const itemLabel = formatCompactTimestamp(item.ms, includeSeconds, item.rec.rec_date || '')
        const fullTooltip = formatFullTimestamp(item.ms, locale, item.rec.rec_date || '')
        metaMap.set(item.rec.id, {
          batchKey: c.key,
          ms: item.ms,
          label: itemLabel,
          fullTooltip,
          isLatest,
        })
      }
      return {
        key: c.key,
        anchorMs: c.anchorMs,
        count: c.items.length,
        label,
        isLatest,
      }
    })

    return {
      sortedVisibleRecs: withTime.map((w) => w.rec),
      batches: computedBatches,
      recTimeMeta: metaMap,
    }
  }, [visibleRecs, locale])

  const latestBatchKey = batches[0]?.key ?? null

  useEffect(() => {
    if (selectedBatchKey !== 'all' && batches.every((b) => b.key !== selectedBatchKey)) {
      setSelectedBatchKey('all')
    }
  }, [batches, selectedBatchKey])

  useEffect(() => {
    const prev = prevLatestBatchKeyRef.current
    if (prev !== null && latestBatchKey !== null && prev !== latestBatchKey) {
      setSelectedBatchKey('all')
    }
    prevLatestBatchKeyRef.current = latestBatchKey
  }, [latestBatchKey])

  const filteredRecs =
    selectedBatchKey === 'all'
      ? sortedVisibleRecs
      : sortedVisibleRecs.filter((r) => recTimeMeta.get(r.id)?.batchKey === selectedBatchKey)

  const coreRecs = filteredRecs.filter((r) => r.track_type === 'core_deep_dive')
  const crossRecs = filteredRecs.filter((r) => r.track_type === 'cross_domain_isomorphic')
  const activeStepIdx = jobStatus ? getStepOrder(jobStatus.stage) : -1

  const renderRecommendedAtBadge = (rec: DailyRecommendation) => {
    const meta = recTimeMeta.get(rec.id)
    if (!meta || !meta.label) return null
    const highlightLatest = batches.length > 1 && meta.isLatest
    return (
      <div className="flex flex-wrap items-center gap-1.5" title={meta.fullTooltip}>
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
            highlightLatest
              ? 'border-[#d6336c]/35 bg-[#fceef3] text-[#9d174d]'
              : 'border-stone-200/90 bg-stone-50/90 text-[#7d5a68]'
          }`}
        >
          <Clock className="h-3 w-3 shrink-0" />
          {t('discovery.recommendedAt', { time: meta.label })}
        </span>
        {highlightLatest && (
          <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
            {t('discovery.latestBatchTag')}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
      {/* Header & Dual-Track Control Cabin */}
      <section className="salon-surface rounded-3xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#9a6b1b]">
              <Sparkles className="h-3.5 w-3.5 text-[#c59b48]" />
              <span>{t('discovery.badge')}</span>
              {data && (
                <HelpPopover
                  title={t('discovery.sources.help.maxPoolTitle')}
                  description={t('discovery.sources.help.maxPoolDesc')}
                >
                  <button
                    type="button"
                    onClick={() => setSourcesModalOpen(true)}
                    className="rounded-full border border-[#c59b48]/35 bg-[#fffaf0] px-2.5 py-0.5 text-[11px] text-[#7d5a68] hover:border-[#d6336c]/45 transition"
                  >
                    {sourceSummary
                      ? t('discovery.sources.poolCapacityBadge', {
                          count: data.catalog_size.toLocaleString(),
                          max: sourceSummary.maxCatalogEntries.toLocaleString(),
                        })
                      : t('discovery.catalogCount', { count: data.catalog_size })}
                  </button>
                </HelpPopover>
              )}
              {sourceSummary && (
                <HelpPopover
                  title={t('discovery.sources.help.fetchLimitTitle')}
                  description={t('discovery.sources.help.fetchLimitDesc')}
                  bullets={[
                    t('discovery.sources.help.fetchLimitBullet1'),
                    t('discovery.sources.help.fetchLimitBullet2'),
                    t('discovery.sources.help.fetchLimitBullet3'),
                  ]}
                >
                  <button
                    type="button"
                    onClick={() => setSourcesModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 transition"
                  >
                    {t('discovery.sources.batchBadge', {
                      n: sourceSummary.fetchLimitPerPool,
                      total: sourceSummary.fetchLimitPerPool * 2,
                    })}
                  </button>
                </HelpPopover>
              )}
              {sourceSummary && (
                <HelpPopover
                  title={t('discovery.sources.help.timeRangeTitle')}
                  description={t('discovery.sources.help.timeRangeDesc')}
                >
                  <button
                    type="button"
                    onClick={() => setSourcesModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-100 transition"
                  >
                    <CalendarClock className="h-3 w-3" />
                    {sourceSummary.timeRangeDays <= 0
                      ? t('discovery.sources.timeBadgeUnlimited')
                      : t('discovery.sources.timeBadgeDays', {
                          days: sourceSummary.timeRangeDays,
                        })}
                  </button>
                </HelpPopover>
              )}
              {sourceSummary && sourceSummary.customDomains.length > 0 && (
                <HelpPopover
                  title={t('discovery.sources.help.customDomainsTitle')}
                  description={t('discovery.sources.help.customDomainsDesc')}
                >
                  <button
                    type="button"
                    onClick={() => setSourcesModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#d6336c]/35 bg-[#fceef3] px-2.5 py-0.5 text-[11px] font-medium text-[#9d174d] hover:bg-rose-100 transition max-w-[260px] truncate"
                  >
                    <Compass className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {t('discovery.sources.domainsBadge', {
                        domains: sourceSummary.customDomains.join(', '),
                      })}
                    </span>
                  </button>
                </HelpPopover>
              )}
            </div>
            <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#3d1e2b] tracking-tight">{t('discovery.title')}</h1>
            <p className="text-xs text-[#6e4556]">
              {t('discovery.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/taste"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/40 bg-white px-3.5 py-2 text-xs font-medium text-[#4e2d3b] hover:border-[#d6336c]/50 hover:bg-rose-50 transition shadow-sm"
            >
              <Compass className="h-3.5 w-3.5 text-[#d6336c]" />
              {t('discovery.viewTasteLink')}
            </Link>
            <div className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/40 bg-white pr-2 shadow-sm hover:border-[#d6336c]/50 transition">
              <button
                type="button"
                onClick={() => setSourcesModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-l-xl px-3.5 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 transition"
              >
                <Globe2 className="h-3.5 w-3.5 text-[#be185d]" />
                {t('discovery.sources.openBtn')}
              </button>
              <HelpPopover
                title={t('discovery.sources.help.openBtnTitle')}
                description={t('discovery.sources.help.openBtnDesc')}
              />
            </div>
            <button
              type="button"
              disabled={isRefreshing}
              onClick={() => void startRefresh(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/50 bg-[#fffaf0] px-3.5 py-2 text-xs font-semibold text-[#8f6318] hover:bg-amber-100/60 disabled:opacity-50 transition shadow-sm"
            >
              {isRefreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {isRefreshing ? t('discovery.collectingBg') : t('discovery.collectAndRefresh')}
            </button>
          </div>
        </div>

        {/* Dual-track Ratio Slider */}
        <div className="rounded-2xl border border-[#c59b48]/30 bg-white/85 p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center gap-4 justify-between">
            <div className="flex-1 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-sky-700">
                  <Target className="h-3.5 w-3.5" />
                  {t('discovery.coreLabel', { n: corePct })}
                </span>
                <span className="inline-flex items-center gap-1 text-[#7d5a68]">
                  <SlidersHorizontal className="h-3 w-3" />
                  {t('discovery.ratioLabel')}
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#be185d]">
                  <Sparkles className="h-3.5 w-3.5" />
                  {t('discovery.crossLabel', { n: crossPct })}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={10}
                value={crossPct}
                onChange={(e) => setRatio(Number(e.target.value) / 100)}
                className="w-full accent-[#d6336c] cursor-pointer"
              />
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <label className="flex items-center gap-2 text-xs text-[#5e3646]">
                {t('discovery.countLabel')}
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={dailyCount}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10)
                    setDailyCount(Number.isNaN(v) ? 1 : Math.min(5, Math.max(1, v)))
                  }}
                  className="w-16 rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-1.5 text-xs text-[#3d1e2b] text-center focus:border-[#d6336c] focus:outline-none"
                />
                <span className="text-[#7d5a68]">{t('discovery.papersUnit')}</span>
              </label>
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => void startRefresh(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 disabled:opacity-50 transition"
              >
                {isRefreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {t('discovery.applyAndRedraw')}
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[#7d5a68] leading-relaxed">
            {t('discovery.limitReminder')}
          </p>
        </div>
      </section>

      {/* Real-time Persistent Progress Card (survives route switching!) */}
      {isRefreshing && jobStatus && (
        <section className="salon-surface rounded-3xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Loader2 className="h-4 w-4 animate-spin text-[#d6336c] shrink-0" />
              <span className="text-sm font-semibold text-[#3d1e2b]">
                {jobStatus.message || t('discovery.runningFallbackMsg')}
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs text-[#5e3646]">
              {jobStatus.total_items > 0 && (
                <span className="rounded-md bg-[#fceef3] border border-rose-200 px-2 py-0.5 font-mono text-[#9d174d]">
                  {jobStatus.completed_items}/{jobStatus.total_items}
                </span>
              )}
              <span className="inline-flex items-center gap-1 font-mono text-[#6e4556]">
                <Clock className="h-3.5 w-3.5 text-[#9e7c89]" />
                {t('discovery.elapsedSec', { sec: elapsedSeconds })}
              </span>
              <span className="font-mono font-semibold text-[#9a6b1b]">{jobStatus.percent}%</span>
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-rose-100">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#d6336c] via-[#38bdf8] to-[#c59b48] transition-all duration-500"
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
                  className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] transition ${
                    isCurrent
                      ? 'border-[#d6336c]/55 bg-[#fceef3] text-[#9d174d] font-medium'
                      : isDone
                        ? 'border-sky-300 bg-sky-50 text-sky-800'
                        : 'border-[#c59b48]/25 bg-white/70 text-[#9e7c89]'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-sky-600" />
                  ) : isCurrent ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#d6336c]" />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-rose-200 shrink-0" />
                  )}
                  <span className="truncate">{t(step.labelKey)}</span>
                </div>
              )
            })}
          </div>
          <p className="text-[11px] text-[#7d5a68]">
            {t('discovery.runningTip')}
          </p>
        </section>
      )}

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-3 text-xs text-sky-900">
          {statusMsg}
        </div>
      )}

      {loadingDaily && !data ? (
        <div className="flex items-center justify-center py-20 text-sm text-[#7d5a68] gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-[#d6336c]" />
          {t('discovery.loadingState')}
        </div>
      ) : visibleRecs.length === 0 && !isRefreshing ? (
        <div className="salon-surface rounded-3xl p-10 text-center space-y-4">
          <div className="space-y-1.5">
            <p className="font-serif-display text-base font-semibold text-[#3d1e2b]">
              {t('discovery.emptyTitle')}
            </p>
            <p className="text-xs text-[#7d5a68]">
              {t('discovery.emptyDesc', { core: corePct, cross: crossPct })}
            </p>
          </div>
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void startRefresh((data?.catalog_size || 0) === 0)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2.5 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('discovery.startNowBtn')}
          </button>
        </div>
      ) : visibleRecs.length === 0 && isRefreshing ? null : (
        <div className="space-y-8">
          {data && visibleRecs.length < data.daily_rec_count && (
            <div className="rounded-2xl border border-[#c59b48]/40 bg-[#fffaf0] px-4 py-2.5 text-xs text-[#8f6318] flex flex-wrap items-center justify-between gap-2">
              <span>
                {t('discovery.shortfallMsg', { requested: data.daily_rec_count, actual: visibleRecs.length, catalog: data.catalog_size })}
              </span>
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => void startRefresh(true)}
                className="rounded-lg border border-[#c59b48]/50 bg-amber-100/70 px-2.5 py-1 text-[11px] font-medium text-[#754f11] hover:bg-amber-200/70 disabled:opacity-50"
              >
                {t('discovery.collectMoreBtn')}
              </button>
            </div>
          )}

          {batches.length > 1 && (
            <div className="salon-surface rounded-2xl px-4 py-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5e3646] mr-1">
                <Clock className="h-3.5 w-3.5 text-[#9a6b1b]" />
                {t('discovery.batchFilterLabel')}
              </span>
              <button
                type="button"
                onClick={() => setSelectedBatchKey('all')}
                className={`rounded-xl border px-3 py-1 text-xs font-medium transition ${
                  selectedBatchKey === 'all'
                    ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d]'
                    : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
                }`}
              >
                {t('discovery.batchFilterAll', { count: visibleRecs.length })}
              </button>
              {batches.map((b) => {
                const active = selectedBatchKey === b.key
                return (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => setSelectedBatchKey(b.key)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d]'
                        : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
                    }`}
                  >
                    <span>{t('discovery.batchFilterItem', { time: b.label, count: b.count })}</span>
                    {b.isLatest && (
                      <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700">
                        {t('discovery.latestBatchTag')}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {/* Cross-Domain Isomorphic Cards */}
          {crossRecs.length > 0 && (
            <section className="space-y-4">
              <div className="salon-surface rounded-2xl px-4 py-3 flex items-center justify-between">
                <h2 className="font-serif-display text-lg font-bold text-[#6e1f3a] flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#c59b48]" />
                  {t('discovery.sectionCrossTitle')}
                </h2>
                <span className="text-xs text-[#5e3646]">{t('discovery.sectionCrossCount', { count: crossRecs.length })}</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {crossRecs.map((rec) => {
                  const cp = rec.catalog_paper
                  const reason = rec.plain_reason_json || {}
                  return (
                    <article
                      key={rec.id}
                      className="salon-surface rounded-3xl border-[#c59b48]/45 bg-gradient-to-br from-[#fffcf9] via-[#fff8fa] to-[#fff5e8] p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#c59b48]/40 bg-[#fffaf0] px-2.5 py-1 text-[11px] font-medium text-[#9a6b1b]">
                            {reason.bridge_label ||
                              t('discovery.bridgeDefault', { discipline: cp.primary_discipline })}
                          </span>
                          <span className="shrink-0 rounded-md bg-[#fceef3] border border-rose-200 px-2 py-0.5 text-[11px] font-mono font-semibold text-[#be185d]">
                            {t('discovery.scoreLabel', { score: rec.isomorphic_score.toFixed(2) })}
                          </span>
                        </div>

                        {renderRecommendedAtBadge(rec)}

                        <div>
                          <h3 className="font-serif-display text-base font-bold text-[#3d1e2b] leading-snug">
                            {cp.title}
                          </h3>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#7d5a68]">
                            {renderTierBadge(cp)}
                            <span>{cp.primary_discipline}</span>
                            <span>·</span>
                            {cp.source_url ? (
                              <a
                                href={cp.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-[#9d174d] hover:underline"
                              >
                                {cp.venue || cp.source_domain || cp.source_type}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ) : (
                              <span>{cp.venue || cp.source_domain || cp.source_type}</span>
                            )}
                            {cp.published_year ? <span>· {cp.published_year}</span> : null}
                            <span>
                              {t('discovery.scoreDetails', {
                                struct: (rec.structure_sim * 100).toFixed(0),
                                domain: (rec.domain_sim * 100).toFixed(0),
                              })}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-2 rounded-2xl border border-[#c59b48]/25 bg-white/85 p-3.5 text-xs leading-relaxed">
                          <div>
                            <span className="font-semibold text-[#9a6b1b]">{t('discovery.commonTensionLabel')}</span>
                            <span className="text-[#4e2d3b]">{reason.common_tension}</span>
                          </div>
                          <div>
                            <span className="font-semibold text-sky-700">
                              {t('discovery.newPerspectiveLabel')}
                            </span>
                            <span className="text-[#4e2d3b]">{reason.new_perspective}</span>
                          </div>
                        </div>

                        {cp.keywords_de_domainized && cp.keywords_de_domainized.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {cp.keywords_de_domainized.map((kw) => (
                              <span
                                key={kw}
                                className="rounded-md border border-rose-200/70 bg-[#fceef3]/75 px-2 py-0.5 text-[11px] text-[#7d5a68]"
                              >
                                #{kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#c59b48]/20">
                        {rec.feedback_status === 'saved' && rec.saved_paper_id ? (
                          <Link
                            to={`/papers/${rec.saved_paper_id}`}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-sm"
                          >
                            {t('discovery.savedAndOpen')}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={busyCardId === rec.id}
                            onClick={() => handleSaveToStardust(rec)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#c59b48] to-[#d9a84e] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-105 disabled:opacity-50 transition shadow-sm"
                          >
                            {busyCardId === rec.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <BookmarkPlus className="h-3.5 w-3.5" />
                            )}
                            {t('discovery.saveToLibrary')}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={previewLoadingId === rec.id}
                          onClick={() => handleOpenPreview(rec)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs font-medium text-[#4e2d3b] hover:bg-sky-50 transition"
                        >
                          {previewLoadingId === rec.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5 text-sky-600" />
                          )}
                          {t('discovery.quickPreview')}
                        </button>

                        {rec.feedback_status !== 'saved' && (
                          <button
                            type="button"
                            onClick={() => setDismissTarget(rec)}
                            className="ml-auto inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-[#7d5a68] hover:bg-rose-50 hover:text-[#be185d] transition"
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                            {t('discovery.dismissBtn')}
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
              <div className="salon-surface rounded-2xl px-4 py-3 flex items-center justify-between">
                <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b] flex items-center gap-2">
                  <Target className="h-4 w-4 text-sky-600" />
                  {t('discovery.sectionCoreTitle')}
                </h2>
                <span className="text-xs text-[#7d5a68]">{t('discovery.sectionCoreCount', { count: coreRecs.length })}</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {coreRecs.map((rec) => {
                  const cp = rec.catalog_paper
                  const reason = rec.plain_reason_json || {}
                  return (
                    <article
                      key={rec.id}
                      className="salon-surface rounded-3xl p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-800">
                              {cp.primary_discipline}
                            </span>
                            {renderTierBadge(cp)}
                          </div>
                          <span className="text-[11px] text-[#7d5a68]">
                            {cp.source_url ? (
                              <a
                                href={cp.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-[#5e3646] hover:text-[#be185d] hover:underline"
                              >
                                {cp.venue || cp.source_domain || cp.source_type}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ) : (
                              cp.venue || cp.source_domain || cp.source_type
                            )}
                            {cp.published_year ? ` · ${cp.published_year}` : ''}
                          </span>
                        </div>

                        {renderRecommendedAtBadge(rec)}

                        <h3 className="font-serif-display text-base font-bold text-[#3d1e2b] leading-snug">
                          {cp.title}
                        </h3>

                        <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-3.5 text-xs leading-relaxed text-[#4e2d3b] space-y-1.5">
                          <div>
                            <span className="font-semibold text-[#be185d]">{t('discovery.coreBreakthroughLabel')}</span>
                            <span>{reason.core_breakthrough || cp.mechanism_pattern}</span>
                          </div>
                          {reason.common_tension && (
                            <div className="text-[#7d5a68]">
                              <span className="font-medium text-[#5e3646]">{t('discovery.coreImpactLabel')}</span>
                              {reason.common_tension}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#c59b48]/20">
                        {rec.feedback_status === 'saved' && rec.saved_paper_id ? (
                          <Link
                            to={`/papers/${rec.saved_paper_id}`}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-sm"
                          >
                            {t('discovery.savedAndOpen')}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={busyCardId === rec.id}
                            onClick={() => handleSaveToStardust(rec)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-105 disabled:opacity-50 transition shadow-sm"
                          >
                            {busyCardId === rec.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <BookmarkPlus className="h-3.5 w-3.5" />
                            )}
                            {t('discovery.saveToLibrary')}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={previewLoadingId === rec.id}
                          onClick={() => handleOpenPreview(rec)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs font-medium text-[#4e2d3b] hover:bg-sky-50 transition"
                        >
                          {previewLoadingId === rec.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5 text-sky-600" />
                          )}
                          {t('discovery.quickPreview')}
                        </button>

                        {rec.feedback_status !== 'saved' && (
                          <button
                            type="button"
                            onClick={() => setDismissTarget(rec)}
                            className="ml-auto inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-[#7d5a68] hover:bg-rose-50 hover:text-[#be185d] transition"
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                            {t('discovery.dismissBtn')}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/35 px-4 backdrop-blur-sm"
          onClick={() => setPreviewCard(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl border border-[#c59b48]/45 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-medium text-sky-700">
                  {t('discovery.previewMeta', { model: previewCard.preview.model_used })}
                  {recTimeMeta.get(previewCard.rec.id)?.label
                    ? ` · ${t('discovery.recommendedAt', { time: recTimeMeta.get(previewCard.rec.id)!.label })}`
                    : ''}
                </span>
                <h3 className="font-serif-display mt-1 text-lg font-bold text-[#3d1e2b]">
                  {previewCard.rec.catalog_paper.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                className="rounded-lg p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs leading-relaxed">
              <div className="rounded-2xl border border-rose-200 bg-[#fceef3]/80 p-3.5">
                <div className="font-semibold text-[#be185d] mb-1">{t('discovery.previewOneLiner')}</div>
                <div className="text-[#3d1e2b]">{previewCard.preview.one_line_hook}</div>
              </div>
              <div className="rounded-2xl border border-[#c59b48]/25 bg-white p-3.5">
                <div className="font-semibold text-[#5b1831] mb-1">{t('discovery.previewPainPoint')}</div>
                <div className="text-[#4e2d3b]">{previewCard.preview.pain_point_story}</div>
              </div>
              <div className="rounded-2xl border border-[#c59b48]/25 bg-white p-3.5">
                <div className="font-semibold text-[#9a6b1b] mb-1">{t('discovery.previewCoreTrick')}</div>
                <div className="text-[#4e2d3b]">{previewCard.preview.core_trick}</div>
              </div>
              <div className="rounded-2xl border border-[#c59b48]/40 bg-[#fffaf0] p-3.5">
                <div className="font-semibold text-[#9a6b1b] mb-1">{t('discovery.previewAnalogy')}</div>
                <div className="text-[#3d1e2b]">{previewCard.preview.familiar_analogy}</div>
              </div>
              <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5">
                <div className="font-semibold text-sky-800 mb-1">{t('discovery.previewWorthFor')}</div>
                <div className="text-sky-950">{previewCard.preview.worth_deep_reading_for}</div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs text-[#4e2d3b] hover:bg-rose-50"
              >
                {t('discovery.previewClose')}
              </button>
              {previewCard.rec.feedback_status !== 'saved' && (
                <button
                  type="button"
                  onClick={async () => {
                    const target = previewCard.rec
                    setPreviewCard(null)
                    await handleSaveToStardust(target)
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white hover:brightness-105"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  {t('discovery.saveToLibrary')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Dismiss Reason Modal */}
      {dismissTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/35 px-4 backdrop-blur-sm"
          onClick={() => setDismissTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-[#c59b48]/45 bg-[#fffcf9] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-serif-display text-sm font-bold text-[#3d1e2b]">{t('discovery.dismissModalTitle')}</h3>
            <div className="flex flex-wrap gap-1.5">
              {dismissReasons.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDismissReason(preset)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] transition ${
                    dismissReason === preset
                      ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] font-medium'
                      : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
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
              placeholder={t('discovery.dismissPlaceholder')}
              className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDismissTarget(null)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-1.5 text-xs text-[#4e2d3b] hover:bg-rose-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busyCardId === dismissTarget.id}
                onClick={handleConfirmDismiss}
                className="rounded-xl bg-[#d6336c] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#be185d] disabled:opacity-50"
              >
                {t('discovery.dismissConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      <DiscoverySourcesModal
        open={sourcesModalOpen}
        onClose={() => setSourcesModalOpen(false)}
        onSaved={loadSourceSummary}
      />
    </div>
  )
}
