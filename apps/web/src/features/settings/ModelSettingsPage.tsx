import { FormEvent, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Check,
  CheckCircle2,
  Cloud,
  Cpu,
  DatabaseBackup,
  HardDrive,
  HelpCircle,
  Key,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { DataBackupGuideModal } from '../../components/DataBackupGuideModal'
import { HelpPopover } from '../../components/HelpPopover'
import { useI18nStore } from '../../stores/i18nStore'
import { GeneralSettingsPanel } from './GeneralSettingsPanel'
import { MailSettingsSection } from './MailSettingsSection'
import { McpControlPanel } from './McpControlPanel'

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
  const { locale, t } = useI18nStore()
  const location = useLocation()
  const navigate = useNavigate()
  const activeTab: 'general' | 'api' | 'mcp' = location.pathname.startsWith('/settings/general')
    ? 'general'
    : location.pathname.startsWith('/integrations/mcp')
    ? 'mcp'
    : 'api'
  const [data, setData] = useState<ModelSettingsResponse | null>(null)
  const [providers, setProviders] = useState<ProviderProfile[]>([])
  const [pendingKeys, setPendingKeys] = useState<Record<string, string>>({})
  const [taskConfigs, setTaskConfigs] = useState<Record<string, TaskModelConfig>>({})
  const [deletedIds, setDeletedIds] = useState<string[]>([])

  // Add custom cloud provider state
  const [showAddCustom, setShowAddCustom] = useState(false)
  const [backupGuideOpen, setBackupGuideOpen] = useState(false)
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
        setError(t('settings.needKeyForModels', { name: p.name }))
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
        setStatusMsg(t('settings.fetchedModelsMsg', { name: p.name, count: (res.models || []).length }))
      }
    } catch (err) {
      if (!options?.silent) {
        setError(err instanceof Error ? err.message : t('settings.fetchModelsError', { name: p.name }))
      }
    } finally {
      setFetchingModels((prev) => ({ ...prev, [p.id]: false }))
    }
  }

  const loadSettings = async (targetLocale = locale) => {
    try {
      const res = await apiFetch<ModelSettingsResponse>(
        `/api/v1/settings/models?lang=${encodeURIComponent(targetLocale)}`,
      )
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
      setError(err instanceof Error ? err.message : t('settings.loadSettingsError'))
    }
  }

  useEffect(() => {
    void loadSettings(locale)
  }, [locale])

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
    setStatusMsg(t('settings.customAddedMsg', { name: added.name }))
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
          setStatusMsg(t('settings.saveAndReindexMsg', { msg: reRes.message }))
        } catch {
          setStatusMsg(t('settings.saveSuccessMsg'))
        }
      } else {
        setStatusMsg(t('settings.saveSuccessMsg'))
      }
      setTimeout(() => {
        setSaveState((curr) => (curr === 'saved' ? 'idle' : curr))
      }, 3000)
    } catch (err) {
      setSaveState('error')
      setError(err instanceof Error ? err.message : t('settings.saveError'))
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
      setStatusMsg(
        t('settings.testSuccessMsg', {
          name: p.name,
          model: p.default_model,
          ms: res.latency_ms,
          sample: res.sample,
        }),
      )
      fetchProviderModels(p, { silent: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('settings.testFailedMsg')
      setTestStates((prev) => ({
        ...prev,
        [p.id]: { status: 'error', message: msg },
      }))
      setError(t('settings.testFailedNamedMsg', { name: p.name, msg }))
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
      setError(err instanceof Error ? err.message : t('settings.reindexError'))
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
    extraClass = 'rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none',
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
              className="shrink-0 rounded-lg border border-[#c59b48]/45 bg-[#fffaf0] px-2 py-1.5 text-[11px] font-medium text-[#9a6b1b] hover:bg-amber-100/70 disabled:opacity-40"
            >
              {t('settings.applyBtn')}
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
            className="shrink-0 rounded-lg border border-[#c59b48]/35 bg-white px-2 py-1.5 text-[11px] text-[#5e3646] hover:bg-rose-50"
            title={t('settings.switchToDropdownTooltip')}
          >
            {fetched.length > 0 ? t('settings.dropdownLabel') : t('common.cancel')}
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
        <option value="__custom__">{t('settings.manualModelOption')}</option>
      </select>
    )
  }

  const totalTokens = data
    ? data.usage_summary.total_input_tokens + data.usage_summary.total_output_tokens
    : 0
  const byProvider = data?.usage_summary.by_provider || []
  const usageByProviderId = Object.fromEntries(
    byProvider.map((u) => [u.provider_id, u]),
  ) as Record<string, ProviderUsageItem>

  const renderSaveButton = () => (
    <button
      onClick={handleSave}
      disabled={saveState === 'saving'}
      className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-all duration-300 ${
        saveState === 'saved'
          ? 'bg-sky-600 shadow-lg shadow-sky-500/25 scale-[1.03]'
          : saveState === 'error'
          ? 'bg-rose-700 shadow-lg shadow-rose-500/25'
          : 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] hover:brightness-105 shadow-md shadow-rose-500/20'
      } disabled:opacity-50`}
    >
      {saveState === 'saving' ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('settings.saving')}
        </>
      ) : saveState === 'saved' ? (
        <>
          <Check className="h-3.5 w-3.5 animate-bounce" />
          {t('settings.savedSuccessBtn')}
        </>
      ) : saveState === 'error' ? (
        <>
          <XCircle className="h-3.5 w-3.5" />
          {t('settings.saveFailBtn')}
        </>
      ) : (
        t('settings.saveAllBtn')
      )}
    </button>
  )

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-6">
      <div className="salon-surface rounded-3xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#3d1e2b]">
              {activeTab === 'general' ? t('settings.generalHeaderTitle') : t('settings.title')}
            </h1>
            <p className="mt-1 text-sm text-[#5e3646]">
              {activeTab === 'general' ? t('settings.generalHeaderSubtitle') : t('settings.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5 text-xs shrink-0">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('auth:open-change-password'))}
            className="salon-surface rounded-xl px-3.5 py-2 inline-flex items-center gap-1.5 font-medium text-[#4e2d3b] hover:border-[#d6336c]/45 hover:bg-rose-50 transition whitespace-nowrap"
          >
            <Key className="h-3.5 w-3.5 text-[#c59b48]" />
            <span>{t('auth.changePasswordTitle')}</span>
          </button>

          <div className="salon-surface rounded-xl px-3.5 py-2 whitespace-nowrap">
            <span className="text-[#7d5a68]">{t('settings.papersLabel')}</span>
            <span className="font-semibold text-[#3d1e2b] tabular-nums">
              {t('settings.papersCount', { count: data?.usage_summary.paper_count ?? 0 })}
            </span>
          </div>

          {/* 依 API 平台分類之累計 Token 浮窗（透過 Portal 渲染避免被下方卡片遮擋） */}
          <HelpPopover
            panelWidth={384}
            content={
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-serif-display text-xs font-bold text-[#3d1e2b]">
                    {t('settings.tokenPopoverTitle')}
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-[#d6336c] tabular-nums">
                    {t('settings.tokenPopoverTotal', { total: totalTokens.toLocaleString() })}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-[#7d5a68]">
                  {t('settings.tokenPopoverDesc')}
                </p>

                {byProvider.length === 0 ? (
                  <div className="rounded-xl border border-[#c59b48]/25 bg-white p-3 text-center text-[11px] text-[#7d5a68]">
                    {t('settings.usageEmpty')}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                    {byProvider.map((u) => (
                      <div
                        key={u.provider_id}
                        className="rounded-xl border border-[#c59b48]/25 bg-white px-3 py-2 space-y-1 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-semibold text-[#3d1e2b] truncate">
                              {u.provider_name}
                            </span>
                            <span
                              className={`rounded px-1 py-0.5 text-[9px] ${
                                u.deployment === 'local'
                                  ? 'bg-amber-50 text-[#9a6b1b] border border-[#c59b48]/30'
                                  : 'bg-sky-50 text-sky-700 border border-sky-200'
                              }`}
                            >
                              {u.deployment === 'local' ? t('settings.deploymentLocalFree') : t('settings.deploymentCloudShort')}
                            </span>
                          </div>
                          <span className="font-mono font-semibold text-[#d6336c] tabular-nums shrink-0">
                            {u.total_tokens.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex justify-between text-[10px] text-[#7d5a68] tabular-nums">
                          <span>{t('settings.usageCalls', { calls: u.calls })}</span>
                          <span>
                            {t('settings.usageInOut', {
                              inTok: u.input_tokens.toLocaleString(),
                              outTok: u.output_tokens.toLocaleString(),
                            })}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            }
          >
            <div
              tabIndex={0}
              className="cursor-help salon-surface rounded-xl px-3.5 py-2 inline-flex items-center gap-1.5 hover:border-[#d6336c]/45 transition whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-[#d6336c]/35"
            >
              <span className="text-[#7d5a68]">{t('settings.apiUsageLabel')}</span>
              <span className="font-semibold text-[#d6336c] tabular-nums">
                {formatCompactTokens(totalTokens)}
              </span>
              {byProvider.length > 0 && (
                <span className="rounded bg-[#fceef3] px-1.5 py-0.5 text-[10px] text-[#9d174d]">
                  {t('settings.providersCount', { count: byProvider.length })}
                </span>
              )}
              <HelpCircle className="h-3.5 w-3.5 text-[#9e7c89] transition" />
            </div>
          </HelpPopover>
        </div>
      </div>

      {/* Three-Sub-Tab Switcher: General Settings vs API & Model Settings vs External Agent Collaboration (MCP) */}
      <div className="flex flex-wrap items-center gap-2 border-t border-[#c59b48]/25 pt-4">
        <button
          type="button"
          onClick={() => navigate('/settings/general')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'general'
              ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-md shadow-rose-500/20'
              : 'border border-[#c59b48]/35 bg-white text-[#5e3646] hover:bg-rose-50'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>{t('settings.tabs.general')}</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/settings/models')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'api'
              ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-md shadow-rose-500/20'
              : 'border border-[#c59b48]/35 bg-white text-[#5e3646] hover:bg-rose-50'
          }`}
        >
          <Cpu className="h-3.5 w-3.5" />
          <span>{t('settings.tabs.api')}</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/integrations/mcp')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'mcp'
              ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-md shadow-rose-500/20'
              : 'border border-[#c59b48]/35 bg-white text-[#5e3646] hover:bg-rose-50'
          }`}
        >
          <PlugZap className="h-3.5 w-3.5" />
          <span>{t('settings.tabs.mcp')}</span>
        </button>
      </div>
      </div>

      {activeTab === 'general' ? (
        <GeneralSettingsPanel />
      ) : activeTab === 'mcp' ? (
        <McpControlPanel onSwitchToApiSettings={() => navigate('/settings/models')} />
      ) : !data ? (
        <div className="salon-surface rounded-2xl p-10 text-center text-sm text-[#5e3646]">{t('settings.loadingAi')}</div>
      ) : (
        <>

      {/* Universal Providers Section */}
      <div className="salon-surface rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-serif-display text-sm font-bold text-[#3d1e2b]">
            <Key className="h-4 w-4 text-[#c59b48]" />
            {t('settings.providersTitle')}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowAddCustom((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/40 bg-[#fffaf0] px-3 py-2 text-xs font-medium text-[#8f6318] hover:bg-amber-100/60"
            >
              <Plus className="h-3.5 w-3.5" /> {t('settings.addCustomBtn')}
            </button>
            {renderSaveButton()}
          </div>
        </div>

        {showAddCustom && (
          <form
            onSubmit={handleAddCustomProvider}
            className="rounded-2xl border border-[#d6336c]/30 bg-[#fceef3]/65 p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-[#9d174d]">
              {t('settings.customFormTitle')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('settings.customNamePlaceholder')}
                className="rounded-lg border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              />
              <select
                value={newProtocol}
                onChange={(e) => setNewProtocol(e.target.value as ProtocolType)}
                className="rounded-lg border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              >
                <option value="openai_compatible">{t('settings.protoOpenai')}</option>
                <option value="anthropic">{t('settings.protoAnthropic')}</option>
                <option value="gemini">{t('settings.protoGemini')}</option>
                <option value="ollama">{t('settings.protoOllama')}</option>
              </select>
              <input
                type="text"
                required
                value={newBaseUrl}
                onChange={(e) => setNewBaseUrl(e.target.value)}
                placeholder={t('settings.customBaseUrlPlaceholder')}
                className="rounded-lg border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              />
              <input
                type="text"
                required
                value={newDefaultModel}
                onChange={(e) => setNewDefaultModel(e.target.value)}
                placeholder={t('settings.customModelIdPlaceholder')}
                className="rounded-lg border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              />
            </div>
            <div className="flex flex-wrap gap-3 items-center">
              <input
                type="password"
                value={newApiKey}
                onChange={(e) => setNewApiKey(e.target.value)}
                placeholder={t('settings.customKeyPlaceholder')}
                className="flex-1 min-w-[220px] rounded-lg border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#d6336c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#be185d]"
              >
                {t('settings.addToListBtn')}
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
                className={`rounded-2xl border p-4 space-y-2.5 transition-colors duration-300 ${
                  tState.status === 'ok'
                    ? 'border-sky-300 bg-sky-50/75'
                    : tState.status === 'error'
                    ? 'border-rose-300 bg-rose-50/80'
                    : 'border-[#c59b48]/25 bg-white/85'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-[#3d1e2b] truncate">{p.name}</span>
                    <span className="rounded bg-[#fceef3] px-1.5 py-0.5 text-[10px] text-[#7d5a68]">
                      {p.protocol}
                    </span>
                    {hasKey && (
                      <span className="text-sky-700 inline-flex items-center gap-0.5 text-[10px] shrink-0 font-medium">
                        <CheckCircle2 className="h-3 w-3" /> {t('settings.configuredBadge')}
                      </span>
                    )}
                    {pUsage && (
                      <span
                        title={t('settings.providerUsageTitle', {
                          calls: pUsage.calls,
                          inTok: pUsage.input_tokens.toLocaleString(),
                          outTok: pUsage.output_tokens.toLocaleString(),
                        })}
                        className="rounded bg-[#fffaf0] border border-[#c59b48]/35 px-1.5 py-0.5 text-[10px] text-[#9a6b1b] tabular-nums shrink-0"
                      >
                        {t('settings.providerUsageCompact', {
                          tokens: formatCompactTokens(pUsage.total_tokens),
                          calls: pUsage.calls,
                        })}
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
                          ? 'bg-sky-100 text-sky-800 border border-sky-300 scale-105'
                          : tState.status === 'error'
                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                          : 'text-[#d6336c] hover:bg-rose-50 hover:text-[#be185d]'
                      }`}
                    >
                      {tState.status === 'testing' ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          {t('settings.testing')}
                        </>
                      ) : tState.status === 'ok' ? (
                        <>
                          <Check className="h-3 w-3 animate-bounce" />
                          {t('settings.testSuccessShort', { ms: tState.latencyMs ?? 0 })}
                        </>
                      ) : tState.status === 'error' ? (
                        <>
                          <XCircle className="h-3 w-3" />
                          {t('settings.testFailShort')}
                        </>
                      ) : (
                        t('settings.testBtn')
                      )}
                    </button>
                    {p.is_custom && (
                      <button
                        type="button"
                        onClick={() => handleDeleteCustom(p.id)}
                        className="text-[#9e7c89] hover:text-[#d6336c]"
                        title={t('settings.removeCustomTooltip')}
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
                      placeholder={t('settings.apiKeyPlaceholder')}
                      className="rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1.5 text-xs text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                    />
                  )}
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div className="flex-1 min-w-0">
                      {renderModelSelector(
                        `provider:${p.id}`,
                        p.id,
                        p.default_model,
                        (val) => updateProviderField(p.id, { default_model: val }),
                        t('settings.modelNamePlaceholder'),
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(fetchingModels[p.id])}
                      onClick={() => fetchProviderModels(p)}
                      className="shrink-0 rounded-lg border border-[#c59b48]/35 bg-white p-1.5 text-[#7d5a68] hover:border-[#d6336c]/45 hover:text-[#d6336c] disabled:opacity-50 transition"
                      title={t('settings.fetchModelsTooltip')}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${fetchingModels[p.id] ? 'animate-spin text-[#d6336c]' : ''}`}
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
                      className="w-full rounded-lg border border-[#c59b48]/25 bg-[#fffaf6] px-2.5 py-1 text-[11px] text-[#5e3646] focus:border-[#d6336c] focus:outline-none"
                    />
                    <HelpPopover
                      title={t('settings.baseUrlHelpTitle')}
                      description={t('settings.baseUrlHelpIntro')}
                      bullets={[t('settings.baseUrlHelpItem1'), t('settings.baseUrlHelpItem2')]}
                      className="shrink-0"
                    />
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
                ? 'border border-rose-300 bg-rose-50 text-rose-800'
                : 'border border-sky-300 bg-sky-50 text-sky-900 shadow-sm'
            }`}
          >
            {error ? (
              <XCircle className="h-4 w-4 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-sky-600 shrink-0" />
            )}
            <span>{error || statusMsg}</span>
          </div>
        )}
      </div>

      {/* Per-Task Advisory Matrix */}
      <div className="space-y-3">
        <div className="salon-surface rounded-2xl px-5 py-3.5 flex items-center justify-between gap-3">
          <h2 className="font-serif-display text-base font-bold text-[#3d1e2b] flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#d6336c]" />
            {t('settings.tasksTitle')}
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
                className="salon-surface rounded-2xl p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
              >
                <div className="lg:col-span-7 min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[#fceef3] border border-rose-200 px-2 py-0.5 text-[10px] font-medium text-[#9d174d]">
                      {item.phase}
                    </span>
                    <span className="font-serif-display text-sm font-bold text-[#3d1e2b]">{item.label}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        isCloudRec
                          ? 'bg-sky-50 text-sky-700 border border-sky-200'
                          : 'bg-[#fffaf0] text-[#9a6b1b] border border-[#c59b48]/40'
                      }`}
                    >
                      {isCloudRec ? <Cloud className="h-3 w-3" /> : <HardDrive className="h-3 w-3" />}
                      {item.recommendation_badge}
                    </span>
                  </div>
                  <p className="text-xs text-[#6e4556] leading-relaxed whitespace-pre-line">{item.rationale}</p>
                </div>

                <div className="lg:col-span-5 min-w-0 flex flex-wrap items-center gap-2 lg:justify-end">
                  <select
                    value={cfg.provider}
                    onChange={(e) => requestTaskUpdate(item, { provider: e.target.value })}
                    className="rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none w-full sm:w-auto sm:max-w-[170px]"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.deployment === 'local' ? t('settings.deploymentLocalShort') : t('settings.deploymentCloudShort')} · {p.name}
                      </option>
                    ))}
                  </select>

                  <div className="w-full sm:w-[175px] min-w-0">
                    {renderModelSelector(
                      `task:${item.task_type}`,
                      cfg.provider,
                      cfg.model,
                      (val) => requestTaskUpdate(item, { model: val }, `task:${item.task_type}`),
                      t('settings.modelNamePlaceholder'),
                      'rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none',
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
                      className="rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-2 text-[11px] text-[#5e3646] hover:bg-rose-50 whitespace-nowrap"
                      title={t('settings.tryLocalTooltip')}
                    >
                      {t('settings.tryLocalBtn')}
                    </button>
                  )}
                </div>

                {isEmbedding && (
                  <div className="lg:col-span-12 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c59b48]/40 bg-[#fffaf0] px-3 py-2 text-[11px] text-[#8f6318] leading-relaxed">
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="h-3.5 w-3.5 text-[#c59b48] shrink-0 mt-0.5" />
                      <span>
                        {t('settings.embeddingReminder')}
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
                      className="inline-flex items-center gap-1 rounded-lg border border-[#c59b48]/50 bg-amber-100/70 px-2.5 py-1 text-[11px] font-medium text-[#754f11] hover:bg-amber-200/70 disabled:opacity-50"
                    >
                      {reindexingSpace ===
                      (item.task_type === 'embedding_domain' ? 'domain' : 'structure') ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      {t('settings.reindexNowBtn')}
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <MailSettingsSection />

      {/* Local Database Backup, Recovery & Cross-Device Migration Card */}
      <div className="salon-surface rounded-3xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="rounded-2xl border border-emerald-300/60 bg-emerald-50 p-2.5 text-emerald-700 shrink-0 mt-0.5">
            <DatabaseBackup className="h-5 w-5" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <h2 className="font-serif-display text-base font-bold text-[#3d1e2b]">
              {t('backup.cardTitle')}
            </h2>
            <p className="text-xs text-[#5e3646] leading-relaxed">
              {t('backup.cardDesc')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setBackupGuideOpen(true)}
          className="inline-flex items-center justify-center gap-2 shrink-0 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-4 py-2.5 text-xs font-semibold text-[#754f11] hover:bg-amber-100/70 transition shadow-sm"
        >
          <DatabaseBackup className="h-4 w-4 text-[#c59b48]" />
          <span>{t('backup.openGuideBtn')}</span>
        </button>
      </div>

      <DataBackupGuideModal open={backupGuideOpen} onClose={() => setBackupGuideOpen(false)} />

      {pendingEmbeddingChange && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/35 px-4 backdrop-blur-sm"
          onClick={() => setPendingEmbeddingChange(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-[#c59b48]/45 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-[#fffaf0] border border-[#c59b48]/35 p-2.5 text-[#c59b48] shrink-0">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                  {t('settings.confirmEmbedTitle', { label: pendingEmbeddingChange.label })}
                </h3>
                <p className="text-xs text-[#5e3646] leading-relaxed">
                  {t('settings.confirmEmbedCurrent')}<span className="font-mono text-[#3d1e2b]">{pendingEmbeddingChange.prevProvider} / {pendingEmbeddingChange.prevModel}</span>
                  <br />
                  {t('settings.confirmEmbedNext')}<span className="font-mono font-semibold text-[#be185d]">{pendingEmbeddingChange.nextProvider} / {pendingEmbeddingChange.nextModel}</span>
                </p>
                <p className="text-xs text-[#7d5a68] leading-relaxed">
                  {t('settings.confirmEmbedDesc')}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingEmbeddingChange(null)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
              >
                {t('common.cancel')}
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
                className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white hover:brightness-105"
              >
                {t('settings.confirmSwitchBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  )
}
