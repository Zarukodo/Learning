import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Cloud, Compass, Cpu, Plus, Sparkles, X } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'

const PRESET_INTERESTS = [
  '分散式系統與網路架構',
  '人工智慧與 Multi-Agent',
  '生物演算法與群體智慧',
  '認知科學與人類學習',
  '複雜系統與控制論',
  '賽局理論與機制設計',
  '人機互動與資訊視覺化',
  '量子與統計物理直覺',
]

const PRESET_FAMILIAR = [
  '軟體工程與後端架構',
  '前端開發與設計系統',
  '機器學習與資料工程',
  '金融交易與風險管理',
  '生物醫藥與實驗研究',
  '產品設計與系統思考',
  '電子電機與訊號處理',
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
      setError('請至少選擇或輸入 1 個熟悉背景領域，供降維翻譯類比使用')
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
          個人星圖座標設定 ({step} / 3)
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">校準你的跨界翻譯與探索雷達</h1>
        <p className="mt-2 text-sm text-slate-400">
          這些設定會決定系統用什麼「母語類比」幫你讀懂陌生論文，也會作為後續跨領域推薦的種子。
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
                <h2 className="text-lg font-semibold text-white">Step 1：你想探索哪些興趣領域？</h2>
                <p className="text-xs text-slate-400 mt-1">
                  可複選多個你目前關注或好奇跨界的主題（系統將依此建立核心與跨界種子）。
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
                placeholder="輸入自訂領域或關鍵字（例如：合成生物學、Diffusion Model）按 Enter"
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
                  這是「降維翻譯」的關鍵！當你讀到完全陌生的論文時，AI 會把陌生術語類比成這個領域的概念。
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
                placeholder="輸入其他熟悉背景（例如：Kubernetes 維運、音樂製作、總體經濟）"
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
                補充背景描述（選填，讓類比更精準）
              </label>
              <textarea
                rows={2}
                value={bgNote}
                onChange={(e) => setBgNote(e.target.value)}
                placeholder="例如：有 3 年分散式系統開發經驗，熟悉快取、Message Queue 與負載均衡，對微積分以外的偏微分方程較生疏。"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-white">Step 3：閱讀節奏與 AI 模型策略</h2>
              <p className="text-xs text-slate-400 mt-1">
                所有任務已預設配置為雲端 API（開箱即具備最佳推理品質），日後可隨時在「AI 模型顧問」依用途微調或切本地端。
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
                  先聽白話故事與生活／工程類比，抓到招式骨架再決定要不要深入公式。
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
                  快速點出核心假設、符號定義與演算法複雜度取捨，減少過多比喻鋪陳。
                </p>
              </button>
            </div>

            <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-medium text-cyan-200">
                <Cloud className="h-4 w-4 text-cyan-400" />
                預設引擎：雲端 API（Gemini / OpenAI / Anthropic）
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                系統已預設採用雲端模型處理宏觀翻譯、跨領域類比與微觀公式拆解，無需在本機安裝顯卡即可跨裝置使用。
              </p>
              <div className="flex items-center gap-2 text-xs text-slate-400 pt-1">
                <Cpu className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <span>
                  提示：未來在「AI 模型顧問」頁面填入 API Key 後即可開始翻譯；若文獻庫擴大，系統也會主動推薦哪些用途適合切換到本地 Ollama。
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
              {saving ? '儲存設定中...' : '完成座標設定，進入文獻庫'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
