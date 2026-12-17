import { create } from 'zustand'
import { apiFetch, getStoredToken } from '../api/client'
import type { PaperListItem } from '../features/library/LibraryPage'
import type { CatalogPaperSummary } from './discoveryStore'
import {
  DEFAULT_SHELF_TAXONOMY,
  fromApiTaxonomy,
  RIGHT_WING_BOOK_CAPACITY,
  ShelfTaxonomyApiPayload,
  ShelfTaxonomyConfig,
  toApiTaxonomy,
} from '../utils/shelfTaxonomy'

const TAXONOMY_STORAGE_KEY = 'learning_library_shelf_taxonomy'
export const DIRECT_HALL_STORAGE_KEY = 'learning_library_direct_hall'

export function getDirectHallPreference(): boolean {
  try {
    return localStorage.getItem(DIRECT_HALL_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function setDirectHallPreference(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(DIRECT_HALL_STORAGE_KEY, '1')
    } else {
      localStorage.removeItem(DIRECT_HALL_STORAGE_KEY)
    }
  } catch {
    // Ignore storage errors
  }
}

const initialDirectHall = Boolean(getStoredToken()) && getDirectHallPreference()

function readLocalTaxonomy(): ShelfTaxonomyConfig {
  try {
    const raw = localStorage.getItem(TAXONOMY_STORAGE_KEY)
    if (!raw) return DEFAULT_SHELF_TAXONOMY
    const parsed = JSON.parse(raw) as ShelfTaxonomyConfig
    if (Array.isArray(parsed?.categories) && parsed.categories.length > 0) {
      return parsed
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_SHELF_TAXONOMY
}

export interface CatalogPoolItem {
  catalog_paper: CatalogPaperSummary
  saved_paper_id: string | null
}

export type SpatialMouseMode = 'look' | 'interact'
export type SpatialQualityMode = 'high' | 'low'
export type ExitDoorStep = null | 'leave' | 'logout'

export type Hovered3DTarget =
  | {
      kind: 'station'
      route: string
      titleKey: string
      subtitleKey: string
      x: number
      y: number
    }
  | {
      kind: 'user_book'
      paper: PaperListItem
      section: 'active' | 'completed'
      categoryName?: string
      x: number
      y: number
    }
  | {
      kind: 'catalog_book'
      item: CatalogPoolItem
      x: number
      y: number
    }

interface SpatialState {
  exploreMode: boolean
  mouseMode: SpatialMouseMode
  qualityMode: SpatialQualityMode
  tutorialOpen: boolean
  lastPaperId: string | null
  hoveredTarget: Hovered3DTarget | null
  inspectedCatalogItem: CatalogPoolItem | null
  savingCatalogId: string | null
  saveToast: string

  libraryPapers: PaperListItem[]
  catalogPool: CatalogPoolItem[]
  shelvesLoaded: boolean
  shelfTaxonomy: ShelfTaxonomyConfig
  taxonomyOpen: boolean
  librarianOpen: boolean
  savingTaxonomy: boolean
  exitDoorStep: ExitDoorStep
  nearLadderPrompt: 'up' | 'down' | null
  pointerLocked: boolean

  setExploreMode: (v: boolean) => void
  toggleExploreMode: () => void
  setMouseMode: (m: SpatialMouseMode) => void
  toggleMouseMode: () => void
  setQualityMode: (q: SpatialQualityMode) => void
  toggleQualityMode: () => void
  setTutorialOpen: (v: boolean) => void
  setTaxonomyOpen: (v: boolean) => void
  setLibrarianOpen: (v: boolean) => void
  setExitDoorStep: (step: ExitDoorStep) => void
  setNearLadderPrompt: (v: 'up' | 'down' | null) => void
  setPointerLocked: (v: boolean) => void
  setLastPaperId: (id: string | null) => void
  setHoveredTarget: (t: Hovered3DTarget | null) => void
  setInspectedCatalogItem: (item: CatalogPoolItem | null) => void
  setSaveToast: (msg: string) => void
  syncLibraryPapers: (papers: PaperListItem[]) => void

  refreshShelves: () => Promise<void>
  refreshShelvesIfStale: (maxAgeMs?: number) => Promise<void>
  saveShelfTaxonomy: (next: ShelfTaxonomyConfig) => Promise<void>
  saveCatalogBookToLibrary: (catalogPaperId: string) => Promise<string | null>
  resetSpatial: () => void
}

let latestRefreshSeq = 0
let lastRefreshAt = 0

export const useSpatialStore = create<SpatialState>((set, get) => ({
  exploreMode: initialDirectHall,
  mouseMode: 'interact',
  qualityMode: 'high',
  tutorialOpen: true,
  lastPaperId: null,
  hoveredTarget: null,
  inspectedCatalogItem: null,
  savingCatalogId: null,
  saveToast: '',

  libraryPapers: [],
  catalogPool: [],
  shelvesLoaded: false,
  shelfTaxonomy: readLocalTaxonomy(),
  taxonomyOpen: false,
  librarianOpen: false,
  savingTaxonomy: false,
  exitDoorStep: null,
  nearLadderPrompt: null,
  pointerLocked: false,

  setExploreMode: (v) =>
    set({
      exploreMode: v,
      mouseMode: v ? get().mouseMode : 'interact',
      hoveredTarget: null,
      nearLadderPrompt: v ? get().nearLadderPrompt : null,
      pointerLocked: v ? get().pointerLocked : false,
    }),
  toggleExploreMode: () => {
    const next = !get().exploreMode
    set({
      exploreMode: next,
      mouseMode: next ? 'interact' : 'interact',
      hoveredTarget: null,
      nearLadderPrompt: next ? get().nearLadderPrompt : null,
      pointerLocked: next ? get().pointerLocked : false,
    })
  },
  setMouseMode: (m) => set({ mouseMode: m }),
  toggleMouseMode: () =>
    set((s) => ({
      mouseMode: s.mouseMode === 'look' ? 'interact' : 'look',
      hoveredTarget: s.mouseMode === 'interact' ? null : s.hoveredTarget,
    })),
  setQualityMode: (q) => set({ qualityMode: q }),
  toggleQualityMode: () =>
    set((s) => ({ qualityMode: s.qualityMode === 'high' ? 'low' : 'high' })),
  setTutorialOpen: (v) => set({ tutorialOpen: v }),
  setTaxonomyOpen: (v) => set({ taxonomyOpen: v }),
  setLibrarianOpen: (v) => set({ librarianOpen: v }),
  setExitDoorStep: (step) => set({ exitDoorStep: step }),
  setNearLadderPrompt: (v) => set({ nearLadderPrompt: v }),
  setPointerLocked: (v) => set({ pointerLocked: v }),
  setLastPaperId: (id) => set({ lastPaperId: id }),
  setHoveredTarget: (t) => set({ hoveredTarget: t }),
  setInspectedCatalogItem: (item) => set({ inspectedCatalogItem: item }),
  setSaveToast: (msg) => set({ saveToast: msg }),
  syncLibraryPapers: (papers) => set({ libraryPapers: papers }),

  refreshShelves: async () => {
    if (!getStoredToken()) return
    const seq = ++latestRefreshSeq
    try {
      const [papersRes, catalogRes, taxRes] = await Promise.all([
        apiFetch<PaperListItem[]>('/api/v1/papers', { cache: 'no-store' }),
        apiFetch<CatalogPoolItem[]>(
          `/api/v1/discovery/catalog?limit=${RIGHT_WING_BOOK_CAPACITY}`,
          { cache: 'no-store' },
        ).catch(() => null),
        apiFetch<ShelfTaxonomyApiPayload>('/api/v1/profile/shelf-categories', {
          cache: 'no-store',
        }).catch(() => null),
      ])
      if (seq !== latestRefreshSeq) return
      lastRefreshAt = Date.now()

      const resolvedCatalog = catalogRes ?? get().catalogPool
      const resolvedTaxonomy =
        taxRes && Array.isArray(taxRes.categories) && taxRes.categories.length > 0
          ? fromApiTaxonomy(taxRes)
          : get().shelfTaxonomy
      try {
        localStorage.setItem(TAXONOMY_STORAGE_KEY, JSON.stringify(resolvedTaxonomy))
      } catch {
        // ignore storage errors
      }
      set({
        libraryPapers: papersRes,
        catalogPool: resolvedCatalog,
        shelfTaxonomy: resolvedTaxonomy,
        shelvesLoaded: true,
      })
    } catch {
      // Keep existing shelf state on transient error
    }
  },

  refreshShelvesIfStale: async (maxAgeMs = 3000) => {
    if (!getStoredToken()) return
    if (get().shelvesLoaded && Date.now() - lastRefreshAt < maxAgeMs) return
    await get().refreshShelves()
  },

  saveShelfTaxonomy: async (next: ShelfTaxonomyConfig) => {
    set({ shelfTaxonomy: next, savingTaxonomy: true })
    try {
      localStorage.setItem(TAXONOMY_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore storage errors
    }
    try {
      if (getStoredToken()) {
        await apiFetch<ShelfTaxonomyApiPayload>('/api/v1/profile/shelf-categories', {
          method: 'PUT',
          body: JSON.stringify(toApiTaxonomy(next)),
        })
      }
    } finally {
      set({ savingTaxonomy: false })
    }
  },

  saveCatalogBookToLibrary: async (catalogPaperId: string) => {
    set({ savingCatalogId: catalogPaperId })
    try {
      const res = await apiFetch<{
        catalog_paper_id: string
        saved_paper_id: string
        title: string
      }>(`/api/v1/discovery/catalog/${catalogPaperId}/save`, { method: 'POST' })

      set((state) => ({
        catalogPool: state.catalogPool.map((c) =>
          c.catalog_paper.id === catalogPaperId
            ? { ...c, saved_paper_id: res.saved_paper_id }
            : c,
        ),
        inspectedCatalogItem:
          state.inspectedCatalogItem?.catalog_paper.id === catalogPaperId
            ? {
                ...state.inspectedCatalogItem,
                saved_paper_id: res.saved_paper_id,
              }
            : state.inspectedCatalogItem,
      }))
      await get().refreshShelves()
      return res.saved_paper_id
    } finally {
      set({ savingCatalogId: null })
    }
  },

  resetSpatial: () => {
    setDirectHallPreference(false)
    set({
      exploreMode: false,
      mouseMode: 'interact',
      tutorialOpen: true,
      lastPaperId: null,
      hoveredTarget: null,
      inspectedCatalogItem: null,
      savingCatalogId: null,
      saveToast: '',
      librarianOpen: false,
      exitDoorStep: null,
      nearLadderPrompt: null,
      pointerLocked: false,
      libraryPapers: [],
      catalogPool: [],
      shelvesLoaded: false,
    })
  },
}))
