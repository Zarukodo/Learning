import type { PaperListItem } from '../features/library/LibraryPage'

export interface ShelfCategory {
  id: string
  name: string
  colorHex: string
  keywords: string[]
  stages: Array<'stardust' | 'star' | 'transformed'>
  sourceTypes: string[]
  isDefault?: boolean
}

export interface ShelfTaxonomyConfig {
  categories: ShelfCategory[]
  manualOverrides: Record<string, string>
}

export interface ShelfTaxonomyApiPayload {
  categories: Array<{
    id: string
    name: string
    color_hex: string
    keywords: string[]
    stages: string[]
    source_types: string[]
    is_default: boolean
  }>
  manual_overrides: Record<string, string>
}

export const MAX_SHELF_CATEGORIES = 180
export const STACK_ROW_ZS = [-16.9, -12.5, -8.1, -1.7, 2.7, 7.1] as const
export const STACK_BAY_DIST_XS = [11.1, 13.5, 15.9, 18.3, 20.7] as const
export const STACK_FLOOR_YS = [0.0, 4.3, 8.6] as const
export const BAYS_PER_ROW_SIDE = 5
export const BAYS_PER_ROW = 10
export const BAYS_PER_FLOOR = 60
export const TOTAL_WING_BAYS = 180
export const SHELVES_PER_BAY = 5
export const BOOKS_PER_SHELF = 20
export const RIGHT_WING_BOOK_CAPACITY = TOTAL_WING_BAYS * SHELVES_PER_BAY * BOOKS_PER_SHELF

export const SHELF_CATEGORY_COLORS = [
  { hex: '#6b252b', labelZh: '勃艮第酒紅', labelEn: 'Burgundy' },
  { hex: '#1f4a38', labelZh: '修道院墨綠', labelEn: 'Forest Green' },
  { hex: '#233c63', labelZh: '典藏海藍', labelEn: 'Abbey Navy' },
  { hex: '#8c5628', labelZh: '暖蜜赭石', labelEn: 'Warm Ochre' },
  { hex: '#7a6246', labelZh: '古典羊皮褐', labelEn: 'Antique Tan' },
  { hex: '#4b3d5c', labelZh: '暮紫石板', labelEn: 'Plum Slate' },
  { hex: '#2d4a53', labelZh: '松石深青', labelEn: 'Teal Slate' },
  { hex: '#5c3a21', labelZh: '鞍革深棕', labelEn: 'Saddle Brown' },
  { hex: '#3f4f28', labelZh: '橄欖苔綠', labelEn: 'Olive Moss' },
  { hex: '#6e2c45', labelZh: '桑椹暗紫', labelEn: 'Mulberry' },
  { hex: '#38324a', labelZh: '靛墨石青', labelEn: 'Indigo Charcoal' },
  { hex: '#8f6a32', labelZh: '古銅金褐', labelEn: 'Burnished Ochre' },
] as const

export const DEFAULT_SHELF_TAXONOMY: ShelfTaxonomyConfig = {
  categories: [
    {
      id: 'active',
      name: '待閱讀與研讀',
      colorHex: '#6b252b',
      keywords: [],
      stages: ['stardust', 'star'],
      sourceTypes: [],
      isDefault: true,
    },
    {
      id: 'completed',
      name: '已讀完典藏',
      colorHex: '#233c63',
      keywords: [],
      stages: ['transformed'],
      sourceTypes: [],
      isDefault: false,
    },
  ],
  manualOverrides: {},
}

export function buildTaxonomyPreset(
  kind: 'progress' | 'discipline' | 'source',
  locale: string = 'zh-TW',
): ShelfTaxonomyConfig {
  const isEn = locale === 'en'
  if (kind === 'progress') {
    return {
      categories: [
        {
          id: 'active',
          name: isEn ? 'To Read & Studying' : '待閱讀與研讀',
          colorHex: '#6b252b',
          keywords: [],
          stages: ['stardust', 'star'],
          sourceTypes: [],
          isDefault: true,
        },
        {
          id: 'completed',
          name: isEn ? 'Finished Collection' : '已讀完典藏',
          colorHex: '#233c63',
          keywords: [],
          stages: ['transformed'],
          sourceTypes: [],
          isDefault: false,
        },
      ],
      manualOverrides: {},
    }
  }

  if (kind === 'discipline') {
    return {
      categories: [
        {
          id: 'ai_cs',
          name: isEn ? 'AI & Computing' : 'AI 與計算科學',
          colorHex: '#233c63',
          keywords: ['AI', 'LLM', 'Machine Learning', 'Deep Learning', 'Neural', 'Transformer', 'Computer', '計算', '人工智慧', '模型', '演算法'],
          stages: [],
          sourceTypes: [],
          isDefault: false,
        },
        {
          id: 'math_eng',
          name: isEn ? 'Math & Engineering' : '數理與工程系統',
          colorHex: '#8c5628',
          keywords: ['Math', 'Physics', 'Quantum', 'Systems', 'Network', 'Optimization', 'Control', '物理', '數學', '工程', '系統'],
          stages: [],
          sourceTypes: [],
          isDefault: false,
        },
        {
          id: 'bio_sci',
          name: isEn ? 'Life & Natural Sciences' : '生命與自然科學',
          colorHex: '#1f4a38',
          keywords: ['Bio', 'Neuro', 'Chemistry', 'Medicine', 'Ecology', 'Genomic', '生物', '神經', '醫學', '化學'],
          stages: [],
          sourceTypes: [],
          isDefault: false,
        },
        {
          id: 'humanities',
          name: isEn ? 'Humanities & Social' : '人文與社會科學',
          colorHex: '#4b3d5c',
          keywords: ['Philosophy', 'History', 'Economics', 'Psychology', 'Sociology', 'Design', '哲學', '歷史', '經濟', '心理', '社會'],
          stages: [],
          sourceTypes: [],
          isDefault: false,
        },
        {
          id: 'general',
          name: isEn ? 'General Folio' : '綜合典藏書櫃',
          colorHex: '#6b252b',
          keywords: [],
          stages: [],
          sourceTypes: [],
          isDefault: true,
        },
      ],
      manualOverrides: {},
    }
  }

  return {
    categories: [
      {
        id: 'papers_docs',
        name: isEn ? 'Papers & Books' : '論文與書籍文獻',
        colorHex: '#6b252b',
        keywords: [],
        stages: [],
        sourceTypes: ['arxiv', 'upload_pdf', 'upload_docx', 'upload_epub', 'upload_md', 'upload_txt'],
        isDefault: false,
      },
      {
        id: 'videos',
        name: isEn ? 'Video Lectures' : '影音課程與講座',
        colorHex: '#8c5628',
        keywords: [],
        stages: [],
        sourceTypes: ['youtube', 'bilibili'],
        isDefault: false,
      },
      {
        id: 'web_articles',
        name: isEn ? 'Web Essays' : '網頁文章與專欄',
        colorHex: '#1f4a38',
        keywords: [],
        stages: [],
        sourceTypes: ['web_article'],
        isDefault: false,
      },
      {
        id: 'misc',
        name: isEn ? 'General Archive' : '其他綜合藏書',
        colorHex: '#233c63',
        keywords: [],
        stages: [],
        sourceTypes: [],
        isDefault: true,
      },
    ],
    manualOverrides: {},
  }
}

export function fromApiTaxonomy(payload: ShelfTaxonomyApiPayload | null | undefined): ShelfTaxonomyConfig {
  if (!payload || !Array.isArray(payload.categories) || payload.categories.length === 0) {
    return DEFAULT_SHELF_TAXONOMY
  }
  const categories: ShelfCategory[] = payload.categories.slice(0, MAX_SHELF_CATEGORIES).map((c) => ({
    id: c.id,
    name: c.name,
    colorHex: c.color_hex || '#6b252b',
    keywords: Array.isArray(c.keywords) ? c.keywords : [],
    stages: (Array.isArray(c.stages) ? c.stages : []).filter(
      (s): s is 'stardust' | 'star' | 'transformed' =>
        s === 'stardust' || s === 'star' || s === 'transformed',
    ),
    sourceTypes: Array.isArray(c.source_types) ? c.source_types : [],
    isDefault: Boolean(c.is_default),
  }))
  return {
    categories,
    manualOverrides: payload.manual_overrides || {},
  }
}

export function toApiTaxonomy(config: ShelfTaxonomyConfig): ShelfTaxonomyApiPayload {
  return {
    categories: config.categories.slice(0, MAX_SHELF_CATEGORIES).map((c) => ({
      id: c.id,
      name: c.name,
      color_hex: c.colorHex,
      keywords: c.keywords,
      stages: c.stages,
      source_types: c.sourceTypes,
      is_default: Boolean(c.isDefault),
    })),
    manual_overrides: config.manualOverrides,
  }
}

/**
 * Pure automatic classification function:
 * 1) Checks manual book-to-category override first.
 * 2) Evaluates non-default categories in priority order (all configured filters on a category must match).
 * 3) Falls back to the default category (or final category).
 */
export function classifyPaperToCategory(
  paper: PaperListItem,
  taxonomy: ShelfTaxonomyConfig,
): ShelfCategory {
  const cats = taxonomy.categories.length > 0 ? taxonomy.categories : DEFAULT_SHELF_TAXONOMY.categories
  const overrideId = taxonomy.manualOverrides?.[paper.id]
  if (overrideId) {
    const manual = cats.find((c) => c.id === overrideId)
    if (manual) return manual
  }

  const haystack = `${paper.title} ${paper.primary_discipline} ${paper.venue} ${paper.abstract} ${paper.macro_hook || ''}`.toLowerCase()

  for (const cat of cats) {
    if (cat.isDefault) continue
    const hasStageRule = cat.stages.length > 0
    const hasSourceRule = cat.sourceTypes.length > 0
    const hasKwRule = cat.keywords.length > 0
    if (!hasStageRule && !hasSourceRule && !hasKwRule) continue

    if (hasStageRule && !cat.stages.includes(paper.lifecycle_stage)) continue
    if (hasSourceRule && !cat.sourceTypes.includes(paper.source_type)) continue
    if (hasKwRule) {
      const matched = cat.keywords.some((kw) => {
        const clean = kw.trim().toLowerCase()
        return clean.length > 0 && haystack.includes(clean)
      })
      if (!matched) continue
    }
    return cat
  }

  return cats.find((c) => c.isDefault) || cats[cats.length - 1]
}

export function groupPapersByTaxonomy(
  papers: PaperListItem[],
  taxonomy: ShelfTaxonomyConfig,
): Array<{ category: ShelfCategory; papers: PaperListItem[] }> {
  const cats = taxonomy.categories.length > 0 ? taxonomy.categories : DEFAULT_SHELF_TAXONOMY.categories
  const map = new Map<string, PaperListItem[]>()
  for (const c of cats) map.set(c.id, [])

  for (const paper of papers) {
    const cat = classifyPaperToCategory(paper, taxonomy)
    const bucket = map.get(cat.id)
    if (bucket) bucket.push(paper)
  }

  return cats.map((category) => ({
    category,
    papers: map.get(category.id) || [],
  }))
}

export interface ShelfBaySlot {
  index: number
  floor: 1 | 2 | 3
  floorY: number
  rowIdx: number
  zRow: number
  faceSign: 1 | -1
  bayIdx: number
  distX: number
  code: string
}

export const WING_SHELF_BAYS: ShelfBaySlot[] = (() => {
  const bays: ShelfBaySlot[] = []
  let index = 0
  for (let floorIdx = 0; floorIdx < 3; floorIdx++) {
    const floor = (floorIdx + 1) as 1 | 2 | 3
    const floorY = STACK_FLOOR_YS[floorIdx]
    for (let rowIdx = 0; rowIdx < STACK_ROW_ZS.length; rowIdx++) {
      const zRow = STACK_ROW_ZS[rowIdx]
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const faceSign: 1 | -1 = sideIdx === 0 ? 1 : -1
        const sideLabel = sideIdx === 0 ? 'A' : 'B'
        for (let bayIdx = 0; bayIdx < STACK_BAY_DIST_XS.length; bayIdx++) {
          const distX = STACK_BAY_DIST_XS[bayIdx]
          bays.push({
            index,
            floor,
            floorY,
            rowIdx,
            zRow,
            faceSign,
            bayIdx,
            distX,
            code: `${floor}F-${rowIdx + 1}${sideLabel}${bayIdx + 1}`,
          })
          index++
        }
      }
    }
  }
  return bays
})()

export interface AssignedCategoryBays {
  category: ShelfCategory
  bays: ShelfBaySlot[]
}

/**
 * Partitions the 180 physical wing bays (3 floors × 6 double-sided rows × 5 bays)
 * cleanly across 1..180 user categories.
 * When n <= 60, each category receives matching bay slices across all 3 floors,
 * filling 1F first and overflowing vertically to 2F & 3F in the same rows.
 */
export function assignLeftBaysToCategories(categories: ShelfCategory[]): AssignedCategoryBays[] {
  const cats = (categories.length > 0 ? categories : DEFAULT_SHELF_TAXONOMY.categories).slice(
    0,
    MAX_SHELF_CATEGORIES,
  )
  const n = cats.length
  const result: AssignedCategoryBays[] = []

  if (n <= BAYS_PER_FLOOR) {
    let cursor = 0
    for (let i = 0; i < n; i++) {
      const remainingCats = n - i
      const remainingBays = BAYS_PER_FLOOR - cursor
      const take = Math.max(1, Math.ceil(remainingBays / remainingCats))
      const start = cursor
      const end = cursor + take
      cursor += take

      const assigned: ShelfBaySlot[] = []
      for (let f = 0; f < 3; f++) {
        const offset = f * BAYS_PER_FLOOR
        for (let b = start; b < end; b++) {
          assigned.push(WING_SHELF_BAYS[offset + b])
        }
      }
      result.push({
        category: cats[i],
        bays: assigned,
      })
    }
    return result
  }

  let cursor = 0
  for (let i = 0; i < n; i++) {
    const remainingCats = n - i
    const remainingBays = TOTAL_WING_BAYS - cursor
    const take = Math.max(1, Math.ceil(remainingBays / remainingCats))
    const assigned = WING_SHELF_BAYS.slice(cursor, cursor + take)
    cursor += take
    result.push({
      category: cats[i],
      bays: assigned,
    })
  }
  return result
}
