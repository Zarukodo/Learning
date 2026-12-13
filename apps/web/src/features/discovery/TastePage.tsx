import { FormEvent, useEffect, useState } from 'react'
import { Check, Compass, HelpCircle, History, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useI18nStore } from '../../stores/i18nStore'

interface TasteProfileResponse {
  taste_summary_md: string
  taste_updated_at: string | null
  dimensions: Record<string, number>
  top_mechanisms: string[]
  positive_disciplines: Record<string, number>
  negative_disciplines: Record<string, number>
  signal_stats: {
    total_events?: number
    total_dwell_seconds?: number
    deep_dwell_papers?: number
    analogy_count?: number
    highlight_count?: number
    accepted_count?: number
    dismissed_count?: number
  }
  history: Array<{
    timestamp: string
    trigger: string
    event_count: number
    summary: string
    dimensions?: Record<string, number>
  }>
  interest_domains: string[]
  familiar_domains: string[]
}

const DIMENSION_KEYS = [
  'theoretical_rigor',
  'systems_engineering',
  'mathematical_formalism',
  'cross_domain_curiosity',
  'decentralized_emergence',
] as const

function TasteRadarChart({ dimensions }: { dimensions: Record<string, number> }) {
  const t = useI18nStore((s) => s.t)
  const cx = 140
  const cy = 140
  const maxR = 90
  const n = DIMENSION_KEYS.length

  const pointAt = (idx: number, val: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n
    const r = maxR * Math.max(0.08, Math.min(1, val))
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    }
  }

  const polygonPts = DIMENSION_KEYS.map((key, i) => {
    const pt = pointAt(i, dimensions[key] ?? 0.5)
    return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`
  }).join(' ')

  return (
    <svg viewBox="-35 0 350 280" className="w-full max-w-[330px] mx-auto overflow-visible">
      {[0.25, 0.5, 0.75, 1.0].map((lvl) => {
        const ring = DIMENSION_KEYS.map((_, i) => {
          const pt = pointAt(i, lvl)
          return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`
        }).join(' ')
        return (
          <polygon
            key={lvl}
            points={ring}
            fill="none"
            stroke="rgba(148, 163, 184, 0.2)"
            strokeWidth="1"
          />
        )
      })}
      {DIMENSION_KEYS.map((key, i) => {
        const outer = pointAt(i, 1.0)
        const lbl = pointAt(i, 1.26)
        const label = t(`taste.dimensions.${key}.label`)
        const description = t(`taste.dimensions.${key}.description`)
        return (
          <g key={key}>
            <title>{`${label}: ${description}`}</title>
            <line
              x1={cx}
              y1={cy}
              x2={outer.x}
              y2={outer.y}
              stroke="rgba(148, 163, 184, 0.2)"
              strokeWidth="1"
            />
            <text
              x={lbl.x}
              y={lbl.y}
              textAnchor="middle"
              dominantBaseline="middle"
              className="fill-slate-300 text-[10px]"
            >
              {label}
            </text>
          </g>
        )
      })}
      <polygon
        points={polygonPts}
        fill="rgba(99, 102, 241, 0.28)"
        stroke="rgba(129, 140, 248, 0.95)"
        strokeWidth="2"
      />
      {DIMENSION_KEYS.map((key, i) => {
        const pt = pointAt(i, dimensions[key] ?? 0.5)
        return (
          <circle
            key={key}
            cx={pt.x}
            cy={pt.y}
            r="3.5"
            className="fill-amber-400"
          />
        )
      })}
    </svg>
  )
}

export function TastePage() {
  const t = useI18nStore((s) => s.t)
  const [profile, setProfile] = useState<TasteProfileResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [summaryDraft, setSummaryDraft] = useState('')
  const [dimsDraft, setDimsDraft] = useState<Record<string, number>>({})
  const [mechsDraft, setMechsDraft] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')

  const applyProfile = (res: TasteProfileResponse) => {
    setProfile(res)
    setSummaryDraft(res.taste_summary_md || '')
    setDimsDraft(res.dimensions || {})
    setMechsDraft((res.top_mechanisms || []).join(', '))
  }

  const loadTaste = async (refresh = false) => {
    if (refresh) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const res = await apiFetch<TasteProfileResponse>(
        `/api/v1/taste/profile?refresh=${refresh}`,
      )
      applyProfile(res)
      if (refresh) setMsg(t('taste.refreshedMsg'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('taste.loadError'))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    loadTaste(false)
  }, [])

  const handleOverride = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    setMsg('')
    try {
      const res = await apiFetch<TasteProfileResponse>('/api/v1/taste/profile/override', {
        method: 'PUT',
        body: JSON.stringify({
          taste_summary_md: summaryDraft.trim(),
          dimensions: dimsDraft,
          top_mechanisms: mechsDraft
            .split(/[,，、]/)
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      })
      applyProfile(res)
      setMsg(t('taste.savedMsg'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('taste.saveError'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-slate-400 gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
        {t('taste.loadingMsg')}
      </div>
    )
  }

  const stats = profile?.signal_stats || {}

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-indigo-300">
            <Compass className="h-3.5 w-3.5" />
            <span>{t('taste.badge')}</span>
          </div>
          <h1 className="text-2xl font-bold text-white mt-1">{t('taste.title')}</h1>
          <p className="text-xs text-slate-400 mt-1">
            {t('taste.subtitle')}
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => loadTaste(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-4 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50 transition"
        >
          {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {t('taste.refreshBtn')}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      {msg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
          <Check className="h-3.5 w-3.5" />
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Radar + Signal Stats */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-400" />
                {t('taste.radarTitle')}
              </h2>
              <span className="text-[11px] text-slate-400">{t('taste.radarHint')}</span>
            </div>
            <TasteRadarChart dimensions={dimsDraft} />

            {/* Indicator quick pills with hover floating explanation */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {DIMENSION_KEYS.map((key) => {
                const label = t(`taste.dimensions.${key}.label`)
                const description = t(`taste.dimensions.${key}.description`)
                return (
                  <div key={key} className="relative group/pill">
                    <span className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/60 px-2 py-1 text-[11px] text-slate-300 cursor-help hover:border-indigo-500/50 hover:text-white transition">
                      {label}
                      <HelpCircle className="h-3 w-3 text-slate-400" />
                    </span>
                    <div className="pointer-events-none opacity-0 group-hover/pill:opacity-100 transition-opacity duration-150 absolute left-0 bottom-full mb-2 w-64 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-[11px] text-slate-200 shadow-2xl z-30 leading-relaxed">
                      <p className="font-semibold text-indigo-300 mb-1">{label}</p>
                      <p className="text-slate-300">{description}</p>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">{t('taste.statDwell')}</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {t('taste.statDwellUnit', { min: Math.round((stats.total_dwell_seconds || 0) / 60) })}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">{t('taste.statAsksNotes')}</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {t('taste.statAsksNotesVal', { asks: stats.analogy_count || 0, notes: stats.highlight_count || 0 })}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">{t('taste.statRecFeedback')}</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {stats.accepted_count || 0} / {stats.dismissed_count || 0}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">{t('taste.statTotalEvents')}</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {t('taste.statEventsUnit', { count: stats.total_events || 0 })}
                </div>
              </div>
            </div>
          </div>

          {/* Evolution History */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <History className="h-4 w-4 text-cyan-400" />
              {t('taste.historyTitle')}
            </h2>
            {!profile?.history || profile.history.length === 0 ? (
              <p className="text-xs text-slate-400">{t('taste.historyEmpty')}</p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {[...profile.history].reverse().map((h, i) => (
                  <div
                    key={`${h.timestamp}-${i}`}
                    className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>{new Date(h.timestamp).toLocaleString()}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {t('taste.historyMeta', { trigger: h.trigger, count: h.event_count })}
                      </span>
                    </div>
                    <p className="text-slate-200 leading-relaxed">{h.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Editable Override Panel */}
        <form
          onSubmit={handleOverride}
          className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/75 p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">{t('taste.overrideTitle')}</h2>
            {profile?.taste_updated_at && (
              <span className="text-[11px] text-slate-400">
                {t('taste.lastUpdated', { time: new Date(profile.taste_updated_at).toLocaleString() })}
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">
              {t('taste.summaryPromptLabel')}
            </label>
            <textarea
              rows={4}
              value={summaryDraft}
              onChange={(e) => setSummaryDraft(e.target.value)}
              placeholder={t('taste.summaryPlaceholder')}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs leading-relaxed text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-300">
              {t('taste.slidersLabel')}
            </div>
            {DIMENSION_KEYS.map((key) => {
              const val = Math.round((dimsDraft[key] ?? 0.5) * 100)
              const label = t(`taste.dimensions.${key}.label`)
              const description = t(`taste.dimensions.${key}.description`)
              return (
                <div key={key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-200 font-medium">{label}</span>
                      <div className="relative group/dim">
                        <button
                          type="button"
                          aria-label={t('taste.dimExplainAria', { label })}
                          className="rounded-full p-0.5 text-slate-400 hover:text-indigo-300 focus:text-indigo-300 transition"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                        </button>
                        <div className="pointer-events-none opacity-0 group-hover/dim:opacity-100 group-focus-within/dim:opacity-100 transition-opacity duration-150 absolute left-0 bottom-full mb-2 w-64 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-[11px] text-slate-200 shadow-2xl z-30 leading-relaxed">
                          <p className="font-semibold text-indigo-300 mb-1">{label}</p>
                          <p className="text-slate-300">{description}</p>
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-indigo-300">{val}%</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={100}
                    step={5}
                    value={val}
                    onChange={(e) =>
                      setDimsDraft((prev) => ({
                        ...prev,
                        [key]: Number(e.target.value) / 100,
                      }))
                    }
                    className="w-full accent-indigo-500 cursor-pointer"
                  />
                </div>
              )
            })}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">
              {t('taste.mechsLabel')}
            </label>
            <input
              type="text"
              value={mechsDraft}
              onChange={(e) => setMechsDraft(e.target.value)}
              placeholder={t('taste.mechsPlaceholder')}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {t('taste.saveBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
