import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Cloud, Compass, Cpu, Plus, Sparkles, X } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'

const PRESET_INTERESTS = [
  '數學',
  '物理',
  '化學',
  '生物',
  '醫學',
  '統計學',
  '人工智慧',
  '教育',
  '哲學',
  '商學與管理',
  '資訊工程',
  '經濟學',
  '心理學',
  '政治學',
  '文學',
  '歷史',
  '社會學',
  '藝術與設計',
  '音樂',
  '語言學',
  '地理學',
  '環境科學',
  '法律',
  '天文學',
]

const PRESET_FAMILIAR = [
  '數學',
  '物理',
  '化學',
  '生物',
  '醫學',
  '統計學',
  '人工智慧',
  '教育',
  '哲學',
  '商學與管理',
  '資訊工程',
  '經濟學',
  '心理學',
  '政治學',
  '文學',
  '歷史',
  '社會學',
  '藝術與設計',
  '音樂',
  '語言學',
  '地理學',
  '環境科學',
  '法律',
  '天文學',
  '日常生活',
]

export function OnboardingPage() {
  const { user, fetchMe } = useAuthStore()
  const navigate = useNavigate()

  const [step, setStep] = useState(1)
  const [interests, setInterests] = useState<string[]>([])
  const [customInterest, setCustomInterest] = useState('')
  const [familiar, setFamiliar] = useState<string[]>([])
  const [customFamiliar, setCustomFamiliar] = useState('')
  const [bgNote, setBgNote] = useState('')
  const [style, setStyle] = useState<'intuition_first' | 'rigor_first'>('intuition_first')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (user) {
      if (user.interest_domains?.length) setInterests(user.interest_domains)
      if (user.familiar_domains?.length) setFamiliar(user.familiar_domains)
      if (user.familiar_background_note) setBgNote(user.familiar_background_note)
      if (user.reading_preferences?.style === 'rigor_first') setStyle('rigor_first')
    }
  }, [user])

  const toggleTag = (list: string[], setList: (v: string[]) => void, item: string) => {
    if (list.includes(item)) {
      setList(list.filter((x) => x !== item))
    } else {
      setList([...list, item])
    }
  }

  const addCustomTag = (
    input: string,
    setInput: (v: string) => void,
    list: string[],
    setList: (v: string[]) => void,
  ) => {
    const clean = input.trim()
    if (!clean) return
    if (!list.includes(clean)) setList([...list, clean])
    setInput('')
  }

  const handleComplete = async () => {
    if (interests.length === 0) {
      setStep(1)
      setError('請至少選擇或輸入 1 個想探索的興趣領域')
      return
    }
    if (familiar.length === 0) {
      setStep(2)
      setError('請至少選擇或輸入 1 個熟悉背景領域，供跨領域解析使用')
      return
    }
    setSaving(true)
    setError('')
    try {
      await apiFetch('/api/v1/profile/onboarding', {
        method: 'PUT',
        body: JSON.stringify({
          interest_domains: interests,
          familiar_domains: familiar,
          familiar_background_note: bgNote,
          reading_preferences: {
            style,
            language: 'zh-TW',
            preserve_english_terms: true,
          },
          model_mode: 'cloud_default',
        }),
      })
      await fetchMe()
      navigate('/library')
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存失敗')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
      <div className="mb-8 text-center">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs text-indigo-300 mb-3">
          <Sparkles className="h-3.5 w-3.5" />
          知識網絡設定 ({step} / 3)
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">校準你的跨界解析與探索雷達</h1>
        <p className="mt-2 text-sm text-slate-400">
          這些設定會決定系統用什麼「認知母語」幫你讀懂陌生領域，也會作為後續跨領域推薦的根基。
        </p>
      </div>

      {/* Step Indicator */}
      <div className="mb-8 flex items-center justify-center gap-3">
        {[1, 2, 3].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStep(s)}
            className={`h-2 rounded-full transition-all ${
              s === step ? 'w-12 bg-indigo-500' : s < step ? 'w-8 bg-indigo-500/40' : 'w-8 bg-slate-800'
            }`}
          />
        ))}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 backdrop-blur-xl p-6 sm:p-8 shadow-xl">
        {step === 1 && (
          <div className="space-y-5">
            <div className="flex items-start gap-3">
              <Compass className="h-6 w-6 text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-lg font-semibold text-white">Step 1：你想探索哪些領域？</h2>
                <p className="text-xs text-slate-400 mt-1">
                  可複選多個你目前關注或好奇的主題。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {PRESET_INTERESTS.map((tag) => {
                const active = interests.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(interests, setInterests, tag)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition ${
                      active
                        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25'
                        : 'border border-slate-700 bg-slate-950/60 text-slate-300 hover:border-indigo-500/50'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {tag}
                  </button>
                )
              })}
              {interests
                .filter((t) => !PRESET_INTERESTS.includes(t))
                .map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3.5 py-1.5 text-sm text-white"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => toggleTag(interests, setInterests, tag)}
                      className="hover:text-indigo-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
            </div>

            <div className="flex gap-2 pt-2">
              <input
                type="text"
                value={customInterest}
                onChange={(e) => setCustomInterest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustomTag(customInterest, setCustomInterest, interests, setInterests)
                  }
                }}
                placeholder="輸入自訂領域或關鍵字後，按 Enter"
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => addCustomTag(customInterest, setCustomInterest, interests, setInterests)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-4 w-4" /> 新增
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="flex items-start gap-3">
              <Sparkles className="h-6 w-6 text-violet-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-lg font-semibold text-white">Step 2：你最熟悉哪一個領域的運作邏輯？</h2>
                <p className="text-xs text-slate-400 mt-1">
                  這是「跨領域解析」的基礎，請至少選擇或輸入 1 個熟悉領域，供系統在解析陌生領域時參考。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {PRESET_FAMILIAR.map((tag) => {
                const active = familiar.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(familiar, setFamiliar, tag)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition ${
                      active
                        ? 'bg-violet-600 text-white shadow-md shadow-violet-600/25'
                        : 'border border-slate-700 bg-slate-950/60 text-slate-300 hover:border-violet-500/50'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {tag}
                  </button>
                )
              })}
              {familiar
                .filter((t) => !PRESET_FAMILIAR.includes(t))
                .map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-3.5 py-1.5 text-sm text-white"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => toggleTag(familiar, setFamiliar, tag)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={customFamiliar}
                onChange={(e) => setCustomFamiliar(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustomTag(customFamiliar, setCustomFamiliar, familiar, setFamiliar)
                  }
                }}
                placeholder="輸入其他熟悉背景領域或關鍵字後，按 Enter"
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => addCustomTag(customFamiliar, setCustomFamiliar, familiar, setFamiliar)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-4 w-4" /> 新增
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                補充背景描述（選填，讓解析更精準）
              </label>
              <textarea
                rows={2}
                value={bgNote}
                onChange={(e) => setBgNote(e.target.value)}
                placeholder="例如：有 10 年追劇經驗，不擅長讀書。(開玩笑的，請認真描述你熟悉與不熟悉的領域)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-white">Step 3：閱讀節奏 與 AI設定提醒</h2>
              <p className="text-xs text-slate-400 mt-1">
                這些設定會影響系統在跨領域解析時的「解釋方式」與「閱讀節奏」，請依照你想要的學習方式選擇。
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setStyle('intuition_first')}
                className={`rounded-xl border p-4 text-left transition ${
                  style === 'intuition_first'
                    ? 'border-indigo-500 bg-indigo-500/15'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="text-sm font-semibold text-white">直覺意象優先</div>
                <p className="mt-1 text-xs text-slate-400">
                  先聽白話解說與生活比喻，抓到核心概念再決定要不要深入研讀。
                </p>
              </button>
              <button
                type="button"
                onClick={() => setStyle('rigor_first')}
                className={`rounded-xl border p-4 text-left transition ${
                  style === 'rigor_first'
                    ? 'border-indigo-500 bg-indigo-500/15'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="text-sm font-semibold text-white">形式定義與推導優先</div>
                <p className="mt-1 text-xs text-slate-400">
                  快速點出核心假設、符號定義與推導過程，減少過多比喻鋪陳。
                </p>
              </button>
            </div>

            <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-medium text-cyan-200">
                <Cloud className="h-4 w-4 text-cyan-400" />
                AI設定提醒
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                系統預設採用雲端模型，請在「AI設定」先填入 AI 模型的 API Key。
              </p>
              <div className="flex items-center gap-2 text-xs text-slate-400 pt-1">
                <Cpu className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <span>
                  提示：所有功能都需要串接 AI 模型才能使用，雲端API 和 本地端模型皆可選擇。
                </span>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="mt-8 flex items-center justify-between pt-4 border-t border-slate-800">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="rounded-xl px-4 py-2 text-sm text-slate-400 hover:text-white disabled:opacity-30"
          >
            上一步
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => {
                setError('')
                setStep((s) => s + 1)
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 transition"
            >
              下一步 <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={handleComplete}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-500 hover:to-violet-500 transition disabled:opacity-50"
            >
              {saving ? '儲存設定中...' : '完成設定'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
