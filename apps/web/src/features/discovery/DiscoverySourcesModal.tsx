import { FormEvent, KeyboardEvent as ReactKeyboardEvent, useEffect, useState } from 'react'
import {
  CalendarClock,
  CheckCircle2,
  Compass,
  Database,
  Globe2,
  Layers,
  Loader2,
  Plus,
  Rss,
  Search,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { HelpPopover } from '../../components/HelpPopover'
import { useI18nStore } from '../../stores/i18nStore'
import { useSpatialStore } from '../../stores/spatialStore'
import { RIGHT_WING_BOOK_CAPACITY } from '../../utils/shelfTaxonomy'

type SearchProvider = 'none' | 'searxng' | 'brave' | 'tavily' | 'serper'
type CustomDomainMode = 'append' | 'override'

interface BuiltinRssFeed {
  id: string
  name: string
  url: string
  discipline: string
  category_label: string
  domain: string
  enabled: boolean
}

interface CustomRssFeed {
  id: string
  name: string
  url: string
  discipline: string
  enabled: boolean
}

export interface DiscoverySourcesResponse {
  enabled_categories: {
    academic_api: boolean
    preprint_encyclopedia: boolean
    curated_rss: boolean
    web_search: boolean
  }
  enabled_connectors: Record<string, boolean>
  min_credibility_tier: number
  time_range_days: number
  fetch_limit_per_pool: number
  max_catalog_entries: number
  right_bookshelf_capacity?: number
  custom_search_domains: string[]
  custom_domain_mode: CustomDomainMode
  has_semantic_scholar_api_key: boolean
  disabled_builtin_rss_ids: string[]
  builtin_rss_feeds: BuiltinRssFeed[]
  custom_rss_feeds: CustomRssFeed[]
  web_search: {
    provider: SearchProvider
    searxng_base_url: string
    has_api_key: boolean
    trusted_domains_only: boolean
    extra_trusted_domains: string[]
    blocked_domains: string[]
  }
  stats?: {
    total: number
    by_category: Record<string, number>
    by_source_type: Record<string, number>
    by_tier: Record<string, number>
  }
}

interface DiscoverySourcesModalProps {
  open: boolean
  onClose: () => void
  onSaved?: () => void
}

const CONNECTOR_ITEMS: Array<{
  id: string
  label: string
  desc: string
  helpZh: string
  helpEn: string
}> = [
  {
    id: 'openalex',
    label: 'OpenAlex',
    desc: 'Global multi-disciplinary scholarly index',
    helpZh: '收錄全球超過兩億篇全學科論文、摘要、引用數與開放取用連結，是探索池最主要的核心與跨界學術來源（Tier 1）。',
    helpEn: 'Open global scholarly catalog indexing 200M+ works, citations, abstracts, and OA links across all disciplines (Tier 1).',
  },
  {
    id: 'crossref',
    label: 'Crossref',
    desc: 'Publisher DOI metadata & abstracts',
    helpZh: '由全球出版商直接註冊 DOI 的權威詮釋資料中心，涵蓋最新期刊發表的 DOI 與原文摘要（Tier 1）。',
    helpEn: 'Official DOI registration agency for scholarly publishers, delivering fresh journal metadata and abstracts (Tier 1).',
  },
  {
    id: 'europe_pmc',
    label: 'Europe PMC',
    desc: 'Biomedical & life sciences archive',
    helpZh: '歐洲生醫與生命科學文獻庫，深度補足醫學、神經科學、演化生物與開放存取全文 PDF 連結（Tier 1）。',
    helpEn: 'Biomedical & life-science literature archive complementing PubMed with open-access full-text PDF links (Tier 1).',
  },
  {
    id: 'semantic_scholar',
    label: 'Semantic Scholar',
    desc: 'Citation-rich research graph',
    helpZh: 'Allen AI 維護的語意學術圖譜，對 AI、電腦科學、認知科學與跨領域高引論文覆蓋率極高（Tier 1）。',
    helpEn: 'AI-curated research graph by Allen AI with strong coverage of CS, AI, neuroscience, and citation metrics (Tier 1).',
  },
  {
    id: 'doaj',
    label: 'DOAJ',
    desc: 'Directory of Open Access Journals',
    helpZh: '經過品質審查的全球開放存取期刊目錄，收錄多語系與發展中國家優質開放期刊論文（Tier 1）。',
    helpEn: 'Quality-vetted global directory of peer-reviewed open access journals across diverse regions and languages (Tier 1).',
  },
  {
    id: 'arxiv',
    label: 'arXiv',
    desc: 'Latest physics, math, CS & AI preprints',
    helpZh: '物理、數學、資工、定量生物與計量經濟最快發布的預印本伺服器，掌握尚未刊登期刊的前沿點子（Tier 2）。',
    helpEn: 'Leading preprint server for physics, mathematics, CS, AI, and quantitative fields before journal publication (Tier 2).',
  },
  {
    id: 'wikipedia',
    label: 'Wikipedia',
    desc: 'Peer-reviewed cross-domain overviews',
    helpZh: '透過維基百科 API 抓取高品質跨學科概念綜述，幫助對不熟悉的領域先建立整體心智框架（自動排除消歧義頁，Tier 2）。',
    helpEn: 'Fetches concise, cited overview articles via Wikimedia API (automatically skipping disambiguation stubs, Tier 2).',
  },
]

const TIME_PRESETS: Array<{ days: number; key: string }> = [
  { days: 30, key: 'd30' },
  { days: 90, key: 'd90' },
  { days: 180, key: 'd180' },
  { days: 365, key: 'd365' },
  { days: 730, key: 'd730' },
  { days: 1825, key: 'd1825' },
  { days: 3650, key: 'd3650' },
  { days: 0, key: 'all' },
]

const DOMAIN_SUGGESTIONS_ZH = [
  '量子計算',
  '合成生物學',
  '分散式系統',
  '行為經濟學',
  '神經科學',
  '複雜系統',
]

const DOMAIN_SUGGESTIONS_EN = [
  'Quantum Computing',
  'Synthetic Biology',
  'Distributed Systems',
  'Behavioral Economics',
  'Neuroscience',
  'Complex Systems',
]

const FETCH_LIMIT_PRESETS: Array<{ count: number; key: string }> = [
  { count: 3, key: 'p3' },
  { count: 6, key: 'p6' },
  { count: 12, key: 'p12' },
  { count: 20, key: 'p20' },
]

export function DiscoverySourcesModal({ open, onClose, onSaved }: DiscoverySourcesModalProps) {
  const { t, locale } = useI18nStore()
  const isEn = locale.startsWith('en')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testingKey, setTestingKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const [stats, setStats] = useState<DiscoverySourcesResponse['stats'] | null>(null)
  const [timeRangeDays, setTimeRangeDays] = useState<number>(730)
  const [fetchLimitPerPool, setFetchLimitPerPool] = useState<number>(6)
  const [maxCatalogEntries, setMaxCatalogEntries] = useState<number>(18000)
  const [customDomains, setCustomDomains] = useState<string[]>([])
  const [customDomainDraft, setCustomDomainDraft] = useState('')
  const [customDomainMode, setCustomDomainMode] = useState<CustomDomainMode>('append')

  const [categories, setCategories] = useState({
    academic_api: true,
    preprint_encyclopedia: true,
    curated_rss: true,
    web_search: false,
  })
  const [connectors, setConnectors] = useState<Record<string, boolean>>({
    openalex: true,
    crossref: true,
    europe_pmc: true,
    semantic_scholar: true,
    doaj: true,
    arxiv: true,
    wikipedia: true,
  })
  const [minTier, setMinTier] = useState(4)
  const [hasS2Key, setHasS2Key] = useState(false)
  const [s2ApiKey, setS2ApiKey] = useState('')

  const [builtinFeeds, setBuiltinFeeds] = useState<BuiltinRssFeed[]>([])
  const [disabledRssIds, setDisabledRssIds] = useState<string[]>([])
  const [customFeeds, setCustomFeeds] = useState<CustomRssFeed[]>([])
  const [newFeedName, setNewFeedName] = useState('')
  const [newFeedUrl, setNewFeedUrl] = useState('')
  const [newFeedDisc, setNewFeedDisc] = useState('')

  const [searchProvider, setSearchProvider] = useState<SearchProvider>('none')
  const [searxngUrl, setSearxngUrl] = useState('')
  const [hasSearchKey, setHasSearchKey] = useState(false)
  const [searchApiKey, setSearchApiKey] = useState('')
  const [trustedOnly, setTrustedOnly] = useState(true)
  const [extraTrustedText, setExtraTrustedText] = useState('')
  const [blockedText, setBlockedText] = useState('')

  const applyServerState = (res: DiscoverySourcesResponse) => {
    setCategories(res.enabled_categories)
    setConnectors(res.enabled_connectors)
    setMinTier(res.min_credibility_tier || 4)
    setTimeRangeDays(
      typeof res.time_range_days === 'number' ? res.time_range_days : 730,
    )
    setFetchLimitPerPool(
      typeof res.fetch_limit_per_pool === 'number' ? res.fetch_limit_per_pool : 6,
    )
    setMaxCatalogEntries(
      typeof res.max_catalog_entries === 'number' ? res.max_catalog_entries : 18000,
    )
    setCustomDomains(res.custom_search_domains || [])
    setCustomDomainMode(res.custom_domain_mode || 'append')
    setHasS2Key(Boolean(res.has_semantic_scholar_api_key))
    setS2ApiKey('')
    setBuiltinFeeds(res.builtin_rss_feeds || [])
    setDisabledRssIds(res.disabled_builtin_rss_ids || [])
    setCustomFeeds(res.custom_rss_feeds || [])
    setSearchProvider(res.web_search?.provider || 'none')
    setSearxngUrl(res.web_search?.searxng_base_url || '')
    setHasSearchKey(Boolean(res.web_search?.has_api_key))
    setSearchApiKey('')
    setTrustedOnly(res.web_search?.trusted_domains_only ?? true)
    setExtraTrustedText((res.web_search?.extra_trusted_domains || []).join(', '))
    setBlockedText((res.web_search?.blocked_domains || []).join(', '))
    if (res.stats) {
      setStats(res.stats)
      const spatial = useSpatialStore.getState()
      const expectedCount = Math.min(res.stats.total, RIGHT_WING_BOOK_CAPACITY)
      if (!spatial.shelvesLoaded || spatial.catalogPool.length !== expectedCount) {
        void spatial.refreshShelves()
      }
    }
  }

  useEffect(() => {
    if (!open) return
    setFeedback(null)
    setLoading(true)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)

    let active = true
    apiFetch<DiscoverySourcesResponse>('/api/v1/discovery/sources')
      .then((res) => {
        if (active) applyServerState(res)
      })
      .catch((err) => {
        if (active) {
          setFeedback({
            type: 'err',
            text: err instanceof Error ? err.message : t('discovery.sources.loadError'),
          })
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose, t])

  if (!open) return null

  const splitDomains = (raw: string): string[] =>
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)

  const addCustomDomain = (value?: string) => {
    const clean = (value ?? customDomainDraft).trim()
    if (!clean) return
    const low = clean.toLowerCase()
    setCustomDomains((prev) => {
      if (prev.some((d) => d.toLowerCase() === low) || prev.length >= 20) return prev
      return [...prev, clean.slice(0, 100)]
    })
    if (value === undefined) setCustomDomainDraft('')
  }

  const handleDomainKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      addCustomDomain()
    }
  }

  const handleSave = async (e?: FormEvent) => {
    if (e) e.preventDefault()
    setSaving(true)
    setFeedback(null)
    try {
      const payload: Record<string, unknown> = {
        enabled_categories: categories,
        enabled_connectors: connectors,
        min_credibility_tier: minTier,
        time_range_days: Math.max(0, Math.min(36500, Number(timeRangeDays) || 0)),
        fetch_limit_per_pool: Math.max(1, Math.min(25, Number(fetchLimitPerPool) || 6)),
        max_catalog_entries: Math.max(100, Math.min(18000, Number(maxCatalogEntries) || 18000)),
        custom_search_domains: customDomains,
        custom_domain_mode: customDomainMode,
        disabled_builtin_rss_ids: disabledRssIds,
        custom_rss_feeds: customFeeds,
        web_search: {
          provider: searchProvider,
          searxng_base_url: searxngUrl.trim(),
          trusted_domains_only: trustedOnly,
          extra_trusted_domains: splitDomains(extraTrustedText),
          blocked_domains: splitDomains(blockedText),
          ...(searchApiKey.trim() ? { api_key: searchApiKey.trim() } : {}),
        },
      }
      if (s2ApiKey.trim()) payload.semantic_scholar_api_key = s2ApiKey.trim()

      const res = await apiFetch<DiscoverySourcesResponse & { ok: boolean; message: string }>(
        '/api/v1/discovery/sources',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        },
      )
      applyServerState(res)
      setFeedback({ type: 'ok', text: res.message })
      onSaved?.()
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('discovery.sources.saveError'),
      })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async (opts: { connector_id?: string; rss_url?: string }, key: string) => {
    setTestingKey(key)
    setFeedback(null)
    try {
      const res = await apiFetch<{
        ok: boolean
        message: string
        sample_titles?: string[]
      }>('/api/v1/discovery/sources/test', {
        method: 'POST',
        body: JSON.stringify(opts),
      })
      const samples =
        res.sample_titles && res.sample_titles.length > 0
          ? ` (${res.sample_titles.slice(0, 2).join(' / ')})`
          : ''
      setFeedback({ type: res.ok ? 'ok' : 'err', text: `${res.message}${samples}` })
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('discovery.sources.testError'),
      })
    } finally {
      setTestingKey(null)
    }
  }

  const toggleBuiltinFeed = (feedId: string) => {
    setDisabledRssIds((prev) =>
      prev.includes(feedId) ? prev.filter((id) => id !== feedId) : [...prev, feedId],
    )
  }

  const handleAddCustomFeed = () => {
    const cleanUrl = newFeedUrl.trim()
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) return
    const name = newFeedName.trim() || cleanUrl.replace(/^https?:\/\//, '').split('/')[0]
    setCustomFeeds((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        name,
        url: cleanUrl,
        discipline: newFeedDisc.trim() || 'Custom Feed',
        enabled: true,
      },
    ])
    setNewFeedName('')
    setNewFeedUrl('')
    setNewFeedDisc('')
  }

  const domainSuggestions = isEn ? DOMAIN_SUGGESTIONS_EN : DOMAIN_SUGGESTIONS_ZH

  return (
    <div
      data-spatial-hud="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/40 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#c59b48]/50 bg-[#fffcf9] p-6 shadow-2xl space-y-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#d6336c] to-[#ec4899] text-white shadow-sm">
                <Globe2 className="h-4 w-4" />
              </span>
              <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
                {t('discovery.sources.title')}
              </h2>
            </div>
            <p className="text-xs text-[#5e3646] leading-relaxed">
              {t('discovery.sources.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-lg p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#6e4556]">
            <Loader2 className="h-4 w-4 animate-spin text-[#d6336c]" />
            <span>{t('common.loading')}</span>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-6">
            {stats && (
              <div className="rounded-2xl border border-[#c59b48]/30 bg-white/85 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#3d1e2b]">
                    <span>
                      {t('discovery.sources.poolStatsTitle', {
                        total: stats.total,
                        max: maxCatalogEntries.toLocaleString(),
                      })}
                    </span>
                    <HelpPopover
                      title={t('discovery.sources.help.poolStatsTitle')}
                      description={t('discovery.sources.help.poolStatsDesc')}
                    />
                  </div>
                  <span className="text-[11px] font-mono text-[#7d5a68]">
                    {Math.min(100, Math.round((stats.total / Math.max(1, maxCatalogEntries)) * 1000) / 10)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-100">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#c59b48] to-[#d6336c] transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.max(stats.total > 0 ? 1.5 : 0, (stats.total / Math.max(1, maxCatalogEntries)) * 100))}%`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {[1, 2, 3, 4].map((tier) => (
                    <HelpPopover
                      key={tier}
                      title={t(`discovery.sources.help.t${tier}Title`)}
                      description={t(`discovery.sources.help.t${tier}Desc`)}
                    >
                      <span className="cursor-help rounded-full border border-[#c59b48]/35 bg-[#fffaf0] px-2.5 py-0.5 font-medium text-[#7a5412] hover:border-[#d6336c]/50 transition">
                        {t(`discovery.tiers.t${tier}`)}: {stats.by_tier?.[String(tier)] || 0}
                      </span>
                    </HelpPopover>
                  ))}
                </div>
              </div>
            )}

            {/* 1. Search Direction & Time Range */}
            <div className="space-y-4 rounded-2xl border border-[#c59b48]/30 bg-white/85 p-4">
              <h3 className="text-xs font-bold text-[#3d1e2b] uppercase tracking-wide flex items-center gap-1.5">
                <Compass className="h-3.5 w-3.5 text-[#be185d]" />
                {t('discovery.sources.directionAndTimeTitle')}
              </h3>

              {/* Time range selector */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#4e2d3b]">
                    <CalendarClock className="h-3.5 w-3.5 text-sky-600" />
                    <span>{t('discovery.sources.timeRangeLabel')}</span>
                    <HelpPopover
                      title={t('discovery.sources.help.timeRangeTitle')}
                      description={t('discovery.sources.help.timeRangeDesc')}
                      bullets={[
                        t('discovery.sources.help.timeRangeBullet1'),
                        t('discovery.sources.help.timeRangeBullet2'),
                      ]}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-[#5e3646]">
                    <span>{t('discovery.sources.customDaysLabel')}</span>
                    <HelpPopover
                      title={t('discovery.sources.help.customDaysTitle')}
                      description={t('discovery.sources.help.customDaysDesc')}
                    />
                    <input
                      type="number"
                      min={0}
                      max={36500}
                      value={timeRangeDays}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10)
                        setTimeRangeDays(Number.isNaN(val) ? 0 : Math.max(0, Math.min(36500, val)))
                      }}
                      className="w-20 rounded-lg border border-[#c59b48]/35 bg-white px-2 py-1 text-center text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                    />
                    <span>{t('discovery.sources.daysUnit')}</span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {TIME_PRESETS.map((preset) => {
                    const active = timeRangeDays === preset.days
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => setTimeRangeDays(preset.days)}
                        className={`rounded-xl border px-3 py-1 text-xs font-medium transition ${
                          active
                            ? 'border-[#d6336c] bg-[#fff0f6] text-[#9d174d] shadow-sm'
                            : 'border-[#c59b48]/30 bg-white text-[#4e2d3b] hover:bg-[#fffaf4]'
                        }`}
                      >
                        {t(`discovery.sources.timePresets.${preset.key}`)}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Custom Search Domains */}
              <div className="border-t border-[#c59b48]/20 pt-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#4e2d3b]">
                    <span>{t('discovery.sources.customDomainsLabel')}</span>
                    <HelpPopover
                      title={t('discovery.sources.help.customDomainsTitle')}
                      description={t('discovery.sources.help.customDomainsDesc')}
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[#6e4556]">
                      {t('discovery.sources.customDomainModeLabel')}
                    </span>
                    <HelpPopover
                      title={t('discovery.sources.help.customDomainModeTitle')}
                      description={t('discovery.sources.help.customDomainModeDesc')}
                      bullets={[
                        t('discovery.sources.help.customDomainModeBullet1'),
                        t('discovery.sources.help.customDomainModeBullet2'),
                      ]}
                    />
                    <div className="inline-flex rounded-xl border border-[#c59b48]/30 bg-[#fffcf9] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setCustomDomainMode('append')}
                        className={`rounded-lg px-2.5 py-1 font-medium transition ${
                          customDomainMode === 'append'
                            ? 'bg-[#3d1e2b] text-white'
                            : 'text-[#6e4556] hover:text-[#3d1e2b]'
                        }`}
                      >
                        {t('discovery.sources.modeAppend')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomDomainMode('override')}
                        className={`rounded-lg px-2.5 py-1 font-medium transition ${
                          customDomainMode === 'override'
                            ? 'bg-[#d6336c] text-white'
                            : 'text-[#6e4556] hover:text-[#3d1e2b]'
                        }`}
                      >
                        {t('discovery.sources.modeOverride')}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={customDomainDraft}
                    onChange={(e) => setCustomDomainDraft(e.target.value)}
                    onKeyDown={handleDomainKeyDown}
                    placeholder={t('discovery.sources.customDomainPlaceholder')}
                    className="flex-1 min-w-[220px] rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => addCustomDomain()}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3 py-1.5 text-xs font-semibold text-[#7a5412] hover:bg-amber-100/70"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t('discovery.sources.addDomainBtn')}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-[#7d5a68]">
                    {t('discovery.sources.customDomainQuickLabel')}
                  </span>
                  {domainSuggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => addCustomDomain(s)}
                      className="rounded-full border border-[#c59b48]/30 bg-white px-2.5 py-0.5 text-[11px] text-[#5e3646] hover:border-[#d6336c]/50 hover:bg-[#fff0f6]"
                    >
                      + {s}
                    </button>
                  ))}
                </div>

                {customDomains.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {customDomains.map((dom) => (
                      <span
                        key={dom}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#d6336c]/45 bg-[#fceef3] px-3 py-1 text-xs font-medium text-[#9d174d]"
                      >
                        <span>{dom}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setCustomDomains((prev) => prev.filter((item) => item !== dom))
                          }
                          aria-label={`Remove ${dom}`}
                          className="rounded-full p-0.5 hover:bg-rose-200/70"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#7d5a68]">
                    {t('discovery.sources.customDomainsEmpty')}
                  </p>
                )}
              </div>

              {/* Per-Run Fetch Limit & Pool Capacity Limit */}
              <div className="border-t border-[#c59b48]/20 pt-3.5 grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#4e2d3b]">
                      <Layers className="h-3.5 w-3.5 text-[#be185d]" />
                      <span>{t('discovery.sources.fetchLimitLabel')}</span>
                      <HelpPopover
                        title={t('discovery.sources.help.fetchLimitTitle')}
                        description={t('discovery.sources.help.fetchLimitDesc')}
                        bullets={[
                          t('discovery.sources.help.fetchLimitBullet1'),
                          t('discovery.sources.help.fetchLimitBullet2'),
                          t('discovery.sources.help.fetchLimitBullet3'),
                        ]}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-[#5e3646]">
                      <input
                        type="number"
                        min={1}
                        max={25}
                        value={fetchLimitPerPool}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10)
                          setFetchLimitPerPool(Number.isNaN(v) ? 6 : Math.max(1, Math.min(25, v)))
                        }}
                        className="w-16 rounded-lg border border-[#c59b48]/35 bg-white px-2 py-1 text-center text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                      />
                      <span>{t('discovery.sources.fetchLimitUnit')}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {FETCH_LIMIT_PRESETS.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => setFetchLimitPerPool(preset.count)}
                        className={`rounded-xl border px-2.5 py-1 text-[11px] font-medium transition ${
                          fetchLimitPerPool === preset.count
                            ? 'border-[#d6336c] bg-[#fff0f6] text-[#9d174d] shadow-sm'
                            : 'border-[#c59b48]/30 bg-white text-[#4e2d3b] hover:bg-[#fffaf4]'
                        }`}
                      >
                        {t(`discovery.sources.fetchLimitPresets.${preset.key}`)}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#6e4556]">
                    {t('discovery.sources.fetchLimitSummary', { total: fetchLimitPerPool * 2 })}
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#4e2d3b]">
                      <Database className="h-3.5 w-3.5 text-[#c59b48]" />
                      <span>{t('discovery.sources.maxPoolLabel')}</span>
                      <HelpPopover
                        title={t('discovery.sources.help.maxPoolTitle')}
                        description={t('discovery.sources.help.maxPoolDesc')}
                      />
                    </div>
                    <input
                      type="number"
                      min={100}
                      max={18000}
                      step={100}
                      value={maxCatalogEntries}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10)
                        setMaxCatalogEntries(
                          Number.isNaN(v) ? 18000 : Math.max(100, Math.min(18000, v)),
                        )
                      }}
                      className="w-24 rounded-lg border border-[#c59b48]/35 bg-white px-2 py-1 text-center text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMaxCatalogEntries(18000)}
                      className={`rounded-xl border px-3 py-1 text-[11px] font-medium transition ${
                        maxCatalogEntries === 18000
                          ? 'border-[#c59b48] bg-[#fffaf0] text-[#7a5412] shadow-sm'
                          : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-[#fffaf4]'
                      }`}
                    >
                      {t('discovery.sources.maxPoolRightShelfBtn')}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#7d5a68]">
                    {t('discovery.sources.maxPoolRightShelfHint')}
                  </p>
                </div>
              </div>
            </div>

            {/* 2. Categories & Minimum Credibility Tier */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-xs font-bold text-[#3d1e2b] uppercase tracking-wide">
                  {t('discovery.sources.categoriesTitle')}
                </h3>
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#be185d]" />
                  <label className="text-xs font-medium text-[#4e2d3b]">
                    {t('discovery.sources.tierFloorLabel')}:
                  </label>
                  <HelpPopover
                    title={t('discovery.sources.help.tierFloorTitle')}
                    description={t('discovery.sources.help.tierFloorDesc')}
                  />
                  <select
                    value={minTier}
                    onChange={(e) => setMinTier(Number(e.target.value))}
                    className="rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-1 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  >
                    <option value={1}>{t('discovery.sources.tierOpt1')}</option>
                    <option value={2}>{t('discovery.sources.tierOpt2')}</option>
                    <option value={3}>{t('discovery.sources.tierOpt3')}</option>
                    <option value={4}>{t('discovery.sources.tierOpt4')}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    {
                      key: 'academic_api',
                      title: t('discovery.sources.catAcademic'),
                      desc: t('discovery.sources.catAcademicDesc'),
                      helpTitle: t('discovery.sources.help.catAcademicTitle'),
                      helpDesc: t('discovery.sources.help.catAcademicDesc'),
                    },
                    {
                      key: 'preprint_encyclopedia',
                      title: t('discovery.sources.catPreprint'),
                      desc: t('discovery.sources.catPreprintDesc'),
                      helpTitle: t('discovery.sources.help.catPreprintTitle'),
                      helpDesc: t('discovery.sources.help.catPreprintDesc'),
                    },
                    {
                      key: 'curated_rss',
                      title: t('discovery.sources.catRss'),
                      desc: t('discovery.sources.catRssDesc'),
                      helpTitle: t('discovery.sources.help.catRssTitle'),
                      helpDesc: t('discovery.sources.help.catRssDesc'),
                    },
                    {
                      key: 'web_search',
                      title: t('discovery.sources.catWeb'),
                      desc: t('discovery.sources.catWebDesc'),
                      helpTitle: t('discovery.sources.help.catWebTitle'),
                      helpDesc: t('discovery.sources.help.catWebDesc'),
                    },
                  ] as const
                ).map((cat) => (
                  <label
                    key={cat.key}
                    className={`flex items-start gap-2.5 rounded-2xl border p-3 cursor-pointer transition ${
                      categories[cat.key]
                        ? 'border-[#d6336c]/55 bg-[#fff0f6]/70'
                        : 'border-[#c59b48]/25 bg-white hover:bg-[#fffaf4]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={categories[cat.key]}
                      onChange={(e) =>
                        setCategories((prev) => ({ ...prev, [cat.key]: e.target.checked }))
                      }
                      className="mt-0.5 rounded border-[#c59b48] text-[#d6336c] focus:ring-[#d6336c]"
                    />
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#3d1e2b]">
                        <span>{cat.title}</span>
                        <HelpPopover title={cat.helpTitle} description={cat.helpDesc} />
                      </div>
                      <div className="text-[11px] text-[#6e4556] leading-snug">{cat.desc}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* 3. Connectors */}
            <div className="space-y-3">
              <div className="flex items-center gap-1.5">
                <h3 className="text-xs font-bold text-[#3d1e2b] uppercase tracking-wide">
                  {t('discovery.sources.connectorsTitle')}
                </h3>
                <HelpPopover
                  title={t('discovery.sources.help.connectorsTitle')}
                  description={t('discovery.sources.help.connectorsDesc')}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {CONNECTOR_ITEMS.map((conn) => (
                  <div
                    key={conn.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#c59b48]/25 bg-white px-3 py-2"
                  >
                    <label className="flex items-center gap-2 cursor-pointer min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={connectors[conn.id] ?? true}
                        onChange={(e) =>
                          setConnectors((prev) => ({ ...prev, [conn.id]: e.target.checked }))
                        }
                        className="rounded border-[#c59b48] text-[#d6336c] focus:ring-[#d6336c]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 text-xs font-semibold text-[#3d1e2b]">
                          <span className="truncate">{conn.label}</span>
                          <HelpPopover
                            title={conn.label}
                            description={isEn ? conn.helpEn : conn.helpZh}
                          />
                        </div>
                        <div className="text-[10px] text-[#7d5a68] truncate">{conn.desc}</div>
                      </div>
                    </label>
                    <button
                      type="button"
                      disabled={testingKey !== null}
                      onClick={() => void handleTest({ connector_id: conn.id }, `conn:${conn.id}`)}
                      className="shrink-0 rounded-lg border border-[#c59b48]/35 bg-[#fffcf9] px-2 py-1 text-[10px] font-medium text-[#5e3646] hover:bg-rose-50 disabled:opacity-50"
                    >
                      {testingKey === `conn:${conn.id}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        t('discovery.sources.testBtn')
                      )}
                    </button>
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('discovery.sources.s2KeyLabel')}
                  </label>
                  <HelpPopover
                    title={t('discovery.sources.help.s2KeyTitle')}
                    description={t('discovery.sources.help.s2KeyDesc')}
                  />
                </div>
                <input
                  type="password"
                  value={s2ApiKey}
                  onChange={(e) => setS2ApiKey(e.target.value)}
                  placeholder={
                    hasS2Key
                      ? t('discovery.sources.s2KeySavedPlaceholder')
                      : 'Optional x-api-key'
                  }
                  className="w-full sm:max-w-md rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                />
              </div>
            </div>

            {/* 4. Curated & Custom RSS Feeds */}
            <div className="space-y-3 rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4">
              <div className="flex items-center gap-1.5">
                <Rss className="h-4 w-4 text-[#c59b48]" />
                <h3 className="text-xs font-bold text-[#3d1e2b] uppercase tracking-wide">
                  {t('discovery.sources.rssTitle')}
                </h3>
                <HelpPopover
                  title={t('discovery.sources.help.rssTitle')}
                  description={t('discovery.sources.help.rssDesc')}
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {builtinFeeds.map((feed) => {
                  const isEnabled = !disabledRssIds.includes(feed.id)
                  return (
                    <HelpPopover
                      key={feed.id}
                      title={feed.name}
                      description={t('discovery.sources.help.rssFeedTooltip', {
                        domain: feed.domain,
                        discipline: feed.discipline,
                      })}
                    >
                      <button
                        type="button"
                        onClick={() => toggleBuiltinFeed(feed.id)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          isEnabled
                            ? 'border-[#d6336c]/45 bg-[#fceef3] text-[#9d174d]'
                            : 'border-[#c59b48]/25 bg-white text-[#9e7c89] line-through'
                        }`}
                      >
                        {feed.name}
                      </button>
                    </HelpPopover>
                  )
                })}
              </div>

              {customFeeds.length > 0 && (
                <div className="space-y-1.5">
                  {customFeeds.map((cf) => (
                    <div
                      key={cf.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c59b48]/25 bg-[#fffcf9] px-3 py-1.5 text-xs"
                    >
                      <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cf.enabled}
                          onChange={(e) =>
                            setCustomFeeds((prev) =>
                              prev.map((x) =>
                                x.id === cf.id ? { ...x, enabled: e.target.checked } : x,
                              ),
                            )
                          }
                        />
                        <span className="font-semibold text-[#3d1e2b]">{cf.name}</span>
                        <span className="text-[11px] text-[#7d5a68] truncate max-w-xs">
                          {cf.url}
                        </span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={testingKey !== null}
                          onClick={() => void handleTest({ rss_url: cf.url }, `rss:${cf.id}`)}
                          className="rounded-lg border border-[#c59b48]/35 bg-white px-2 py-0.5 text-[10px] text-[#5e3646] hover:bg-rose-50"
                        >
                          {testingKey === `rss:${cf.id}` ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            t('discovery.sources.testBtn')
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCustomFeeds((prev) => prev.filter((x) => x.id !== cf.id))
                          }
                          className="rounded-lg p-1 text-[#7d5a68] hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#5e3646]">
                  <span>{t('discovery.sources.help.customRssTitle')}</span>
                  <HelpPopover
                    title={t('discovery.sources.help.customRssTitle')}
                    description={t('discovery.sources.help.customRssDesc')}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={newFeedName}
                    onChange={(e) => setNewFeedName(e.target.value)}
                    placeholder={t('discovery.sources.customRssNamePlaceholder')}
                    className="sm:col-span-3 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                  <input
                    type="url"
                    value={newFeedUrl}
                    onChange={(e) => setNewFeedUrl(e.target.value)}
                    placeholder={t('discovery.sources.customRssUrlPlaceholder')}
                    className="sm:col-span-5 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newFeedDisc}
                    onChange={(e) => setNewFeedDisc(e.target.value)}
                    placeholder={t('discovery.sources.customRssDiscPlaceholder')}
                    className="sm:col-span-2 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomFeed}
                    className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3 py-1.5 text-xs font-semibold text-[#7a5412] hover:bg-amber-100/70"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t('discovery.sources.addRssBtn')}
                  </button>
                </div>
              </div>
            </div>

            {/* 5. Credible Web Search */}
            <div className="space-y-3 rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Search className="h-4 w-4 text-sky-600" />
                  <h3 className="text-xs font-bold text-[#3d1e2b] uppercase tracking-wide">
                    {t('discovery.sources.webSearchTitle')}
                  </h3>
                  <HelpPopover
                    title={t('discovery.sources.help.searchProviderTitle')}
                    description={t('discovery.sources.help.searchProviderDesc')}
                  />
                </div>
                {searchProvider !== 'none' && (
                  <button
                    type="button"
                    disabled={testingKey !== null}
                    onClick={() => void handleTest({ connector_id: 'web_search' }, 'conn:web_search')}
                    className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100"
                  >
                    {testingKey === 'conn:web_search' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin inline" />
                    ) : (
                      t('discovery.sources.testWebSearchBtn')
                    )}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <label className="block text-[11px] font-medium text-[#5e3646]">
                      {t('discovery.sources.searchProviderLabel')}
                    </label>
                    <HelpPopover
                      title={t('discovery.sources.help.searchProviderTitle')}
                      description={t('discovery.sources.help.searchProviderDesc')}
                    />
                  </div>
                  <select
                    value={searchProvider}
                    onChange={(e) => setSearchProvider(e.target.value as SearchProvider)}
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  >
                    <option value="none">{t('discovery.sources.providerNone')}</option>
                    <option value="searxng">{t('discovery.sources.providerSearxng')}</option>
                    <option value="brave">{t('discovery.sources.providerBrave')}</option>
                    <option value="tavily">{t('discovery.sources.providerTavily')}</option>
                    <option value="serper">{t('discovery.sources.providerSerper')}</option>
                  </select>
                </div>

                {searchProvider === 'searxng' && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <label className="block text-[11px] font-medium text-[#5e3646]">
                        {t('discovery.sources.searxngUrlLabel')}
                      </label>
                      <HelpPopover
                        title={t('discovery.sources.help.searxngUrlTitle')}
                        description={t('discovery.sources.help.searxngUrlDesc')}
                      />
                    </div>
                    <input
                      type="url"
                      value={searxngUrl}
                      onChange={(e) => setSearxngUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8080"
                      className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                    />
                  </div>
                )}

                {(searchProvider === 'brave' ||
                  searchProvider === 'tavily' ||
                  searchProvider === 'serper') && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <label className="block text-[11px] font-medium text-[#5e3646]">
                        {t('discovery.sources.searchKeyLabel')}
                      </label>
                      <HelpPopover
                        title={t('discovery.sources.help.searchKeyTitle')}
                        description={t('discovery.sources.help.searchKeyDesc')}
                      />
                    </div>
                    <input
                      type="password"
                      value={searchApiKey}
                      onChange={(e) => setSearchApiKey(e.target.value)}
                      placeholder={
                        hasSearchKey
                          ? t('discovery.sources.searchKeySavedPlaceholder')
                          : 'API Key'
                      }
                      className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[#4e2d3b] cursor-pointer">
                <input
                  type="checkbox"
                  checked={trustedOnly}
                  onChange={(e) => setTrustedOnly(e.target.checked)}
                  className="rounded border-[#c59b48] text-[#d6336c] focus:ring-[#d6336c]"
                />
                <span>{t('discovery.sources.trustedOnlyLabel')}</span>
                <HelpPopover
                  title={t('discovery.sources.help.trustedOnlyTitle')}
                  description={t('discovery.sources.help.trustedOnlyDesc')}
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <label className="block text-[11px] font-medium text-[#5e3646]">
                      {t('discovery.sources.extraTrustedLabel')}
                    </label>
                    <HelpPopover
                      title={t('discovery.sources.help.extraTrustedTitle')}
                      description={t('discovery.sources.help.extraTrustedDesc')}
                    />
                  </div>
                  <input
                    type="text"
                    value={extraTrustedText}
                    onChange={(e) => setExtraTrustedText(e.target.value)}
                    placeholder="stanford.edu, distill.pub"
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <label className="block text-[11px] font-medium text-[#5e3646]">
                      {t('discovery.sources.blockedDomainsLabel')}
                    </label>
                    <HelpPopover
                      title={t('discovery.sources.help.blockedDomainsTitle')}
                      description={t('discovery.sources.help.blockedDomainsDesc')}
                    />
                  </div>
                  <input
                    type="text"
                    value={blockedText}
                    onChange={(e) => setBlockedText(e.target.value)}
                    placeholder="example-spam.com"
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {feedback && (
              <div
                className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-xs ${
                  feedback.type === 'ok'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border-rose-300 bg-rose-50 text-rose-800'
                }`}
              >
                {feedback.type === 'ok' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                ) : (
                  <XCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
              >
                {t('common.close')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('discovery.sources.saveBtn')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
