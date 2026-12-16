import { FormEvent, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BookMarked,
  Check,
  CheckCircle2,
  Circle,
  ClipboardCopy,
  Clock,
  Cpu,
  Database,
  FolderGit2,
  HelpCircle,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wand2,
  XCircle,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useI18nStore } from '../../stores/i18nStore'
import { useNebulaStore } from '../../stores/nebulaStore'

interface McpRuntimeInfo {
  mode: 'portable_exe' | 'dev_source'
  is_portable: boolean
  stdio_command: string
  stdio_args: string[]
  working_directory: string
  http_url: string
  port: number
}

interface McpHealthInfo {
  dialect: string
  journal_mode: string
  is_wal: boolean
  busy_timeout_ms: number
  active_token_count: number
  total_calls: number
  last_stdio_call_at: string | null
  last_http_call_at: string | null
}

interface McpPreferences {
  include_catalog_default: boolean
  allow_catalog_search: boolean
  default_consult_mode: 'retrieval_only' | 'deep_consult'
  max_deep_consult_per_minute: number
  max_calls_per_minute: number
  max_context_chars: number
}

interface McpOverviewResponse {
  runtime: McpRuntimeInfo
  health: McpHealthInfo
  preferences: McpPreferences
  academic_brain_model: {
    provider?: string
    model?: string
    deployment?: string
  }
}

interface McpTokenItem {
  id: string
  name: string
  token_prefix: string
  scopes: string[]
  last_used_at: string | null
  expires_at: string | null
  revoked_at: string | null
  created_at: string
}

interface McpAuditLogItem {
  id: string
  token_id: string | null
  token_name: string
  transport: string
  client_name: string
  method_or_tool: string
  request_summary: string
  referenced_papers: Array<{ id: string; title: string }>
  status: string
  tokens_used: number
  latency_ms: number
  created_at: string
}

interface WorkspaceContextItem {
  id: string
  project_name: string
  active_topics: string[]
  current_challenges_md: string
  is_active: boolean
  updated_at: string | null
}

interface McpSelfTestResult {
  ok: boolean
  wal_ok: boolean
  journal_mode: string
  busy_timeout_ms: number
  has_active_token: boolean
  active_token_count: number
  library_readable: boolean
  paper_count: number
  insight_count: number
  external_connected: boolean
  total_calls: number
}

type ClientPreset = 'antigravity' | 'cursor' | 'claude_desktop' | 'windsurf'

interface McpControlPanelProps {
  onSwitchToApiSettings: () => void
}

function formatTs(iso: string | null | undefined, emptyLabel: string): string {
  if (!iso) return emptyLabel
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString()
}

export function McpControlPanel({ onSwitchToApiSettings }: McpControlPanelProps) {
  const { locale, t } = useI18nStore()
  const isEn = locale === 'en'
  const { mcpGuideDismissed, markMcpGuideDismissed } = useNebulaStore()
  const [guideOpen, setGuideOpen] = useState(!mcpGuideDismissed)

  const [overview, setOverview] = useState<McpOverviewResponse | null>(null)
  const [prefs, setPrefs] = useState<McpPreferences>({
    include_catalog_default: false,
    allow_catalog_search: true,
    default_consult_mode: 'retrieval_only',
    max_deep_consult_per_minute: 6,
    max_calls_per_minute: 60,
    max_context_chars: 24000,
  })
  const [tokens, setTokens] = useState<McpTokenItem[]>([])
  const [logs, setLogs] = useState<McpAuditLogItem[]>([])
  const [workspaces, setWorkspaces] = useState<WorkspaceContextItem[]>([])

  const [loading, setLoading] = useState(true)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [prefsMsg, setPrefsMsg] = useState('')
  const [error, setError] = useState('')

  // Token creation form
  const [tokenName, setTokenName] = useState('My Laptop Antigravity')
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'read:library',
    'consult:brain',
    'write:insights',
  ])
  const [expiresInDays, setExpiresInDays] = useState<string>('')
  const [creatingToken, setCreatingToken] = useState(false)
  const [createdPlaintext, setCreatedPlaintext] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Config wizard state
  const [clientPreset, setClientPreset] = useState<ClientPreset>('antigravity')
  const [transportTab, setTransportTab] = useState<'stdio' | 'http'>('stdio')
  const [wizardToken, setWizardToken] = useState('')
  const [selfTesting, setSelfTesting] = useState(false)
  const [selfTestResult, setSelfTestResult] = useState<McpSelfTestResult | null>(null)
  const [needTokenWarn, setNeedTokenWarn] = useState(false)

  const loadAll = async () => {
    setError('')
    try {
      const [ov, tk, lg, ws] = await Promise.all([
        apiFetch<McpOverviewResponse>('/api/v1/mcp/overview'),
        apiFetch<McpTokenItem[]>('/api/v1/mcp/tokens'),
        apiFetch<{ logs: McpAuditLogItem[] }>('/api/v1/mcp/audit-logs?limit=40'),
        apiFetch<{ contexts: WorkspaceContextItem[] }>('/api/v1/mcp/workspace-contexts'),
      ])
      setOverview(ov)
      setPrefs(ov.preferences)
      setTokens(tk)
      setLogs(lg.logs || [])
      setWorkspaces(ws.contexts || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load MCP overview')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAll()
  }, [])

  const toggleGuide = () => {
    setGuideOpen((prev) => {
      if (prev) markMcpGuideDismissed()
      return !prev
    })
  }

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 2000)
    } catch {
      // ignore clipboard errors in headless tests
    }
  }

  const handleSavePrefs = async () => {
    setSavingPrefs(true)
    setPrefsMsg('')
    setError('')
    try {
      const res = await apiFetch<{ ok: boolean; preferences: McpPreferences }>(
        '/api/v1/mcp/preferences',
        {
          method: 'PUT',
          body: JSON.stringify(prefs),
        },
      )
      setPrefs(res.preferences)
      setPrefsMsg(t('mcp.prefsSavedMsg'))
      window.setTimeout(() => setPrefsMsg(''), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save MCP preferences')
    } finally {
      setSavingPrefs(false)
    }
  }

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    )
  }

  const handleCreateToken = async (e: FormEvent) => {
    e.preventDefault()
    if (!tokenName.trim()) return
    setCreatingToken(true)
    setError('')
    try {
      const scopesToSend = selectedScopes.length > 0 ? selectedScopes : ['read:library']
      const res = await apiFetch<{ token: McpTokenItem; plaintext_token: string }>(
        '/api/v1/mcp/tokens',
        {
          method: 'POST',
          body: JSON.stringify({
            name: tokenName.trim(),
            scopes: scopesToSend,
            expires_in_days: expiresInDays ? Number(expiresInDays) : null,
          }),
        },
      )
      setCreatedPlaintext(res.plaintext_token)
      setWizardToken(res.plaintext_token)
      setNeedTokenWarn(false)
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create MCP token')
    } finally {
      setCreatingToken(false)
    }
  }

  const handleRevokeToken = async (id: string) => {
    try {
      await apiFetch(`/api/v1/mcp/tokens/${id}/revoke`, { method: 'POST' })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token')
    }
  }

  const handleDeleteToken = async (id: string) => {
    try {
      await apiFetch(`/api/v1/mcp/tokens/${id}`, { method: 'DELETE' })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete token')
    }
  }

  const handleToggleWorkspace = async (ctx: WorkspaceContextItem) => {
    try {
      await apiFetch(`/api/v1/mcp/workspace-contexts/${ctx.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !ctx.is_active }),
      })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update workspace context')
    }
  }

  const handleDeleteWorkspace = async (id: string) => {
    try {
      await apiFetch(`/api/v1/mcp/workspace-contexts/${id}`, { method: 'DELETE' })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete workspace context')
    }
  }

  const handleClearWorkspaces = async () => {
    try {
      await apiFetch('/api/v1/mcp/workspace-contexts', { method: 'DELETE' })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear workspace contexts')
    }
  }

  const configSnippet = useMemo(() => {
    const rt = overview?.runtime
    const tokenVal = wizardToken.trim() || 'neb_local_YOUR_TOKEN_HERE'
    if (transportTab === 'stdio') {
      const cmd = rt?.stdio_command || 'LearningLibrary.exe'
      const args = rt?.stdio_args || ['--mcp']
      const serverEntry: Record<string, unknown> = {
        command: cmd,
        args,
        env: {
          NEBULA_MCP_TOKEN: tokenVal,
        },
      }
      if (!rt?.is_portable && rt?.working_directory) {
        serverEntry.cwd = rt.working_directory
      }
      return JSON.stringify(
        {
          mcpServers: {
            learning_library: serverEntry,
          },
        },
        null,
        2,
      )
    }

    const httpUrl = rt?.http_url || 'http://127.0.0.1:8000/mcp'
    const entry =
      clientPreset === 'windsurf'
        ? {
            serverUrl: httpUrl,
            headers: {
              Authorization: `Bearer ${tokenVal}`,
            },
          }
        : {
            url: httpUrl,
            headers: {
              Authorization: `Bearer ${tokenVal}`,
            },
          }
    return JSON.stringify(
      {
        mcpServers: {
          learning_library: entry,
        },
      },
      null,
      2,
    )
  }, [overview, wizardToken, transportTab, clientPreset])

  const effectivePlainToken = (wizardToken.trim() || createdPlaintext.trim())
  const clientDisplayNames: Record<ClientPreset, string> = {
    antigravity: 'Antigravity',
    cursor: 'Cursor',
    claude_desktop: 'Claude Desktop',
    windsurf: 'Windsurf',
  }

  const agentAutoSetupPrompt = useMemo(() => {
    const targetName = clientDisplayNames[clientPreset]
    const guideText = t(`mcp.clientGuide.${clientPreset}`)
    if (isEn) {
      return [
        `Please help me connect the local LearningLibrary MCP Server to ${targetName}:`,
        ``,
        `1. Config target: ${guideText}`,
        `2. Merge the \`learning_library\` entry below into \`mcpServers\` (keep any existing MCP servers intact):`,
        '```json',
        configSnippet,
        '```',
        `3. After saving the config (and reloading MCP if needed), please verify the connection by reading the resource \`nebula://library/index\` (or calling \`search_papers_by_problem_structure\`) and tell me how many papers are in my library.`,
      ].join('\n')
    }
    return [
      `請幫我把本機的 LearningLibrary（個人書庫與知識星圖）MCP Server 自動設定到 ${targetName}：`,
      ``,
      `1. 設定檔位置參考：${guideText}`,
      `2. 請將以下 \`learning_library\` 項目合併寫入該設定檔的 \`mcpServers\` 欄位中（務必保留其他既有的 MCP 設定，不要覆蓋）：`,
      '```json',
      configSnippet,
      '```',
      `3. 設定完成（並重新載入 MCP）後，請立刻讀取資源 \`nebula://library/index\`（或呼叫 \`search_papers_by_problem_structure\`）幫我驗證連線是否成功，並告訴我個人書庫內目前有幾篇文獻。`,
    ].join('\n')
  }, [clientPreset, configSnippet, isEn, t])

  const handleRunSelfTest = async () => {
    setSelfTesting(true)
    setError('')
    try {
      const res = await apiFetch<McpSelfTestResult>('/api/v1/mcp/self-test', {
        method: 'POST',
      })
      setSelfTestResult(res)
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Self-test failed')
    } finally {
      setSelfTesting(false)
    }
  }

  const handleCopyAgentPrompt = async () => {
    if (!effectivePlainToken) {
      setNeedTokenWarn(true)
      return
    }
    setNeedTokenWarn(false)
    await copyText('agent_prompt', agentAutoSetupPrompt)
  }

  const cp1Ok = Boolean(overview?.health.is_wal)
  const cp2Ok = (overview?.health.active_token_count ?? 0) > 0 || Boolean(effectivePlainToken)
  const cp3Ok = Boolean(effectivePlainToken)
  const cp4Ok = (overview?.health.total_calls ?? 0) > 0
  const latestLog = logs[0]

  if (loading && !overview) {
    return (
      <div className="salon-surface rounded-2xl py-12 flex items-center justify-center gap-2 text-sm text-[#5e3646]">
        <Loader2 className="h-4 w-4 animate-spin text-[#d6336c]" />
        <span>Loading MCP Control Center...</span>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header + Guide Toggle */}
      <div className="salon-surface rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
            {t('mcp.title')}
          </h2>
          <p className="mt-0.5 text-xs text-[#5e3646]">{t('mcp.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={toggleGuide}
          className="self-start sm:self-auto shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3 py-1.5 text-xs font-medium text-[#7c5615] hover:bg-amber-50 transition"
        >
          <HelpCircle className="h-3.5 w-3.5 text-[#c59b48]" />
          <span>{guideOpen ? t('mcp.guideHideBtn') : t('mcp.guideBtn')}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* First-Launch Onboarding Guide + 4-Checkpoint Setup Verification */}
      {guideOpen && (
        <div className="rounded-2xl border border-[#c59b48]/50 bg-gradient-to-br from-[#fffdf8] to-[#fdf3f7] p-5 space-y-5 shadow-sm">
          <div className="space-y-1.5">
            <h3 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
              <Sparkles className="h-4 w-4 text-[#d6336c]" />
              {t('mcp.guideTitle')}
            </h3>
            <p className="text-xs text-[#5e3646] leading-relaxed">{t('mcp.guideSummary')}</p>
          </div>

          {/* 3-Card Purpose Summary */}
          <div className="grid gap-2.5 sm:grid-cols-3 text-xs">
            <div className="rounded-xl border border-[#c59b48]/30 bg-white/90 p-3 space-y-1">
              <div className="font-bold text-[#3d1e2b]">{t('mcp.purposeCard1Title')}</div>
              <div className="text-[11px] text-[#6e4556] leading-relaxed">{t('mcp.purposeCard1Desc')}</div>
            </div>
            <div className="rounded-xl border border-[#c59b48]/30 bg-white/90 p-3 space-y-1">
              <div className="font-bold text-[#3d1e2b]">{t('mcp.purposeCard2Title')}</div>
              <div className="text-[11px] text-[#6e4556] leading-relaxed">{t('mcp.purposeCard2Desc')}</div>
            </div>
            <div className="rounded-xl border border-[#c59b48]/30 bg-white/90 p-3 space-y-1">
              <div className="font-bold text-[#3d1e2b]">{t('mcp.purposeCard3Title')}</div>
              <div className="text-[11px] text-[#6e4556] leading-relaxed">{t('mcp.purposeCard3Desc')}</div>
            </div>
          </div>

          {/* Checkpoint-based Setup Flow */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-[#3d1e2b]">{t('mcp.checkpointsTitle')}</h4>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleRunSelfTest()}
                  disabled={selfTesting}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#4e2d3b] hover:bg-rose-50 disabled:opacity-50"
                >
                  {selfTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3 text-[#c59b48]" />}
                  <span>{selfTesting ? t('mcp.selfTestingBtn') : t('mcp.selfTestBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void loadAll()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#3d1e2b] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#53293b]"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{t('mcp.recheckConnBtn')}</span>
                </button>
              </div>
            </div>

            {selfTestResult && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50/90 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>
                  {t('mcp.selfTestResultOk', {
                    wal: selfTestResult.wal_ok ? 'OK' : selfTestResult.journal_mode,
                    papers: selfTestResult.paper_count,
                    insights: selfTestResult.insight_count,
                    connected: selfTestResult.external_connected
                      ? t('mcp.selfTestConnectedYes', { calls: selfTestResult.total_calls })
                      : t('mcp.selfTestConnectedNo'),
                  })}
                </span>
              </div>
            )}

            <div className="grid gap-2.5 md:grid-cols-2 text-xs">
              {/* Checkpoint 1 */}
              <div className={`rounded-xl border p-3.5 space-y-1 ${cp1Ok ? 'border-emerald-300 bg-emerald-50/60' : 'border-amber-300 bg-amber-50/60'}`}>
                <div className="flex items-center gap-2 font-bold text-[#3d1e2b]">
                  {cp1Ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" /> : <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />}
                  <span>{t('mcp.cp1Title')}</span>
                </div>
                <p className="text-[11px] text-[#5e3646] pl-6">
                  {cp1Ok ? t('mcp.cp1Pass') : t('mcp.cp1Fail')}
                </p>
              </div>

              {/* Checkpoint 2 */}
              <div className={`rounded-xl border p-3.5 space-y-1 ${cp2Ok ? 'border-emerald-300 bg-emerald-50/60' : 'border-[#c59b48]/40 bg-white/85'}`}>
                <div className="flex items-center gap-2 font-bold text-[#3d1e2b]">
                  {cp2Ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" /> : <Circle className="h-4 w-4 text-[#c59b48] shrink-0" />}
                  <span>{t('mcp.cp2Title')}</span>
                </div>
                <p className="text-[11px] text-[#5e3646] pl-6">
                  {cp2Ok
                    ? t('mcp.cp2Pass', { count: overview?.health.active_token_count ?? 1 })
                    : t('mcp.cp2Fail')}
                </p>
                {cp2Ok && !effectivePlainToken && (
                  <p className="text-[10px] text-[#7d5a68] pl-6">{t('mcp.cp2NeedPlaintextHint')}</p>
                )}
              </div>

              {/* Checkpoint 3 */}
              <div className={`rounded-xl border p-3.5 space-y-2 ${cp3Ok ? 'border-emerald-300 bg-emerald-50/60' : 'border-[#c59b48]/40 bg-white/85'}`}>
                <div className="flex items-center gap-2 font-bold text-[#3d1e2b]">
                  {cp3Ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" /> : <Circle className="h-4 w-4 text-[#c59b48] shrink-0" />}
                  <span>{t('mcp.cp3Title')}</span>
                </div>
                <p className="text-[11px] text-[#5e3646] pl-6">{t('mcp.cp3Desc')}</p>
                <div className="pl-6 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyAgentPrompt()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:brightness-105"
                  >
                    {copiedKey === 'agent_prompt' ? <Check className="h-3.5 w-3.5" /> : <Wand2 className="h-3.5 w-3.5" />}
                    <span>{copiedKey === 'agent_prompt' ? t('mcp.copiedAgentPromptBtn') : t('mcp.copyAgentPromptBtn')}</span>
                  </button>
                  <span className="text-[10px] text-[#7d5a68]">
                    ({clientDisplayNames[clientPreset]} · {transportTab.toUpperCase()})
                  </span>
                </div>
                {needTokenWarn && (
                  <p className="text-[11px] font-medium text-rose-700 pl-6">{t('mcp.cp3NeedTokenFirst')}</p>
                )}
              </div>

              {/* Checkpoint 4 */}
              <div className={`rounded-xl border p-3.5 space-y-1 ${cp4Ok ? 'border-emerald-300 bg-emerald-50/60' : 'border-[#c59b48]/40 bg-white/85'}`}>
                <div className="flex items-center gap-2 font-bold text-[#3d1e2b]">
                  {cp4Ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" /> : <Clock className="h-4 w-4 text-[#c59b48] shrink-0" />}
                  <span>{t('mcp.cp4Title')}</span>
                </div>
                <p className="text-[11px] text-[#5e3646] pl-6">
                  {cp4Ok
                    ? t('mcp.cp4Pass', {
                        count: overview?.health.total_calls ?? 0,
                        method: latestLog?.method_or_tool || 'MCP',
                      })
                    : t('mcp.cp4Wait')}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Health & Concurrency Card */}
      {overview && (
        <section className="salon-surface rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
              <Database className="h-4 w-4 text-[#c59b48]" />
              {t('mcp.healthTitle')}
            </h3>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold border ${
                overview.health.is_wal
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-amber-300 bg-amber-50 text-amber-800'
              }`}
            >
              {overview.health.is_wal ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              )}
              {overview.health.is_wal ? t('mcp.walReady') : t('mcp.walWarn')}
              {overview.health.dialect === 'sqlite' && (
                <span className="opacity-75">
                  · {t('mcp.walTimeout', { ms: overview.health.busy_timeout_ms })}
                </span>
              )}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-[#c59b48]/25 bg-white/80 p-3">
              <div className="text-[#7d5a68]">{t('mcp.activeTokensLabel')}</div>
              <div className="mt-1 text-lg font-bold text-[#3d1e2b] tabular-nums">
                {overview.health.active_token_count}
              </div>
            </div>
            <div className="rounded-xl border border-[#c59b48]/25 bg-white/80 p-3">
              <div className="text-[#7d5a68]">{t('mcp.totalCallsLabel')}</div>
              <div className="mt-1 text-lg font-bold text-[#d6336c] tabular-nums">
                {overview.health.total_calls}
              </div>
            </div>
            <div className="rounded-xl border border-[#c59b48]/25 bg-white/80 p-3">
              <div className="text-[#7d5a68]">{t('mcp.lastStdioLabel')}</div>
              <div className="mt-1 text-[11px] font-medium text-[#3d1e2b]">
                {formatTs(overview.health.last_stdio_call_at, t('mcp.neverCalled'))}
              </div>
            </div>
            <div className="rounded-xl border border-[#c59b48]/25 bg-white/80 p-3">
              <div className="text-[#7d5a68]">{t('mcp.lastHttpLabel')}</div>
              <div className="mt-1 text-[11px] font-medium text-[#3d1e2b]">
                {formatTs(overview.health.last_http_call_at, t('mcp.neverCalled'))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* User-Adjustable MCP Retrieval & Brain Preferences */}
      <section className="salon-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
              <ShieldCheck className="h-4 w-4 text-[#d6336c]" />
              {t('mcp.prefsTitle')}
            </h3>
            <p className="mt-0.5 text-xs text-[#6e4556]">{t('mcp.prefsDesc')}</p>
          </div>
          <div className="flex items-center gap-2">
            {prefsMsg && (
              <span className="text-xs font-medium text-emerald-700">{prefsMsg}</span>
            )}
            <button
              type="button"
              onClick={handleSavePrefs}
              disabled={savingPrefs}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:opacity-50"
            >
              {savingPrefs && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t('mcp.savePrefsBtn')}
            </button>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex items-start gap-3 rounded-xl border border-[#c59b48]/30 bg-white/85 p-3.5 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.allow_catalog_search}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  allow_catalog_search: e.target.checked,
                  include_catalog_default: e.target.checked ? p.include_catalog_default : false,
                }))
              }
              className="mt-0.5 h-4 w-4 accent-[#d6336c]"
            />
            <div>
              <div className="text-xs font-semibold text-[#3d1e2b]">
                {t('mcp.allowCatalogLabel')}
              </div>
              <div className="text-[11px] text-[#7d5a68] mt-0.5">
                {t('mcp.allowCatalogDesc')}
              </div>
            </div>
          </label>

          <label
            className={`flex items-start gap-3 rounded-xl border border-[#c59b48]/30 bg-white/85 p-3.5 ${
              prefs.allow_catalog_search ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              disabled={!prefs.allow_catalog_search}
              checked={prefs.include_catalog_default}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, include_catalog_default: e.target.checked }))
              }
              className="mt-0.5 h-4 w-4 accent-[#d6336c]"
            />
            <div>
              <div className="text-xs font-semibold text-[#3d1e2b]">
                {t('mcp.includeCatalogDefaultLabel')}
              </div>
              <div className="text-[11px] text-[#7d5a68] mt-0.5">
                {t('mcp.includeCatalogDefaultDesc')}
              </div>
            </div>
          </label>
        </div>

        {/* Default Consult Mode */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#3d1e2b]">
              {t('mcp.consultModeLabel')}
            </span>
            {overview?.academic_brain_model && (
              <button
                type="button"
                onClick={onSwitchToApiSettings}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9d174d] hover:underline"
              >
                <Cpu className="h-3 w-3" />
                {t('mcp.brainModelLink', {
                  provider: overview.academic_brain_model.provider || 'gemini',
                  model: overview.academic_brain_model.model || 'default',
                })}
              </button>
            )}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <button
              type="button"
              onClick={() => setPrefs((p) => ({ ...p, default_consult_mode: 'retrieval_only' }))}
              className={`text-left rounded-xl border p-3.5 transition ${
                prefs.default_consult_mode === 'retrieval_only'
                  ? 'border-[#d6336c] bg-[#fceef3]/75 ring-1 ring-[#d6336c]/35'
                  : 'border-[#c59b48]/30 bg-white/80 hover:bg-rose-50/40'
              }`}
            >
              <div className="text-xs font-bold text-[#3d1e2b]">{t('mcp.modeRetrievalTitle')}</div>
              <div className="mt-1 text-[11px] text-[#6e4556]">{t('mcp.modeRetrievalDesc')}</div>
            </button>

            <button
              type="button"
              onClick={() => setPrefs((p) => ({ ...p, default_consult_mode: 'deep_consult' }))}
              className={`text-left rounded-xl border p-3.5 transition ${
                prefs.default_consult_mode === 'deep_consult'
                  ? 'border-[#d6336c] bg-[#fceef3]/75 ring-1 ring-[#d6336c]/35'
                  : 'border-[#c59b48]/30 bg-white/80 hover:bg-rose-50/40'
              }`}
            >
              <div className="text-xs font-bold text-[#3d1e2b]">{t('mcp.modeDeepTitle')}</div>
              <div className="mt-1 text-[11px] text-[#6e4556]">{t('mcp.modeDeepDesc')}</div>
            </button>
          </div>
        </div>

        {/* Rate & Context Budget */}
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block rounded-xl border border-[#c59b48]/25 bg-white/80 p-3">
            <span className="text-[11px] font-medium text-[#6e4556]">
              {t('mcp.rateDeepLabel')}
            </span>
            <input
              type="number"
              min={1}
              max={60}
              value={prefs.max_deep_consult_per_minute}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  max_deep_consult_per_minute: Number(e.target.value) || 6,
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1.5 text-xs text-[#3d1e2b]"
            />
          </label>
          <label className="block rounded-xl border border-[#c59b48]/25 bg-white/80 p-3">
            <span className="text-[11px] font-medium text-[#6e4556]">
              {t('mcp.rateTotalLabel')}
            </span>
            <input
              type="number"
              min={5}
              max={600}
              value={prefs.max_calls_per_minute}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  max_calls_per_minute: Number(e.target.value) || 60,
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1.5 text-xs text-[#3d1e2b]"
            />
          </label>
          <label className="block rounded-xl border border-[#c59b48]/25 bg-white/80 p-3">
            <span className="text-[11px] font-medium text-[#6e4556]">
              {t('mcp.maxContextLabel')}
            </span>
            <input
              type="number"
              min={4000}
              max={80000}
              step={1000}
              value={prefs.max_context_chars}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  max_context_chars: Number(e.target.value) || 24000,
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1.5 text-xs text-[#3d1e2b]"
            />
          </label>
        </div>
      </section>

      {/* Scoped Local Tokens */}
      <section className="salon-surface rounded-2xl p-5 space-y-4">
        <h3 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
          <KeyRound className="h-4 w-4 text-[#c59b48]" />
          {t('mcp.tokensTitle')}
        </h3>

        <form onSubmit={handleCreateToken} className="rounded-xl border border-[#c59b48]/30 bg-white/85 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder={t('mcp.tokenNamePlaceholder')}
              className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#7d5a68] whitespace-nowrap">{t('mcp.expiresLabel')}</span>
              <select
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-2 text-xs text-[#3d1e2b]"
              >
                <option value="">{t('mcp.expiresNever')}</option>
                <option value="30">{t('mcp.expires30')}</option>
                <option value="90">{t('mcp.expires90')}</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={creatingToken || !tokenName.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:opacity-50"
            >
              {creatingToken ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              {t('mcp.createTokenBtn')}
            </button>
          </div>

          <div className="flex flex-wrap gap-3 text-xs text-[#4e2d3b]">
            {[
              { id: 'read:library', label: t('mcp.scopeRead') },
              { id: 'consult:brain', label: t('mcp.scopeConsult') },
              { id: 'write:insights', label: t('mcp.scopeWrite') },
            ].map((sc) => (
              <label key={sc.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedScopes.includes(sc.id)}
                  onChange={() => toggleScope(sc.id)}
                  className="accent-[#d6336c]"
                />
                <span>{sc.label}</span>
              </label>
            ))}
          </div>
        </form>

        {createdPlaintext && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50/90 p-3.5 space-y-2">
            <div className="text-xs font-semibold text-emerald-900">
              {t('mcp.newTokenAlertTitle')}
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded-lg bg-white px-3 py-2 font-mono text-xs text-emerald-950 border border-emerald-200">
                {createdPlaintext}
              </code>
              <button
                type="button"
                onClick={() => void copyText('new_token', createdPlaintext)}
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-400 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                {copiedKey === 'new_token' ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                {copiedKey === 'new_token' ? t('mcp.copiedBtn') : t('mcp.copyBtn')}
              </button>
            </div>
          </div>
        )}

        {tokens.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#c59b48]/40 bg-white/60 p-4 text-center text-xs text-[#7d5a68]">
            {t('mcp.noTokensHint')}
          </div>
        ) : (
          <div className="space-y-2">
            {tokens.map((tk) => {
              const isRevoked = Boolean(tk.revoked_at)
              const isExpired = Boolean(tk.expires_at && new Date(tk.expires_at).getTime() <= Date.now())
              return (
                <div
                  key={tk.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[#c59b48]/25 bg-white/85 px-4 py-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#3d1e2b]">{tk.name}</span>
                      <code className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[11px] text-[#9d174d]">
                        {tk.token_prefix}
                      </code>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isRevoked
                            ? 'bg-stone-200 text-stone-700'
                            : isExpired
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isRevoked
                          ? t('mcp.tokenRevokedBadge')
                          : isExpired
                          ? t('mcp.tokenExpiredBadge')
                          : t('mcp.tokenActiveBadge')}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#7d5a68]">
                      {tk.scopes.map((sc) => (
                        <span
                          key={sc}
                          className="rounded border border-[#c59b48]/30 bg-[#fffaf0] px-1.5 py-0.5 font-mono text-[10px]"
                        >
                          {sc}
                        </span>
                      ))}
                      <span>· {formatTs(tk.last_used_at, t('mcp.neverCalled'))}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!isRevoked && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeToken(tk.id)}
                        className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                      >
                        {t('mcp.revokeBtn')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteToken(tk.id)}
                      className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1"
                    >
                      <Trash2 className="h-3 w-3" />
                      {t('mcp.deleteBtn')}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* One-Click Local Config Wizard */}
      <section className="salon-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
              <Terminal className="h-4 w-4 text-[#d6336c]" />
              {t('mcp.wizardTitle')}
            </h3>
            {overview && (
              <p className="mt-0.5 text-[11px] text-[#7d5a68]">
                {overview.runtime.is_portable ? t('mcp.wizardEnvPortable') : t('mcp.wizardEnvDev')}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] text-[#6e4556]">{t('mcp.wizardClientPurpose')}</div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  { id: 'antigravity', label: 'Antigravity' },
                  { id: 'cursor', label: 'Cursor' },
                  { id: 'claude_desktop', label: 'Claude Desktop' },
                  { id: 'windsurf', label: 'Windsurf' },
                ] as Array<{ id: ClientPreset; label: string }>
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setClientPreset(c.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                    clientPreset === c.id
                      ? 'bg-[#3d1e2b] text-white'
                      : 'border border-[#c59b48]/35 bg-white text-[#5e3646] hover:bg-rose-50'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#c59b48]/30 bg-[#fffaf0]/80 px-3.5 py-2.5 text-[11px] text-[#5e3646] space-y-1">
          <div>
            <span className="font-semibold text-[#3d1e2b]">{t('mcp.wizardPathLabel')}</span>
            {t(`mcp.clientGuide.${clientPreset}`)}
          </div>
          {clientPreset === 'claude_desktop' && transportTab === 'http' && (
            <div className="font-medium text-amber-800">{t('mcp.wizardClaudeHttpNote')}</div>
          )}
          {clientPreset === 'windsurf' && transportTab === 'http' && (
            <div className="text-[#7d5a68]">{t('mcp.wizardWindsurfHttpNote')}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTransportTab('stdio')}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
              transportTab === 'stdio'
                ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-sm'
                : 'border border-[#c59b48]/35 bg-white text-[#5e3646]'
            }`}
          >
            {t('mcp.transportStdio')}
          </button>
          <button
            type="button"
            onClick={() => setTransportTab('http')}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
              transportTab === 'http'
                ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-sm'
                : 'border border-[#c59b48]/35 bg-white text-[#5e3646]'
            }`}
          >
            {t('mcp.transportHttp')}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <span className="text-xs text-[#6e4556] whitespace-nowrap">
            {t('mcp.tokenForConfigLabel')}
          </span>
          <input
            type="text"
            value={wizardToken}
            onChange={(e) => setWizardToken(e.target.value)}
            placeholder={t('mcp.tokenPlaceholderHint')}
            className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 font-mono text-xs text-[#3d1e2b]"
          />
          <button
            type="button"
            onClick={() => void copyText('wizard_json', configSnippet)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3.5 py-1.5 text-xs font-semibold text-[#8c5f15] hover:bg-amber-100/70"
          >
            {copiedKey === 'wizard_json' ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
            {copiedKey === 'wizard_json' ? t('mcp.copiedBtn') : t('mcp.copyConfigBtn')}
          </button>
        </div>

        <pre className="overflow-x-auto rounded-xl border border-[#c59b48]/30 bg-[#24160e] p-4 font-mono text-xs text-[#fbf6ec] leading-relaxed">
          {configSnippet}
        </pre>
      </section>

      {/* External Workspace Contexts */}
      <section className="salon-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
              <FolderGit2 className="h-4 w-4 text-[#c59b48]" />
              {t('mcp.workspaceTitle')}
            </h3>
            <p className="mt-0.5 text-xs text-[#6e4556]">{t('mcp.workspaceDesc')}</p>
          </div>
          {workspaces.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearWorkspaces()}
              className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
            >
              {t('mcp.clearAllWorkspacesBtn')}
            </button>
          )}
        </div>

        {workspaces.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#c59b48]/40 bg-white/60 p-4 text-center text-xs text-[#7d5a68]">
            {t('mcp.noWorkspacesHint')}
          </div>
        ) : (
          <div className="space-y-2.5">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                className="rounded-xl border border-[#c59b48]/30 bg-white/85 p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#3d1e2b]">{ws.project_name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        ws.is_active
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-stone-200 text-stone-700'
                      }`}
                    >
                      {ws.is_active ? t('mcp.workspaceActive') : t('mcp.workspacePaused')}
                    </span>
                  </div>
                  {ws.active_topics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {ws.active_topics.map((topic) => (
                        <span
                          key={topic}
                          className="rounded-lg bg-[#fceef3] px-2 py-0.5 text-[11px] font-medium text-[#9d174d]"
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  )}
                  {ws.current_challenges_md && (
                    <p className="text-[11px] text-[#5e3646] whitespace-pre-wrap">
                      {ws.current_challenges_md}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleWorkspace(ws)}
                    className="rounded-lg border border-[#c59b48]/35 bg-white px-2.5 py-1 text-[11px] font-medium text-[#4e2d3b] hover:bg-rose-50"
                  >
                    {ws.is_active ? t('mcp.pauseWorkspaceBtn') : t('mcp.activateWorkspaceBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteWorkspace(ws.id)}
                    className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Consultation Feed (Audit Timeline) */}
      <section className="salon-surface rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
            <Activity className="h-4 w-4 text-[#d6336c]" />
            {t('mcp.feedTitle')}
          </h3>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('mcp.refreshBtn')}
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#c59b48]/40 bg-white/60 p-4 text-center text-xs text-[#7d5a68]">
            {t('mcp.noLogsHint')}
          </div>
        ) : (
          <div className="space-y-2.5">
            {logs.map((lg) => (
              <div
                key={lg.id}
                className="rounded-xl border border-[#c59b48]/25 bg-white/85 p-3.5 space-y-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#3d1e2b] px-2 py-0.5 font-mono text-[10px] text-white uppercase">
                      {lg.transport}
                    </span>
                    <span className="font-mono font-semibold text-[#9d174d]">
                      {lg.method_or_tool}
                    </span>
                    {lg.token_name && (
                      <span className="text-[11px] text-[#7d5a68]">· {lg.token_name}</span>
                    )}
                    <span
                      className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        lg.status === 'ok'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {lg.status === 'ok' ? (
                        <CheckCircle2 className="h-2.5 w-2.5" />
                      ) : (
                        <XCircle className="h-2.5 w-2.5" />
                      )}
                      {lg.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-[#7d5a68] tabular-nums">
                    {lg.tokens_used > 0 && <span>{lg.tokens_used} tok</span>}
                    <span>{lg.latency_ms}ms</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatTs(lg.created_at, '')}
                    </span>
                  </div>
                </div>
                {lg.request_summary && (
                  <p className="text-[11px] text-[#4e2d3b] line-clamp-2">{lg.request_summary}</p>
                )}
                {lg.referenced_papers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {lg.referenced_papers.map((rp) => (
                      <span
                        key={rp.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#c59b48]/30 bg-[#fffaf0] px-2 py-0.5 text-[10px] text-[#6b4410]"
                      >
                        <BookMarked className="h-2.5 w-2.5" />
                        {rp.title}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
