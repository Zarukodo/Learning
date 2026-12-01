import { FormEvent, useEffect, useState } from 'react'
import { Check, Compass, History, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react'
import { apiFetch } from '../../api/client'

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

const DIMENSION_LABELS: Array<{ key: string; label: string }> = [
  { key: 'theoretical_rigor', label: '理論嚴謹度' },
  { key: 'systems_engineering', label: '系統實作取向' },
  { key: 'mathematical_formalism', label: '數學形式化' },
  { key: 'cross_domain_curiosity', label: '跨界好奇心' },
  { key: 'decentralized_emergence', label: '自組織 / 湧現偏好' },
]

function TasteRadarChart({ dimensions }: { dimensions: Record<string, number> }) {
  const cx = 140
  const cy = 140
  const maxR = 96
  const n = DIMENSION_LABELS.length

  const pointAt = (idx: number, val: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n
    const r = maxR * Math.max(0.08, Math.min(1, val))
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    }
  }

  const polygonPts = DIMENSION_LABELS.map((d, i) => {
    const pt = pointAt(i, dimensions[d.key] ?? 0.5)
    return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`
  }).join(' ')

  return (
    <svg viewBox="0 0 280 280" className="w-full max-w-[280px] mx-auto">
      {[0.25, 0.5, 0.75, 1.0].map((lvl) => {
        const ring = DIMENSION_LABELS.map((_, i) => {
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
      {DIMENSION_LABELS.map((d, i) => {
        const outer = pointAt(i, 1.0)
        const lbl = pointAt(i, 1.24)
        return (
          <g key={d.key}>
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
              {d.label}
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
      {DIMENSION_LABELS.map((d, i) => {
        const pt = pointAt(i, dimensions[d.key] ?? 0.5)
        return (
          <circle
            key={d.key}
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
      if (refresh) setMsg('已依據最新閱讀停留、追問與推薦回饋重算品味畫像。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法讀取品味畫像')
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
      setMsg('已保存你手動校正的品味畫像，將立即影響後續推薦與閱讀室類比風格。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存修正失敗')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-slate-400 gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
        正在彙整你的隱性閱讀行為與解題偏好...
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
            <span>可控透明的隱性品味演化引擎</span>
          </div>
          <h1 className="text-2xl font-bold text-white mt-1">個人解題品味畫像</h1>
          <p className="text-xs text-slate-400 mt-1">
            系統根據你的停留時長、追問深度、畫線筆記與推薦回饋自動歸納，你也可隨時手動覆寫修正。
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => loadTaste(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-4 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50 transition"
        >
          {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          重新分析最新行為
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
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-400" />
              五維解題美學雷達圖
            </h2>
            <TasteRadarChart dimensions={dimsDraft} />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">累計精讀停留</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {Math.round((stats.total_dwell_seconds || 0) / 60)} 分鐘
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">深度追問 / 畫線</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {stats.analogy_count || 0} 次 / {stats.highlight_count || 0} 則
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">探索採納 / 忽略</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {stats.accepted_count || 0} / {stats.dismissed_count || 0}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">累計互動事件</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {stats.total_events || 0} 筆
                </div>
              </div>
            </div>
          </div>

          {/* Evolution History */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <History className="h-4 w-4 text-cyan-400" />
              品味演化歷史
            </h2>
            {!profile?.history || profile.history.length === 0 ? (
              <p className="text-xs text-slate-400">尚無歷史快照。</p>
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
                        {h.trigger} · {h.event_count} events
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
            <h2 className="text-sm font-semibold text-white">系統歸納畫像與手動微調</h2>
            {profile?.taste_updated_at && (
              <span className="text-[11px] text-slate-400">
                最後更新：{new Date(profile.taste_updated_at).toLocaleString()}
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">
              自然語言品味描述（會自動注入 Phase 1 閱讀室作為類比與語氣校正）
            </label>
            <textarea
              rows={4}
              value={summaryDraft}
              onChange={(e) => setSummaryDraft(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs leading-relaxed text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-300">各維度權重微調（0% ~ 100%）</div>
            {DIMENSION_LABELS.map((d) => {
              const val = Math.round((dimsDraft[d.key] ?? 0.5) * 100)
              return (
                <div key={d.key} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-300">{d.label}</span>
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
                        [d.key]: Number(e.target.value) / 100,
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
              偏好抽象機制標籤（以逗號分隔）
            </label>
            <input
              type="text"
              value={mechsDraft}
              onChange={(e) => setMechsDraft(e.target.value)}
              placeholder="例如：局部回饋自組織, 稀缺資源拍賣, 邊界韌性"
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
              儲存手動修正
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
