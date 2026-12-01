import { FormEvent, useEffect, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Cloud,
  Cpu,
  HardDrive,
  HelpCircle,
  Key,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react'
import { apiFetch } from '../../api/client'

type ProtocolType = 'gemini' | 'openai_compatible' | 'anthropic' | 'ollama'

interface ProviderProfile {
  id: string
  name: string
  protocol: ProtocolType
  deployment: 'cloud' | 'local'
  base_url: string
  default_model: string
  has_api_key: boolean
  extra_headers: Record<string, string>
  is_custom: boolean
}

interface TaskModelConfig {
  provider: string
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

interface ProviderUsageItem {
  provider_id: string
  provider_name: string
  deployment: 'cloud' | 'local'
  calls: number
  input_tokens: number
  output_tokens: number
  total_tokens: number
}

interface ModelSettingsResponse {
  task_configs: Record<string, TaskModelConfig>
  providers: ProviderProfile[]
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
    by_provider: ProviderUsageItem[]
  }
}

function formatCompactTokens(n: number): string {
  if (n < 1000) return n.toLocaleString()
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n)
}

interface TestState {
  status: 'idle' | 'testing' | 'ok' | 'error'
  latencyMs?: number
  message?: string
}

export function ModelSettingsPage() {
  const [data, setData] = useState<ModelSettingsResponse | null>(null)
  const [providers, setProviders] = useState<ProviderProfile[]>([])
  const [pendingKeys, setPendingKeys] = useState<Record<string, string>>({})
  const [taskConfigs, setTaskConfigs] = useState<Record<string, TaskModelConfig>>({})
  const [deletedIds, setDeletedIds] = useState<string[]>([])

  // Add custom cloud provider state
  const [showAddCustom, setShowAddCustom] = useState(false)
  const [newName, setNewName] = useState('')
  const [newProtocol, setNewProtocol] = useState<ProtocolType>('openai_compatible')
  const [newBaseUrl, setNewBaseUrl] = useState('')
  const [newDefaultModel, setNewDefaultModel] = useState('')
  const [newApiKey, setNewApiKey] = useState('')

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [testStates, setTestStates] = useState<Record<string, TestState>>({})
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, string[]>>({})
  const [fetchingModels, setFetchingModels] = useState<Record<string, boolean>>({})
  const [customModelInputs, setCustomModelInputs] = useState<Record<string, boolean>>({})
  const [customModelDrafts, setCustomModelDrafts] = useState<Record<string, string>>({})
  const [pendingEmbeddingChange, setPendingEmbeddingChange] = useState<{
    taskType: string
    label: string
    prevProvider: string
    prevModel: string
    nextProvider: string
    nextModel: string
    patch: Partial<TaskModelConfig>
    resetCustomField?: string
  } | null>(null)
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')
  const [dirtyEmbeddingSpaces, setDirtyEmbeddingSpaces] = useState<Array<'domain' | 'structure'>>([])
  const [reindexingSpace, setReindexingSpace] = useState<string | null>(null)

  const fetchProviderModels = async (
    p: ProviderProfile,
    options?: { silent?: boolean; apiKeyOverride?: string },
  ) => {
    const keyToUse = options?.apiKeyOverride ?? pendingKeys[p.id]
    if (p.protocol !== 'ollama' && !p.has_api_key && !keyToUse?.trim()) {
      if (!options?.silent) {
        setError(`請先填入 ${p.name} API Key 再抓取可用模型清單`)
      }
      return
    }
    setFetchingModels((prev) => ({ ...prev, [p.id]: true }))
    try {
      const res = await apiFetch<{ ok: boolean; provider: string; models: string[] }>(
        '/api/v1/settings/models/list',
        {
          method: 'POST',
          body: JSON.stringify({
            provider: p.id,
            protocol: p.protocol,
            api_key: keyToUse?.trim() || undefined,
            base_url: p.base_url,
            extra_headers: p.extra_headers,
          }),
        },
      )
      setModelsByProvider((prev) => ({ ...prev, [p.id]: res.models || [] }))
      if (!options?.silent) {
        setError('')
        setStatusMsg(`已從 ${p.name} 抓取到 ${(res.models || []).length} 個可用模型`)
      }
    } catch (err) {
      if (!options?.silent) {
        setError(err instanceof Error ? err.message : `無法從 ${p.name} 抓取模型清單`)
      }
    } finally {
      setFetchingModels((prev) => ({ ...prev, [p.id]: false }))
    }
  }

  const loadSettings = async () => {
    try {
      const res = await apiFetch<ModelSettingsResponse>('/api/v1/settings/models')
      setData(res)
      setProviders(res.providers)
      setTaskConfigs(res.task_configs)
      setDeletedIds([])
      setPendingKeys({})
      // Auto-fetch available models for configured providers & local Ollama
      res.providers.forEach((p) => {
        if (p.has_api_key || p.protocol === 'ollama') {
          fetchProviderModels(p, { silent: true })
        }
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法讀取設定')
    }
  }

  useEffect(() => {
    loadSettings()
  }, [])

  const updateProviderField = (id: string, patch: Partial<ProviderProfile>) => {
    setProviders((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }

  const handleAddCustomProvider = (e: FormEvent) => {
    e.preventDefault()
    if (!newName.trim() || !newBaseUrl.trim()) return
    const slug =
      'custom_' +
      newName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') +
      '_' +
      Math.random().toString(36).slice(2, 6)

    const added: ProviderProfile = {
      id: slug,
      name: newName.trim(),
      protocol: newProtocol,
      deployment: newProtocol === 'ollama' ? 'local' : 'cloud',
      base_url: newBaseUrl.trim(),
      default_model: newDefaultModel.trim() || 'gpt-4o-mini',
      has_api_key: Boolean(newApiKey.trim()),
      extra_headers: {},
      is_custom: true,
    }
    setProviders((prev) => [...prev, added])
    if (newApiKey.trim()) {
      setPendingKeys((prev) => ({ ...prev, [slug]: newApiKey.trim() }))
    }
    setNewName('')
    setNewBaseUrl('')
    setNewDefaultModel('')
    setNewApiKey('')
    setShowAddCustom(false)
    setStatusMsg(`已加入「${added.name}」，請點擊「儲存所有設定」生效。`)
  }

  const handleDeleteCustom = (id: string) => {
    setProviders((prev) => prev.filter((p) => p.id !== id))
    setDeletedIds((prev) => [...prev, id])
  }

  const handleSave = async () => {
    setSaveState('saving')
    setStatusMsg('')
    setError('')
    try {
      const payloadProviders = providers.map((p) => ({
        id: p.id,
        name: p.name,
        protocol: p.protocol,
        deployment: p.deployment,
        base_url: p.base_url,
        default_model: p.default_model,
        api_key: pendingKeys[p.id] || undefined,
        extra_headers: p.extra_headers,
        is_custom: p.is_custom,
      }))

      const res = await apiFetch<ModelSettingsResponse>('/api/v1/settings/models', {
        method: 'PUT',
        body: JSON.stringify({
          task_configs: taskConfigs,
          providers: payloadProviders,
          delete_provider_ids: deletedIds,
        }),
      })
      setData(res)
      setProviders(res.providers)
      setTaskConfigs(res.task_configs)
      setPendingKeys({})
      setDeletedIds([])
      setSaveState('saved')

      if (dirtyEmbeddingSpaces.length > 0) {
        const spaceParam =
          dirtyEmbeddingSpaces.includes('domain') && dirtyEmbeddingSpaces.includes('structure')
            ? 'both'
            : dirtyEmbeddingSpaces[0]
        setDirtyEmbeddingSpaces([])
        try {
          const reRes = await apiFetch<{ message: string }>('/api/v1/settings/models/reindex', {
            method: 'POST',
            body: JSON.stringify({ space: spaceParam, background: true }),
          })
          setStatusMsg(`設定已儲存！${reRes.message}`)
        } catch {
          setStatusMsg('全平台 API 設定已儲存並生效！')
        }
      } else {
        setStatusMsg('全平台 API 設定已成功儲存並生效！')
      }
      setTimeout(() => {
        setSaveState((curr) => (curr === 'saved' ? 'idle' : curr))
      }, 3000)
    } catch (err) {
      setSaveState('error')
      setError(err instanceof Error ? err.message : '儲存失敗')
    }
  }

  const handleTest = async (p: ProviderProfile) => {
    setTestStates((prev) => ({ ...prev, [p.id]: { status: 'testing' } }))
    setStatusMsg('')
    setError('')
    try {
      const res = await apiFetch<{ ok: boolean; latency_ms: number; sample: string }>(
        '/api/v1/settings/models/test',
        {
          method: 'POST',
          body: JSON.stringify({
            provider: p.id,
            protocol: p.protocol,
            model: p.default_model || 'gpt-4o-mini',
            api_key: pendingKeys[p.id] || undefined,
            base_url: p.base_url,
            extra_headers: p.extra_headers,
          }),
        },
      )
      setTestStates((prev) => ({
        ...prev,
        [p.id]: {
          status: 'ok',
          latencyMs: res.latency_ms,
          message: res.sample,
        },
      }))
      setStatusMsg(`連線成功 (${p.name} / ${p.default_model})，延遲 ${res.latency_ms}ms · ${res.sample}`)
      fetchProviderModels(p, { silent: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : '連線測試失敗'
      setTestStates((prev) => ({
        ...prev,
        [p.id]: { status: 'error', message: msg },
      }))
      setError(`${p.name} 測試失敗：${msg}`)
    }
  }

  const handleManualReindex = async (space: 'domain' | 'structure') => {
    setReindexingSpace(space)
    setError('')
    try {
      const res = await apiFetch<{ message: string }>('/api/v1/settings/models/reindex', {
        method: 'POST',
        body: JSON.stringify({ space, background: false }),
      })
      setStatusMsg(res.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : '重建向量索引失敗')
    } finally {
      setReindexingSpace(null)
    }
  }

  const isEmbeddingTaskType = (taskType: string) =>
    taskType === 'embedding_domain' || taskType === 'embedding_structure'

  const resolveNextTaskConfig = (curr: TaskModelConfig, patch: Partial<TaskModelConfig>): TaskModelConfig => {
    const next = { ...curr, ...patch }
    if (patch.provider) {
      const matched = providers.find((p) => p.id === patch.provider)
      if (matched) {
        next.deployment = matched.deployment
        if (!patch.model && matched.default_model) {
          next.model = matched.default_model
        }
      }
    }
    return next
  }

  const updateTask = (taskType: string, patch: Partial<TaskModelConfig>) => {
    setTaskConfigs((prev) => {
      const curr = prev[taskType] || { provider: 'gemini', model: 'gemini-3.8-flash', deployment: 'cloud' }
      return { ...prev, [taskType]: resolveNextTaskConfig(curr, patch) }
    })
  }

  const requestTaskUpdate = (
    item: ModelAdvisoryItem,
    patch: Partial<TaskModelConfig>,
    resetCustomField?: string,
  ) => {
    const curr = taskConfigs[item.task_type] || item.current_config
    const next = resolveNextTaskConfig(curr, patch)
    if (
      isEmbeddingTaskType(item.task_type) &&
      (next.provider !== curr.provider || next.model !== curr.model)
    ) {
      setPendingEmbeddingChange({
        taskType: item.task_type,
        label: item.label,
        prevProvider: curr.provider,
        prevModel: curr.model,
        nextProvider: next.provider,
        nextModel: next.model,
        patch,
        resetCustomField,
      })
      return
    }
    updateTask(item.task_type, patch)
    if (resetCustomField) {
      setCustomModelInputs((prev) => ({ ...prev, [resetCustomField]: false }))
    }
  }

  const renderModelSelector = (
    fieldKey: string,
    providerId: string,
    value: string,
    onChange: (nextModel: string) => void,
    placeholder: string,
    extraClass = 'rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none',
    requireConfirm = false,
  ) => {
    const fetched = modelsByProvider[providerId] || []
    const options = Array.from(new Set([value, ...fetched].filter(Boolean)))
    const isCustom = Boolean(customModelInputs[fieldKey])

    if (isCustom) {
      const draftVal = requireConfirm ? (customModelDrafts[fieldKey] ?? value) : value
      return (
        <div className="flex items-center gap-1 min-w-0">
          <input
            type="text"
            value={draftVal}
            onChange={(e) => {
              if (requireConfirm) {
                setCustomModelDrafts((prev) => ({ ...prev, [fieldKey]: e.target.value }))
              } else {
                onChange(e.target.value)
              }
            }}
            placeholder={placeholder}
            className={`w-full min-w-0 ${extraClass}`}
          />
          {requireConfirm && (
            <button
              type="button"
              disabled={!draftVal.trim() || draftVal.trim() === value}
              onClick={() => onChange(draftVal.trim())}
              className="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
            >
              套用
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setCustomModelInputs((prev) => ({ ...prev, [fieldKey]: false }))
              if (requireConfirm) {
                setCustomModelDrafts((prev) => {
                  const copy = { ...prev }
                  delete copy[fieldKey]
                  return copy
                })
              }
            }}
            className="shrink-0 rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"
            title="切回自動抓取選單"
          >
            {fetched.length > 0 ? '選單' : '取消'}
          </button>
        </div>
      )
    }

    return (
      <select
        value={value}
        onChange={(e) => {
          if (e.target.value === '__custom__') {
            if (requireConfirm) {
              setCustomModelDrafts((prev) => ({ ...prev, [fieldKey]: value }))
            }
            setCustomModelInputs((prev) => ({ ...prev, [fieldKey]: true }))
          } else {
            onChange(e.target.value)
          }
        }}
        className={`w-full min-w-0 ${extraClass}`}
      >
        {options.length === 0 && <option value="">{placeholder}</option>}
        {options.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
        <option value="__custom__">✎ 手動輸入模型名稱...</option>
      </select>
    )
  }

  if (!data) {
    return <div className="p-12 text-center text-sm text-slate-400">載入 AI...</div>
  }

  const totalTokens =
    data.usage_summary.total_input_tokens + data.usage_summary.total_output_tokens
  const byProvider = data.usage_summary.by_provider || []
  const usageByProviderId = Object.fromEntries(
    byProvider.map((u) => [u.provider_id, u]),
  ) as Record<string, ProviderUsageItem>

  const renderSaveButton = () => (
    <button
      onClick={handleSave}
      disabled={saveState === 'saving'}
      className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-all duration-300 ${
        saveState === 'saved'
          ? 'bg-emerald-600 shadow-lg shadow-emerald-500/30 scale-[1.03]'
          : saveState === 'error'
          ? 'bg-rose-600 shadow-lg shadow-rose-500/25'
          : 'bg-indigo-600 hover:bg-indigo-500 shadow-md shadow-indigo-500/20'
      } disabled:opacity-50`}
    >
      {saveState === 'saving' ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          儲存中...
        </>
      ) : saveState === 'saved' ? (
        <>
          <Check className="h-3.5 w-3.5 animate-bounce" />
          已儲存生效！
        </>
      ) : saveState === 'error' ? (
        <>
          <XCircle className="h-3.5 w-3.5" />
          儲存失敗，請重試
        </>
      ) : (
        '儲存所有設定'
      )}
    </button>
  )

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">AI 設定</h1>
          <p className="mt-1 text-sm text-slate-400">
            支援任意雲端 API 平台（Gemini、OpenAI、Anthropic、OpenRouter、DeepSeek、Groq、xAI、Qwen 及任何自訂 OpenAI/Anthropic 相容端點）與本地 Ollama。
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5 text-xs shrink-0">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2 whitespace-nowrap">
            <span className="text-slate-400">文獻數：</span>
            <span className="font-semibold text-white tabular-nums">{data.usage_summary.paper_count} 篇</span>
          </div>

          {/* 依 API 平台分類之累計 Token 浮窗 */}
          <div className="group relative">
            <div className="cursor-help rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2 inline-flex items-center gap-1.5 hover:border-indigo-500/50 transition whitespace-nowrap">
              <span className="text-slate-400">API 用量：</span>
              <span className="font-semibold text-indigo-300 tabular-nums">
                {formatCompactTokens(totalTokens)}
              </span>
              {byProvider.length > 0 && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {byProvider.length} 平台
                </span>
              )}
              <HelpCircle className="h-3.5 w-3.5 text-slate-400 group-hover:text-indigo-300 transition" />
            </div>

            <div className="pointer-events-none opacity-0 group-hover:opacity-100 group-hover:pointer-events-auto transition-all duration-200 absolute right-0 top-full mt-2 z-40 w-96 max-w-[90vw] rounded-2xl border border-indigo-500/30 bg-slate-950/95 p-4 shadow-2xl backdrop-blur-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">各平台 API Token 用量追蹤</span>
                <span className="text-[11px] font-mono text-indigo-300 tabular-nums">
                  總計 {totalTokens.toLocaleString()}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Token 為 AI 計量單位。以下依不同平台分別累計，方便核對各家帳單：
              </p>

              {byProvider.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-center text-[11px] text-slate-400">
                  目前尚未產生 AI API 呼叫紀錄
                </div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                  {byProvider.map((u) => (
                    <div
                      key={u.provider_id}
                      className="rounded-xl border border-slate-800 bg-slate-900/75 px-3 py-2 space-y-1 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-white truncate">
                            {u.provider_name}
                          </span>
                          <span
                            className={`rounded px-1 py-0.5 text-[9px] ${
                              u.deployment === 'local'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-cyan-500/15 text-cyan-300'
                            }`}
                          >
                            {u.deployment === 'local' ? '本地免計費' : '雲端'}
                          </span>
                        </div>
                        <span className="font-mono font-semibold text-indigo-300 tabular-nums shrink-0">
                          {u.total_tokens.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px] text-slate-400 tabular-nums">
                        <span>呼叫 {u.calls} 次</span>
                        <span>
                          輸入 {u.input_tokens.toLocaleString()} · 輸出 {u.output_tokens.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Universal Providers Section */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Key className="h-4 w-4 text-indigo-400" />
            全平台 API 設定
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowAddCustom((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
            >
              <Plus className="h-3.5 w-3.5" /> 新增自訂雲端平台
            </button>
            {renderSaveButton()}
          </div>
        </div>

        {showAddCustom && (
          <form
            onSubmit={handleAddCustomProvider}
            className="rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-indigo-200">
              接入任何自訂雲端平台（支援 OpenAI / Anthropic / Gemini 相容協定）
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="平台名稱（如 SiliconFlow / Azure）"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <select
                value={newProtocol}
                onChange={(e) => setNewProtocol(e.target.value as ProtocolType)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="openai_compatible">OpenAI 相容協定 (/chat/completions)</option>
                <option value="anthropic">Anthropic 相容協定 (/messages)</option>
                <option value="gemini">Google Gemini 相容協定</option>
                <option value="ollama">本地 Ollama 協定</option>
              </select>
              <input
                type="text"
                required
                value={newBaseUrl}
                onChange={(e) => setNewBaseUrl(e.target.value)}
                placeholder="Base URL (例: https://api.siliconflow.cn/v1)"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <input
                type="text"
                required
                value={newDefaultModel}
                onChange={(e) => setNewDefaultModel(e.target.value)}
                placeholder="模型 ID"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex flex-wrap gap-3 items-center">
              <input
                type="password"
                value={newApiKey}
                onChange={(e) => setNewApiKey(e.target.value)}
                placeholder="填入 API Key（本地端可留空）"
                className="flex-1 min-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                加入清單
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {providers.map((p) => {
            const hasKey = p.has_api_key || Boolean(pendingKeys[p.id])
            const tState = testStates[p.id] || { status: 'idle' }
            const pUsage = usageByProviderId[p.id]
            return (
              <div
                key={p.id}
                className={`rounded-xl border p-4 space-y-2.5 transition-colors duration-300 ${
                  tState.status === 'ok'
                    ? 'border-emerald-500/50 bg-emerald-950/15'
                    : tState.status === 'error'
                    ? 'border-rose-500/50 bg-rose-950/15'
                    : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-white truncate">{p.name}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                      {p.protocol}
                    </span>
                    {hasKey && (
                      <span className="text-emerald-400 inline-flex items-center gap-0.5 text-[10px] shrink-0">
                        <CheckCircle2 className="h-3 w-3" /> 已設定
                      </span>
                    )}
                    {pUsage && (
                      <span
                        title={`累計呼叫 ${pUsage.calls} 次（輸入 ${pUsage.input_tokens.toLocaleString()} / 輸出 ${pUsage.output_tokens.toLocaleString()}）`}
                        className="rounded bg-indigo-500/15 border border-indigo-500/30 px-1.5 py-0.5 text-[10px] text-indigo-300 tabular-nums shrink-0"
                      >
                        {formatCompactTokens(pUsage.total_tokens)} tok · {pUsage.calls}次
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={tState.status === 'testing'}
                      onClick={() => handleTest(p)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium transition-all duration-300 ${
                        tState.status === 'ok'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 scale-105'
                          : tState.status === 'error'
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                          : 'text-indigo-400 hover:bg-indigo-500/10 hover:text-indigo-300'
                      }`}
                    >
                      {tState.status === 'testing' ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          測試中...
                        </>
                      ) : tState.status === 'ok' ? (
                        <>
                          <Check className="h-3 w-3 animate-bounce" />
                          連線成功 ({tState.latencyMs}ms)
                        </>
                      ) : tState.status === 'error' ? (
                        <>
                          <XCircle className="h-3 w-3" />
                          連線失敗
                        </>
                      ) : (
                        '測試連線'
                      )}
                    </button>
                    {p.is_custom && (
                      <button
                        type="button"
                        onClick={() => handleDeleteCustom(p.id)}
                        className="text-slate-500 hover:text-rose-400"
                        title="移除自訂平台"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {p.protocol !== 'ollama' && (
                    <input
                      type="password"
                      value={pendingKeys[p.id] || ''}
                      onChange={(e) =>
                        setPendingKeys((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      onBlur={(e) => {
                        if (e.target.value.trim()) {
                          fetchProviderModels(p, { silent: true, apiKeyOverride: e.target.value })
                        }
                      }}
                      placeholder="填入 API Key"
                      className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  )}
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div className="flex-1 min-w-0">
                      {renderModelSelector(
                        `provider:${p.id}`,
                        p.id,
                        p.default_model,
                        (val) => updateProviderField(p.id, { default_model: val }),
                        '模型名稱',
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(fetchingModels[p.id])}
                      onClick={() => fetchProviderModels(p)}
                      className="shrink-0 rounded-lg border border-slate-800 bg-slate-900/90 p-1.5 text-slate-400 hover:border-indigo-500/40 hover:text-indigo-300 disabled:opacity-50 transition"
                      title="自動抓取此平台可用模型清單"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${fetchingModels[p.id] ? 'animate-spin text-indigo-400' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                {p.protocol !== 'gemini' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={p.base_url}
                      onChange={(e) => updateProviderField(p.id, { base_url: e.target.value })}
                      placeholder="Endpoint Base URL"
                      className="w-full rounded-lg border border-slate-800/80 bg-slate-900/60 px-2.5 py-1 text-[11px] text-slate-300 focus:border-indigo-500 focus:outline-none"
                    />
                    <div className="relative group/baseurl shrink-0">
                      <button
                        type="button"
                        aria-label="什麼是 API 端點連結"
                        className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-1 text-slate-400 hover:text-indigo-300 transition"
                      >
                        <HelpCircle className="h-3.5 w-3.5" />
                      </button>
                      <div className="pointer-events-none opacity-0 group-hover/baseurl:opacity-100 group-focus-within/baseurl:opacity-100 transition-opacity duration-200 absolute right-0 bottom-full mb-2 w-72 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-[11px] text-slate-300 shadow-2xl z-30 leading-relaxed">
                        <p className="font-semibold text-white mb-1">什麼是 API 端點連結（Base URL）？</p>
                        <p>這是接收 AI 請求的伺服器根網址：</p>
                        <ul className="mt-1 space-y-0.5 text-slate-400 list-disc pl-3.5">
                          <li>使用官方平台時，保留系統顯示的網址即可。</li>
                          <li>若改用自架代理、中轉站、OpenRouter 或本地 Ollama / vLLM 相容端點，可在此替換為該服務的完整網址。</li>
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {(statusMsg || error) && (
          <div
            className={`flex items-center gap-2 rounded-xl px-4 py-3 text-xs transition-all duration-300 ${
              error
                ? 'border border-rose-500/40 bg-rose-500/10 text-rose-200'
                : 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 shadow-lg shadow-emerald-950/30'
            }`}
          >
            {error ? (
              <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            )}
            <span>{error || statusMsg}</span>
          </div>
        )}
      </div>

      {/* Per-Task Advisory Matrix */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Cpu className="h-4 w-4 text-violet-400" />
            細分任務指派AI
          </h2>
          {renderSaveButton()}
        </div>

        <div className="grid grid-cols-1 gap-3">
          {data.advisories.map((item) => {
            const cfg = taskConfigs[item.task_type] || item.current_config
            const isCloudRec = item.recommended_deployment === 'cloud'
            const isEmbedding = isEmbeddingTaskType(item.task_type)
            return (
              <div
                key={item.task_type}
                className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
              >
                <div className="lg:col-span-7 min-w-0 space-y-1.5">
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
                  <p className="text-xs text-slate-400 leading-relaxed whitespace-pre-line">{item.rationale}</p>
                </div>

                <div className="lg:col-span-5 min-w-0 flex flex-wrap items-center gap-2 lg:justify-end">
                  <select
                    value={cfg.provider}
                    onChange={(e) => requestTaskUpdate(item, { provider: e.target.value })}
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none w-full sm:w-auto sm:max-w-[170px]"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.deployment === 'local' ? '本地' : '雲端'} · {p.name}
                      </option>
                    ))}
                  </select>

                  <div className="w-full sm:w-[175px] min-w-0">
                    {renderModelSelector(
                      `task:${item.task_type}`,
                      cfg.provider,
                      cfg.model,
                      (val) => requestTaskUpdate(item, { model: val }, `task:${item.task_type}`),
                      '模型名稱',
                      'rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none',
                      isEmbedding,
                    )}
                  </div>

                  {item.local_candidate && cfg.provider !== 'ollama' && (
                    <button
                      type="button"
                      onClick={() =>
                        requestTaskUpdate(item, {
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

                {isEmbedding && (
                  <div className="lg:col-span-12 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/90 leading-relaxed">
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        提醒：此欄位對應獨立向量空間，切換模型儲存時將自動於背景重建個人書庫索引（兩項 Embedding 欄位無需使用相同模型）。
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={reindexingSpace !== null}
                      onClick={() =>
                        handleManualReindex(
                          item.task_type === 'embedding_domain' ? 'domain' : 'structure',
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      {reindexingSpace ===
                      (item.task_type === 'embedding_domain' ? 'domain' : 'structure') ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      立即重建此空間索引
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {pendingEmbeddingChange && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 px-4 backdrop-blur-sm"
          onClick={() => setPendingEmbeddingChange(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-amber-500/35 bg-slate-900 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-amber-500/15 p-2.5 text-amber-400 shrink-0">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-base font-semibold text-white">
                  確定要變更「{pendingEmbeddingChange.label}」的模型嗎？
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  目前：<span className="font-mono text-slate-200">{pendingEmbeddingChange.prevProvider} / {pendingEmbeddingChange.prevModel}</span>
                  <br />
                  改為：<span className="font-mono text-amber-300">{pendingEmbeddingChange.nextProvider} / {pendingEmbeddingChange.nextModel}</span>
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  若在 Phase 2 切換此 Embedding 模型，請確保重新建立此欄位的向量索引，以免新舊模型維度或座標系衝突。
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingEmbeddingChange(null)}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  updateTask(pendingEmbeddingChange.taskType, pendingEmbeddingChange.patch)
                  const spaceKey =
                    pendingEmbeddingChange.taskType === 'embedding_domain' ? 'domain' : 'structure'
                  setDirtyEmbeddingSpaces((prev) =>
                    prev.includes(spaceKey) ? prev : [...prev, spaceKey],
                  )
                  if (pendingEmbeddingChange.resetCustomField) {
                    const fKey = pendingEmbeddingChange.resetCustomField
                    setCustomModelInputs((prev) => ({ ...prev, [fKey]: false }))
                    setCustomModelDrafts((prev) => {
                      const copy = { ...prev }
                      delete copy[fKey]
                      return copy
                    })
                  }
                  setPendingEmbeddingChange(null)
                }}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500"
              >
                確認切換
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
