import { FormEvent, useEffect, useState } from 'react'
import { Check, Compass, HelpCircle, History, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react'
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

const DIMENSION_LABELS: Array<{ key: string; label: string; description: string }> = [
  {
    key: 'theoretical_rigor',
    label: '重視底層原理',
    description: '喜歡先把「為什麼有效」和背後的邏輯推導交代清楚，而不只是直接給結論的文章。',
  },
  {
    key: 'systems_engineering',
    label: '重實作與落地',
    description: '偏好實際架構、具體怎麼做出來、流程設計與可執行的工程解法。',
  },
  {
    key: 'mathematical_formalism',
    label: '重公式與數據',
    description: '能接受甚至喜歡用數學式、量化指標或嚴謹數據來驗證說法的內容。',
  },
  {
    key: 'cross_domain_curiosity',
    label: '喜歡跨領域靈感',
    description: '樂於閱讀不同學科的文章，從不熟悉的領域借鏡新做法與新視角。',
  },
  {
    key: 'decentralized_emergence',
    label: '喜歡分散合作機制',
    description: '對「沒有中央指揮官、靠各個小單元彼此互動與回饋就能自動運作」的點子特別有興趣（如生態群體、市場機制或分散式系統）。',
  },
]

function TasteRadarChart({ dimensions }: { dimensions: Record<string, number> }) {
  const cx = 140
  const cy = 140
  const maxR = 90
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
    <svg viewBox="-35 0 350 280" className="w-full max-w-[330px] mx-auto overflow-visible">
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
        const lbl = pointAt(i, 1.26)
        return (
          <g key={d.key}>
            <title>{`${d.label}：${d.description}`}</title>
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
      if (refresh) setMsg('已根據你最近的閱讀時間、提問與推薦回饋更新口味說明。')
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
      setMsg('已儲存你修改的閱讀偏好，接下來的推薦和閱讀室舉例都會照這份設定調整。')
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
        正在整理你的閱讀習慣與偏好...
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
            <span>閱讀偏好與習慣分析</span>
          </div>
          <h1 className="text-2xl font-bold text-white mt-1">個人閱讀品味畫像</h1>
          <p className="text-xs text-slate-400 mt-1">
            系統會依照你平常看文章的時間、提問、畫線與推薦回饋自動整理你的閱讀偏好，你也可以直接修改調整。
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
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-400" />
                閱讀偏好五維圖
              </h2>
              <span className="text-[11px] text-slate-400">將滑鼠移到各項指標可看說明</span>
            </div>
            <TasteRadarChart dimensions={dimsDraft} />

            {/* Indicator quick pills with hover floating explanation */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {DIMENSION_LABELS.map((d) => (
                <div key={d.key} className="relative group/pill">
                  <span className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/60 px-2 py-1 text-[11px] text-slate-300 cursor-help hover:border-indigo-500/50 hover:text-white transition">
                    {d.label}
                    <HelpCircle className="h-3 w-3 text-slate-400" />
                  </span>
                  <div className="pointer-events-none opacity-0 group-hover/pill:opacity-100 transition-opacity duration-150 absolute left-0 bottom-full mb-2 w-64 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-[11px] text-slate-200 shadow-2xl z-30 leading-relaxed">
                    <p className="font-semibold text-indigo-300 mb-1">{d.label}</p>
                    <p className="text-slate-300">{d.description}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">累計閱讀時間</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {Math.round((stats.total_dwell_seconds || 0) / 60)} 分鐘
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">提問 / 畫線筆記</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {stats.analogy_count || 0} 次 / {stats.highlight_count || 0} 則
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">推薦收藏 / 略過</div>
                <div className="text-base font-semibold text-white mt-0.5">
                  {stats.accepted_count || 0} / {stats.dismissed_count || 0}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-slate-400">總互動次數</div>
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
              偏好變化紀錄
            </h2>
            {!profile?.history || profile.history.length === 0 ? (
              <p className="text-xs text-slate-400">目前還沒有歷史紀錄。</p>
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
                        {h.trigger} · {h.event_count} 次互動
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
            <h2 className="text-sm font-semibold text-white">你的閱讀口味說明與手動調整</h2>
            {profile?.taste_updated_at && (
              <span className="text-[11px] text-slate-400">
                最後更新：{new Date(profile.taste_updated_at).toLocaleString()}
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">
              用白話描述你的閱讀口味（閱讀室在解釋和舉例時，會照這段話來調整語氣）
            </label>
            <textarea
              rows={4}
              value={summaryDraft}
              onChange={(e) => setSummaryDraft(e.target.value)}
              placeholder="例如：我比較喜歡先看具體例子再看推導，最好用後端系統或生活比喻來解釋..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs leading-relaxed text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-300">
              五項偏好指標微調（往右拉代表越喜歡，移到問號可看說明）
            </div>
            {DIMENSION_LABELS.map((d) => {
              const val = Math.round((dimsDraft[d.key] ?? 0.5) * 100)
              return (
                <div key={d.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-200 font-medium">{d.label}</span>
                      <div className="relative group/dim">
                        <button
                          type="button"
                          aria-label={`${d.label} 說明`}
                          className="rounded-full p-0.5 text-slate-400 hover:text-indigo-300 focus:text-indigo-300 transition"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                        </button>
                        <div className="pointer-events-none opacity-0 group-hover/dim:opacity-100 group-focus-within/dim:opacity-100 transition-opacity duration-150 absolute left-0 bottom-full mb-2 w-64 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-[11px] text-slate-200 shadow-2xl z-30 leading-relaxed">
                          <p className="font-semibold text-indigo-300 mb-1">{d.label}</p>
                          <p className="text-slate-300">{d.description}</p>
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
              特別有興趣的解法類型標籤（用逗號分隔）
            </label>
            <input
              type="text"
              value={mechsDraft}
              onChange={(e) => setMechsDraft(e.target.value)}
              placeholder="例如：先看生活比喻, 不靠中心控制, 資源分配技巧"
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
              儲存手動調整
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
