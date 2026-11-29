import { useEffect, useState } from 'react'
import { CheckCircle2, Cloud, Cpu, HardDrive, Key, Loader2, ShieldAlert } from 'lucide-react'
import { apiFetch } from '../../api/client'

interface TaskModelConfig {
  provider: 'gemini' | 'openai' | 'anthropic' | 'ollama'
  model: string
  deployment: 'cloud' | 'local'
}

interface ModelAdvisoryItem {
  task_type: string
  label: string
  phase: string
  current_config: TaskModelConfig
  recommended_deployment: 'cloud' | 'local'
  recommendation_badge: string
  rationale: string
  local_candidate: string | null
}

interface ModelSettingsResponse {
  task_configs: Record<string, TaskModelConfig>
  api_keys_configured: Record<string, boolean>
  endpoints: {
    openai_base_url: string
    ollama_base_url: string
  }
  advisories: ModelAdvisoryItem[]
  usage_summary: {
    paper_count: number
    total_calls: number
    total_input_tokens: number
    total_output_tokens: number
  }
}

export function ModelSettingsPage() {
  const [data, setData] = useState<ModelSettingsResponse | null>(null)
  const [taskConfigs, setTaskConfigs] = useState<Record<string, TaskModelConfig>>({})
  const [geminiKey, setGeminiKey] = useState('')
  const [openaiKey, setOpenaiKey] = useState('')
  const [anthropicKey, setAnthropicKey] = useState('')
  const [openaiUrl, setOpenaiUrl] = useState('https://api.openai.com/v1')
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434')

  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')

  const loadSettings = async () => {
    try {
      const res = await apiFetch<ModelSettingsResponse>('/api/v1/settings/models')
      setData(res)
      setTaskConfigs(res.task_configs)
      setOpenaiUrl(res.endpoints.openai_base_url || 'https://api.openai.com/v1')
      setOllamaUrl(res.endpoints.ollama_base_url || 'http://localhost:11434')
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法讀取設定')
    }
  }

  useEffect(() => {
    loadSettings()
  }, [])

  const handleSave = async () => {
    setSaving(true)
    setStatusMsg('')
    setError('')
    try {
      const res = await apiFetch<ModelSettingsResponse>('/api/v1/settings/models', {
        method: 'PUT',
        body: JSON.stringify({
          task_configs: taskConfigs,
          gemini_api_key: geminiKey || undefined,
          openai_api_key: openaiKey || undefined,
          anthropic_api_key: anthropicKey || undefined,
          openai_base_url: openaiUrl,
          ollama_base_url: ollamaUrl,
        }),
      })
      setData(res)
      setGeminiKey('')
      setOpenaiKey('')
      setAnthropicKey('')
      setStatusMsg('模型路由與金鑰設定已儲存')
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存失敗')
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async (provider: 'gemini' | 'openai' | 'anthropic' | 'ollama', model: string) => {
    setTesting(true)
    setStatusMsg('')
    setError('')
    try {
      const key =
        provider === 'gemini'
          ? geminiKey || undefined
          : provider === 'openai'
          ? openaiKey || undefined
          : provider === 'anthropic'
          ? anthropicKey || undefined
          : undefined
      const res = await apiFetch<{ ok: boolean; latency_ms: number; sample: string }>(
        '/api/v1/settings/models/test',
        {
          method: 'POST',
          body: JSON.stringify({
            provider,
            model,
            api_key: key,
            base_url: provider === 'ollama' ? ollamaUrl : provider === 'openai' ? openaiUrl : undefined,
          }),
        },
      )
      setStatusMsg(`連線成功 (${provider}/${model})，延遲 ${res.latency_ms}ms · ${res.sample}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '連線測試失敗')
    } finally {
      setTesting(false)
    }
  }

  const updateTask = (taskType: string, patch: Partial<TaskModelConfig>) => {
    setTaskConfigs((prev) => {
      const curr = prev[taskType] || { provider: 'gemini', model: 'gemini-3.8-flash', deployment: 'cloud' }
      const next = { ...curr, ...patch }
      if (patch.provider) {
        next.deployment = patch.provider === 'ollama' ? 'local' : 'cloud'
      }
      return { ...prev, [taskType]: next }
    })
  }

  if (!data) {
    return <div className="p-12 text-center text-sm text-slate-400">載入 AI 模型顧問...</div>
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">AI 模型路由與「雲端 vs 本地」建議顧問</h1>
          <p className="mt-1 text-sm text-slate-400">
            全用途預設皆採用雲端 API；下方依據各階段任務性質與你的文獻庫規模，推薦最適合保留雲端或切換本地模型（Ollama）。
          </p>
        </div>

        <div className="flex gap-3 text-xs">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2">
            <span className="text-slate-400">文獻數：</span>
            <span className="font-semibold text-white">{data.usage_summary.paper_count} 篇</span>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2">
            <span className="text-slate-400">累計 Token：</span>
            <span className="font-semibold text-indigo-300">
              {(data.usage_summary.total_input_tokens + data.usage_summary.total_output_tokens).toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      {/* API Keys & Endpoints */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Key className="h-4 w-4 text-indigo-400" />
          雲端 API 金鑰與本地端點（BYOK）
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">Gemini API Key（預設推薦）</span>
              {data.api_keys_configured.gemini && (
                <span className="text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" /> 已設定
                </span>
              )}
            </div>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              placeholder={data.api_keys_configured.gemini ? '••••••••••••（留空保持原設定）' : 'AIza...'}
              className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={testing}
              onClick={() => handleTest('gemini', taskConfigs.macro_overview?.model || 'gemini-3.8-flash')}
              className="text-[11px] text-indigo-400 hover:text-indigo-300"
            >
              測試 Gemini 連線 →
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">OpenAI / 相容 API Key</span>
              {data.api_keys_configured.openai && (
                <span className="text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" /> 已設定
                </span>
              )}
            </div>
            <input
              type="password"
              value={openaiKey}
              onChange={(e) => setOpenaiKey(e.target.value)}
              placeholder={data.api_keys_configured.openai ? '••••••••••••' : 'sk-...'}
              className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="text"
              value={openaiUrl}
              onChange={(e) => setOpenaiUrl(e.target.value)}
              placeholder="Base URL"
              className="w-full rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-1 text-[11px] text-slate-300"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">本地 Ollama Base URL（選配）</span>
            </div>
            <input
              type="text"
              value={ollamaUrl}
              onChange={(e) => setOllamaUrl(e.target.value)}
              placeholder="http://localhost:11434"
              className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={testing}
              onClick={() => handleTest('ollama', 'qwen2.5:14b')}
              className="text-[11px] text-cyan-400 hover:text-cyan-300"
            >
              偵測本機 Ollama 模型 →
            </button>
          </div>
        </div>

        {(statusMsg || error) && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs ${
              error
                ? 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
                : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {error || statusMsg}
          </div>
        )}
      </div>

      {/* Per-Task Advisory Matrix */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Cpu className="h-4 w-4 text-violet-400" />
            分任務模型配置與「雲端 vs 本地」推薦矩陣
          </h2>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            儲存所有設定
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {data.advisories.map((item) => {
            const cfg = taskConfigs[item.task_type] || item.current_config
            const isCloudRec = item.recommended_deployment === 'cloud'
            return (
              <div
                key={item.task_type}
                className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
              >
                <div className="lg:col-span-7 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                      {item.phase}
                    </span>
                    <span className="text-sm font-semibold text-white">{item.label}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        isCloudRec
                          ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      }`}
                    >
                      {isCloudRec ? <Cloud className="h-3 w-3" /> : <HardDrive className="h-3 w-3" />}
                      {item.recommendation_badge}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{item.rationale}</p>
                </div>

                <div className="lg:col-span-5 flex flex-col sm:flex-row gap-2 justify-end">
                  <select
                    value={cfg.provider}
                    onChange={(e) =>
                      updateTask(item.task_type, {
                        provider: e.target.value as TaskModelConfig['provider'],
                      })
                    }
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="gemini">雲端 · Gemini</option>
                    <option value="openai">雲端 · OpenAI 相容</option>
                    <option value="anthropic">雲端 · Anthropic</option>
                    <option value="ollama">本地 · Ollama</option>
                  </select>

                  <input
                    type="text"
                    value={cfg.model}
                    onChange={(e) => updateTask(item.task_type, { model: e.target.value })}
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none min-w-[170px]"
                  />

                  {item.local_candidate && cfg.provider !== 'ollama' && (
                    <button
                      type="button"
                      onClick={() =>
                        updateTask(item.task_type, {
                          provider: 'ollama',
                          model: item.local_candidate!.replace('ollama/', ''),
                          deployment: 'local',
                        })
                      }
                      className="rounded-xl border border-slate-700 px-2.5 py-2 text-[11px] text-slate-300 hover:bg-slate-800 whitespace-nowrap"
                      title="套用本地候選模型"
                    >
                      試切本地
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 flex items-center gap-2 text-xs text-slate-400">
          <ShieldAlert className="h-4 w-4 text-slate-400 shrink-0" />
          提醒：若在 Phase 2 切換 Embedding 模型，請確保同一套向量空間重新建立索引，以免不同模型維度衝突。
        </div>
      </div>
    </div>
  )
}
