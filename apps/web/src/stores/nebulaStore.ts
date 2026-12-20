import { create } from 'zustand'

export interface ComparePaperSlot {
  id: string
  title: string
  primary_discipline: string
  lifecycle_stage?: string
}

export type CollisionDirection = 'a_to_b' | 'b_to_a' | 'bidirectional'

interface NebulaState {
  compareSlotA: ComparePaperSlot | null
  compareSlotB: ComparePaperSlot | null
  compareDirection: CollisionDirection
  nebulaGuideDismissed: boolean
  collisionGuideDismissed: boolean
  readerAnchorGuideDismissed: boolean
  mcpGuideDismissed: boolean
  organizeGuideDismissed: boolean
  setSlotA: (paper: ComparePaperSlot | null) => void
  setSlotB: (paper: ComparePaperSlot | null) => void
  addPaperToNextSlot: (paper: ComparePaperSlot) => void
  swapSlots: () => void
  setCompareDirection: (dir: CollisionDirection) => void
  clearSlots: () => void
  markNebulaGuideDismissed: () => void
  markCollisionGuideDismissed: () => void
  markReaderAnchorGuideDismissed: () => void
  markMcpGuideDismissed: () => void
  markOrganizeGuideDismissed: () => void
  resetGuides: () => void
}

export const useNebulaStore = create<NebulaState>((set, get) => ({
  compareSlotA: null,
  compareSlotB: null,
  compareDirection: 'a_to_b',
  nebulaGuideDismissed: false,
  collisionGuideDismissed: false,
  readerAnchorGuideDismissed: false,
  mcpGuideDismissed: false,
  organizeGuideDismissed: false,

  setSlotA: (paper) =>
    set((s) => ({
      compareSlotA: paper,
      compareSlotB: paper && s.compareSlotB?.id === paper.id ? null : s.compareSlotB,
    })),

  setSlotB: (paper) =>
    set((s) => ({
      compareSlotB: paper,
      compareSlotA: paper && s.compareSlotA?.id === paper.id ? null : s.compareSlotA,
    })),

  addPaperToNextSlot: (paper) => {
    const { compareSlotA, compareSlotB } = get()
    if (compareSlotA?.id === paper.id || compareSlotB?.id === paper.id) return
    if (!compareSlotA) {
      set({ compareSlotA: paper })
    } else if (!compareSlotB) {
      set({ compareSlotB: paper })
    } else {
      set({ compareSlotB: paper })
    }
  },

  swapSlots: () =>
    set((s) => ({
      compareSlotA: s.compareSlotB,
      compareSlotB: s.compareSlotA,
    })),

  setCompareDirection: (dir) => set({ compareDirection: dir }),

  clearSlots: () => set({ compareSlotA: null, compareSlotB: null }),

  markNebulaGuideDismissed: () => set({ nebulaGuideDismissed: true }),

  markCollisionGuideDismissed: () => set({ collisionGuideDismissed: true }),

  markReaderAnchorGuideDismissed: () => set({ readerAnchorGuideDismissed: true }),

  markMcpGuideDismissed: () => set({ mcpGuideDismissed: true }),

  markOrganizeGuideDismissed: () => set({ organizeGuideDismissed: true }),

  resetGuides: () =>
    set({
      nebulaGuideDismissed: false,
      collisionGuideDismissed: false,
      readerAnchorGuideDismissed: false,
      mcpGuideDismissed: false,
      organizeGuideDismissed: false,
    }),
}))
