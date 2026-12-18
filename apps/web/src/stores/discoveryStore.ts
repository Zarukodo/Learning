import { create } from 'zustand'
import { apiFetch, getStoredToken } from '../api/client'
import { RIGHT_WING_BOOK_CAPACITY } from '../utils/shelfTaxonomy'
import { useI18nStore } from './i18nStore'
import { useSpatialStore } from './spatialStore'

export interface CatalogPaperSummary {
  id: string
  source_type: string
  external_id: string
  doi: string | null
  source_url: string
  pdf_url: string | null
  title: string
  authors: string[]
  abstract: string
  published_year: number | null
  venue: string
  primary_discipline: string
  pool_track: string
  citation_count: number
  source_category?: string
  credibility_tier?: number
  credibility_score?: number
  source_domain?: string
  core_tension: string
  mechanism_pattern: string
  constraints_and_tradeoffs: string
  abstract_analogy: string
  keywords_de_domainized: string[]
}

export interface CatalogPreview {
  recommendation_id?: string
  catalog_paper_id?: string
  one_line_hook: string
  pain_point_story: string
  core_trick: string
  familiar_analogy: string
  worth_deep_reading_for: string
  model_used: string
}

export interface DailyRecommendation {
  id: string
  rec_date: string
  track_type: 'core_deep_dive' | 'cross_domain_isomorphic'
  matched_user_paper_id: string | null
  isomorphic_score: number
  domain_sim: number
  structure_sim: number
  plain_reason_json: {
    bridge_label?: string
    common_tension?: string
    new_perspective?: string
    core_breakthrough?: string
    matched_paper_title?: string
    source_discipline?: string
    target_discipline?: string
  }
  preview_json: CatalogPreview | null
  feedback_status: 'pending' | 'accepted' | 'dismissed' | 'saved'
  feedback_reason: string | null
  saved_paper_id: string | null
  catalog_paper: CatalogPaperSummary
  created_at: string
}

export interface DailyDiscoveryResponse {
  rec_date: string
  cross_domain_ratio: number
  daily_rec_count: number
  recommendations: DailyRecommendation[]
  catalog_size: number
}

export interface DiscoveryJobStatus {
  status: 'idle' | 'running' | 'completed' | 'failed'
  stage: string
  message: string
  completed_items: number
  total_items: number
  percent: number
  collect_fresh: boolean
  started_at: string | null
  updated_at: string | null
  error: string | null
  result_count: number
}

interface DiscoveryStoreState {
  data: DailyDiscoveryResponse | null
  loadingDaily: boolean
  jobStatus: DiscoveryJobStatus | null
  ratio: number
  dailyCount: number
  prefsDirty: boolean
  error: string
  statusMsg: string

  setRatio: (r: number) => void
  setDailyCount: (n: number) => void
  setData: (updater: (prev: DailyDiscoveryResponse | null) => DailyDiscoveryResponse | null) => void
  setError: (msg: string) => void
  setStatusMsg: (msg: string) => void
  fetchDaily: () => Promise<void>
  syncStatus: () => Promise<void>
  startRefresh: (collectFresh: boolean) => Promise<void>
  reset: () => void
}

let pollTimer: number | null = null

function stopPoller() {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer)
    pollTimer = null
  }
}

export const useDiscoveryStore = create<DiscoveryStoreState>((set, get) => {
  const ensurePoller = () => {
    if (pollTimer !== null) return
    pollTimer = window.setInterval(() => {
      void get().syncStatus()
    }, 1200)
  }

  return {
    data: null,
    loadingDaily: false,
    jobStatus: null,
    ratio: 0.3,
    dailyCount: 5,
    prefsDirty: false,
    error: '',
    statusMsg: '',

    setRatio: (r) => set({ ratio: r, prefsDirty: true }),
    setDailyCount: (n) => set({ dailyCount: n, prefsDirty: true }),
    setData: (updater) => set((state) => ({ data: updater(state.data) })),
    setError: (msg) => set({ error: msg }),
    setStatusMsg: (msg) => set({ statusMsg: msg }),

    fetchDaily: async () => {
      if (!getStoredToken()) return
      set({ loadingDaily: true })
      try {
        const res = await apiFetch<DailyDiscoveryResponse>('/api/v1/discovery/daily', {
          cache: 'no-store',
        })
        const state = get()
        set({
          data: res,
          ratio: state.prefsDirty ? state.ratio : res.cross_domain_ratio,
          dailyCount: state.prefsDirty ? state.dailyCount : res.daily_rec_count,
          loadingDaily: false,
        })
        const spatial = useSpatialStore.getState()
        const expectedPoolCount = Math.min(res.catalog_size, RIGHT_WING_BOOK_CAPACITY)
        if (!spatial.shelvesLoaded || spatial.catalogPool.length !== expectedPoolCount) {
          void spatial.refreshShelves()
        }
      } catch (err) {
        set({
          loadingDaily: false,
          error: err instanceof Error ? err.message : useI18nStore.getState().t('discovery.loadError'),
        })
      }
    },

    syncStatus: async () => {
      if (!getStoredToken()) {
        stopPoller()
        return
      }
      try {
        const prevStatus = get().jobStatus?.status
        const prevStage = get().jobStatus?.stage
        const st = await apiFetch<DiscoveryJobStatus>('/api/v1/discovery/status', {
          cache: 'no-store',
        })
        set({ jobStatus: st })

        if (prevStage === 'collecting_pools' && st.stage !== 'collecting_pools') {
          void useSpatialStore.getState().refreshShelves()
        }

        if (st.status === 'running') {
          ensurePoller()
        } else {
          stopPoller()
          if (prevStatus === 'running' && st.status === 'completed') {
            await get().fetchDaily()
            void useSpatialStore.getState().refreshShelves()
            set({
              statusMsg: st.message || useI18nStore.getState().t('discovery.completedMsg', { count: st.result_count }),
              error: '',
            })
          } else if (prevStatus === 'running' && st.status === 'failed') {
            set({ error: st.error || useI18nStore.getState().t('discovery.failedMsg') })
          }
        }
      } catch {
        // Keep current state on transient network error
      }
    },

    startRefresh: async (collectFresh: boolean) => {
      const { ratio, dailyCount } = get()
      const safeCount = Math.min(5, Math.max(1, Math.round(Number(dailyCount) || 5)))
      set({
        dailyCount: safeCount,
        prefsDirty: false,
        error: '',
        statusMsg: '',
      })
      try {
        await apiFetch('/api/v1/discovery/preferences', {
          method: 'PATCH',
          body: JSON.stringify({
            cross_domain_ratio: ratio,
            daily_rec_count: safeCount,
          }),
        })
        const st = await apiFetch<DiscoveryJobStatus>(
          `/api/v1/discovery/refresh?collect_fresh=${collectFresh}&async_mode=true`,
          { method: 'POST' },
        )
        set({ jobStatus: st })
        if (st.status === 'running') {
          ensurePoller()
        } else if (st.status === 'completed') {
          await get().fetchDaily()
          void useSpatialStore.getState().refreshShelves()
          set({ statusMsg: st.message })
        }
      } catch (err) {
        set({ error: err instanceof Error ? err.message : useI18nStore.getState().t('discovery.startFailedMsg') })
      }
    },

    reset: () => {
      stopPoller()
      set({
        data: null,
        loadingDaily: false,
        jobStatus: null,
        ratio: 0.3,
        dailyCount: 5,
        prefsDirty: false,
        error: '',
        statusMsg: '',
      })
    },
  }
})
