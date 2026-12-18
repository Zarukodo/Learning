import { create } from 'zustand'
import { apiFetch, getStoredToken } from '../api/client'
import type { PaperListItem } from '../features/library/LibraryPage'
import type { CatalogPaperSummary } from './discoveryStore'
import { useI18nStore } from './i18nStore'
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
  | {
      kind: 'shelf_drop'
      side: 'left' | 'right'
      bayCode: string
      categoryName?: string
      categoryId?: string
      x: number
      y: number
    }
  | {
      kind: 'loose_book'
      title: string
      source: 'prop' | 'thrown'
      x: number
      y: number
    }
  | {
      kind: 'scene_object'
      title: string
      weight: 'light' | 'medium' | 'heavy'
      hp: number
      maxHp: number
      x: number
      y: number
    }

export type HeldBookState =
  | {
      kind: 'user_book'
      paper: PaperListItem
      sourceCategoryId: string
      sourceCategoryName: string
      coverHex: string
    }
  | {
      kind: 'catalog_book'
      item: CatalogPoolItem
      coverHex: string
    }
  | {
      kind: 'prop_book'
      propId: string
      title: string
      coverHex: string
    }
  | {
      kind: 'scene_object'
      objectId: string
      title: string
      coverHex: string
      weight: 'light' | 'medium' | 'heavy'
    }

export interface LibrarianReactionState {
  text: string
  hitWord: string
  hitId: number
  combo: number
  mood: 'hurt' | 'dizzy' | 'fleeing' | 'ko' | 'recovered'
  screenX: number
  screenY: number
}

export type PendingBookDrop =
  | {
      target: 'left_shelf'
      targetCategoryId: string
      targetCategoryName: string
      targetCategoryStages: Array<'stardust' | 'star' | 'transformed'>
      bayCode: string
      book: Exclude<HeldBookState, { kind: 'prop_book' | 'scene_object' }>
    }
  | {
      target: 'right_shelf'
      bayCode: string
      book: Exclude<HeldBookState, { kind: 'prop_book' | 'scene_object' }>
    }
  | {
      target: 'desk'
      book: Exclude<HeldBookState, { kind: 'prop_book' | 'scene_object' }>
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
  deskPaperIds: string[]
  shelvesLoaded: boolean
  shelfTaxonomy: ShelfTaxonomyConfig
  taxonomyOpen: boolean
  librarianOpen: boolean
  savingTaxonomy: boolean
  exitDoorStep: ExitDoorStep
  nearLadderPrompt: 'up' | 'down' | null
  pointerLocked: boolean
  heldBook: HeldBookState | null
  pendingBookDrop: PendingBookDrop | null
  movingBook: boolean
  throwCharge: number
  librarianReaction: LibrarianReactionState | null
  chaosCount: number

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
  setHeldBook: (book: HeldBookState | null) => void
  setPendingBookDrop: (drop: PendingBookDrop | null) => void
  setThrowCharge: (v: number) => void
  setLibrarianReaction: (r: LibrarianReactionState | null) => void
  setChaosCount: (n: number) => void
  syncLibraryPapers: (papers: PaperListItem[]) => void

  refreshShelves: () => Promise<void>
  refreshShelvesIfStale: (maxAgeMs?: number) => Promise<void>
  saveShelfTaxonomy: (next: ShelfTaxonomyConfig) => Promise<void>
  saveCatalogBookToLibrary: (catalogPaperId: string, resetStage?: boolean) => Promise<string | null>
  addDeskBook: (paperId: string) => Promise<string[]>
  removeDeskBook: (paperId: string) => Promise<string[]>
  movePaperToCategory: (paperId: string, targetCategoryId: string) => Promise<void>
  moveCatalogBookToCategory: (catalogPaperId: string, targetCategoryId: string) => Promise<string | null>
  movePaperToCatalog: (paperId: string) => Promise<void>
  confirmPendingBookDrop: () => Promise<void>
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
  deskPaperIds: [],
  shelvesLoaded: false,
  shelfTaxonomy: readLocalTaxonomy(),
  taxonomyOpen: false,
  librarianOpen: false,
  savingTaxonomy: false,
  exitDoorStep: null,
  nearLadderPrompt: null,
  pointerLocked: false,
  heldBook: null,
  pendingBookDrop: null,
  movingBook: false,
  throwCharge: 0,
  librarianReaction: null,
  chaosCount: 0,

  setExploreMode: (v) =>
    set({
      exploreMode: v,
      mouseMode: v ? get().mouseMode : 'interact',
      hoveredTarget: null,
      nearLadderPrompt: v ? get().nearLadderPrompt : null,
      pointerLocked: v ? get().pointerLocked : false,
      throwCharge: v ? get().throwCharge : 0,
      librarianReaction: v ? get().librarianReaction : null,
    }),
  toggleExploreMode: () => {
    const next = !get().exploreMode
    set({
      exploreMode: next,
      mouseMode: next ? 'interact' : 'interact',
      hoveredTarget: null,
      nearLadderPrompt: next ? get().nearLadderPrompt : null,
      pointerLocked: next ? get().pointerLocked : false,
      throwCharge: next ? get().throwCharge : 0,
      librarianReaction: next ? get().librarianReaction : null,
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
  setHeldBook: (book) => set({ heldBook: book }),
  setPendingBookDrop: (drop) => set({ pendingBookDrop: drop }),
  setThrowCharge: (v) => set({ throwCharge: v }),
  setLibrarianReaction: (r) => set({ librarianReaction: r }),
  setChaosCount: (n) => set({ chaosCount: n }),
  syncLibraryPapers: (papers) => set({ libraryPapers: papers }),

  refreshShelves: async () => {
    if (!getStoredToken()) return
    const seq = ++latestRefreshSeq
    try {
      const [papersRes, catalogRes, taxRes, deskRes] = await Promise.all([
        apiFetch<PaperListItem[]>('/api/v1/papers', { cache: 'no-store' }),
        apiFetch<CatalogPoolItem[]>(
          `/api/v1/discovery/catalog?limit=${RIGHT_WING_BOOK_CAPACITY}`,
          { cache: 'no-store' },
        ).catch(() => null),
        apiFetch<ShelfTaxonomyApiPayload>('/api/v1/profile/shelf-categories', {
          cache: 'no-store',
        }).catch(() => null),
        apiFetch<{ paper_ids: string[] }>('/api/v1/profile/desk-books', {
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
      const resolvedDeskIds =
        deskRes && Array.isArray(deskRes.paper_ids) ? deskRes.paper_ids : get().deskPaperIds
      try {
        localStorage.setItem(TAXONOMY_STORAGE_KEY, JSON.stringify(resolvedTaxonomy))
      } catch {
        // ignore storage errors
      }
      set({
        libraryPapers: papersRes,
        catalogPool: resolvedCatalog,
        shelfTaxonomy: resolvedTaxonomy,
        deskPaperIds: resolvedDeskIds,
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

  saveCatalogBookToLibrary: async (catalogPaperId: string, resetStage = false) => {
    set({ savingCatalogId: catalogPaperId })
    try {
      const qs = resetStage ? '?reset_stage=true' : ''
      const res = await apiFetch<{
        catalog_paper_id: string
        saved_paper_id: string
        title: string
      }>(`/api/v1/discovery/catalog/${catalogPaperId}/save${qs}`, { method: 'POST' })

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

  addDeskBook: async (paperId: string) => {
    const res = await apiFetch<{ paper_ids: string[] }>(
      `/api/v1/profile/desk-books/${paperId}`,
      { method: 'POST' },
    )
    set({ deskPaperIds: res.paper_ids })
    return res.paper_ids
  },

  removeDeskBook: async (paperId: string) => {
    const res = await apiFetch<{ paper_ids: string[] }>(
      `/api/v1/profile/desk-books/${paperId}`,
      { method: 'DELETE' },
    )
    set({ deskPaperIds: res.paper_ids })
    return res.paper_ids
  },

  movePaperToCategory: async (paperId: string, targetCategoryId: string) => {
    const { shelfTaxonomy, libraryPapers, saveShelfTaxonomy, refreshShelves } = get()
    const targetCat = shelfTaxonomy.categories.find((c) => c.id === targetCategoryId)
    if (!targetCat) return

    const nextTaxonomy: ShelfTaxonomyConfig = {
      categories: shelfTaxonomy.categories.map((c) => ({ ...c })),
      manualOverrides: {
        ...shelfTaxonomy.manualOverrides,
        [paperId]: targetCategoryId,
      },
    }
    await saveShelfTaxonomy(nextTaxonomy)

    const paper = libraryPapers.find((p) => p.id === paperId)
    if (
      paper &&
      targetCat.stages.length > 0 &&
      !targetCat.stages.includes(paper.lifecycle_stage)
    ) {
      const nextStage: 'stardust' | 'star' | 'transformed' =
        targetCat.stages.includes('transformed') && targetCat.stages.length === 1
          ? 'transformed'
          : targetCat.stages.includes('stardust')
          ? 'stardust'
          : targetCat.stages[0]
      await apiFetch(`/api/v1/papers/${paperId}/lifecycle`, {
        method: 'PATCH',
        body: JSON.stringify({ lifecycle_stage: nextStage }),
      })
    }

    await refreshShelves()
  },

  moveCatalogBookToCategory: async (catalogPaperId: string, targetCategoryId: string) => {
    const savedPaperId = await get().saveCatalogBookToLibrary(catalogPaperId, true)
    if (!savedPaperId) return null

    const { shelfTaxonomy, saveShelfTaxonomy, refreshShelves } = get()
    const targetCat = shelfTaxonomy.categories.find((c) => c.id === targetCategoryId)
    if (targetCat) {
      const nextTaxonomy: ShelfTaxonomyConfig = {
        categories: shelfTaxonomy.categories.map((c) => ({ ...c })),
        manualOverrides: {
          ...shelfTaxonomy.manualOverrides,
          [savedPaperId]: targetCategoryId,
        },
      }
      await saveShelfTaxonomy(nextTaxonomy)
      await refreshShelves()
    }
    return savedPaperId
  },

  movePaperToCatalog: async (paperId: string) => {
    await apiFetch(`/api/v1/papers/${paperId}/move-to-catalog`, { method: 'POST' })
    await get().refreshShelves()
  },

  confirmPendingBookDrop: async () => {
    const drop = get().pendingBookDrop
    if (!drop) return
    const t = useI18nStore.getState().t
    const bookTitle =
      drop.book.kind === 'user_book' ? drop.book.paper.title : drop.book.item.catalog_paper.title

    set({ movingBook: true })
    try {
      if (drop.target === 'left_shelf') {
        if (drop.book.kind === 'user_book') {
          await get().movePaperToCategory(drop.book.paper.id, drop.targetCategoryId)
          set({
            saveToast: t('nav.movedCategoryToast', {
              title: bookTitle,
              category: drop.targetCategoryName,
            }),
          })
        } else {
          await get().moveCatalogBookToCategory(
            drop.book.item.catalog_paper.id,
            drop.targetCategoryId,
          )
          set({
            saveToast: t('nav.movedFromPoolToast', {
              title: bookTitle,
              category: drop.targetCategoryName,
            }),
          })
        }
      } else if (drop.target === 'right_shelf') {
        if (drop.book.kind === 'user_book') {
          await get().movePaperToCatalog(drop.book.paper.id)
          set({ saveToast: t('nav.movedToPoolToast', { title: bookTitle }) })
        }
      } else if (drop.target === 'desk') {
        if (drop.book.kind === 'catalog_book') {
          const pid =
            drop.book.item.saved_paper_id ||
            (await get().saveCatalogBookToLibrary(drop.book.item.catalog_paper.id, true))
          if (pid) {
            await get().addDeskBook(pid)
            set({ saveToast: t('nav.placedOnDeskToast', { title: bookTitle }) })
          }
        }
      }
      set({ heldBook: null, pendingBookDrop: null })
      window.setTimeout(() => {
        if (get().saveToast) set({ saveToast: '' })
      }, 3800)
    } finally {
      set({ movingBook: false })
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
      heldBook: null,
      pendingBookDrop: null,
      movingBook: false,
      throwCharge: 0,
      librarianReaction: null,
      chaosCount: 0,
      libraryPapers: [],
      catalogPool: [],
      deskPaperIds: [],
      shelvesLoaded: false,
    })
  },
}))
