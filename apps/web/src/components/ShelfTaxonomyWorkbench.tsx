import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  Check,
  FolderKanban,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { useI18nStore } from '../stores/i18nStore'
import { useSpatialStore } from '../stores/spatialStore'
import {
  assignLeftBaysToCategories,
  buildTaxonomyPreset,
  groupPapersByTaxonomy,
  MAX_SHELF_CATEGORIES,
  SHELF_CATEGORY_COLORS,
  ShelfCategory,
  ShelfTaxonomyConfig,
} from '../utils/shelfTaxonomy'

const STAGE_OPTIONS: Array<{ id: 'stardust' | 'star' | 'transformed'; zh: string; en: string }> = [
  { id: 'stardust', zh: '待探索 (Stardust)', en: 'To Explore' },
  { id: 'star', zh: '精讀中 (Star)', en: 'Studying' },
  { id: 'transformed', zh: '已內化 (Transformed)', en: 'Finished' },
]

const SOURCE_OPTIONS: Array<{ id: string; zh: string; en: string }> = [
  { id: 'arxiv', zh: 'arXiv / 論文', en: 'arXiv' },
  { id: 'upload_pdf', zh: '上傳 PDF', en: 'PDF' },
  { id: 'youtube', zh: 'YouTube', en: 'YouTube' },
  { id: 'bilibili', zh: 'Bilibili', en: 'Bilibili' },
  { id: 'web_article', zh: '網頁文章', en: 'Web' },
]

export function ShelfTaxonomyWorkbench() {
  const {
    taxonomyOpen,
    setTaxonomyOpen,
    shelfTaxonomy,
    saveShelfTaxonomy,
    savingTaxonomy,
    libraryPapers,
    setSaveToast,
  } = useSpatialStore()
  const locale = useI18nStore((s) => s.locale)
  const isEn = locale === 'en'

  const [draft, setDraft] = useState<ShelfTaxonomyConfig>(shelfTaxonomy)
  const [keywordInputs, setKeywordInputs] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!taxonomyOpen) return
    const cloned: ShelfTaxonomyConfig = {
      categories: shelfTaxonomy.categories.map((c) => ({
        ...c,
        keywords: [...c.keywords],
        stages: [...c.stages],
        sourceTypes: [...c.sourceTypes],
      })),
      manualOverrides: { ...shelfTaxonomy.manualOverrides },
    }
    setDraft(cloned)
    const inputs: Record<string, string> = {}
    for (const c of cloned.categories) {
      inputs[c.id] = c.keywords.join(', ')
    }
    setKeywordInputs(inputs)
  }, [taxonomyOpen, shelfTaxonomy])

  useEffect(() => {
    if (!taxonomyOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTaxonomyOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [taxonomyOpen, setTaxonomyOpen])

  const groupedPreview = useMemo(
    () => groupPapersByTaxonomy(libraryPapers, draft),
    [libraryPapers, draft],
  )
  const bayAssignments = useMemo(
    () => assignLeftBaysToCategories(draft.categories),
    [draft.categories],
  )

  if (!taxonomyOpen) return null

  const applyPreset = (kind: 'progress' | 'discipline' | 'source') => {
    const next = buildTaxonomyPreset(kind, locale)
    setDraft(next)
    const inputs: Record<string, string> = {}
    for (const c of next.categories) {
      inputs[c.id] = c.keywords.join(', ')
    }
    setKeywordInputs(inputs)
  }

  const updateCategory = (id: string, patch: Partial<ShelfCategory>) => {
    setDraft((prev) => ({
      ...prev,
      categories: prev.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }))
  }

  const setDefaultCategory = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      categories: prev.categories.map((c) => ({ ...c, isDefault: c.id === id })),
    }))
  }

  const addCategory = () => {
    if (draft.categories.length >= MAX_SHELF_CATEGORIES) return
    const idx = draft.categories.length
    const color = SHELF_CATEGORY_COLORS[idx % SHELF_CATEGORY_COLORS.length].hex
    const newId = `cat_${Date.now().toString(36)}`
    const newCat: ShelfCategory = {
      id: newId,
      name: isEn ? `Custom Shelf ${idx + 1}` : `自訂分區 ${idx + 1}`,
      colorHex: color,
      keywords: [],
      stages: [],
      sourceTypes: [],
      isDefault: false,
    }
    setDraft((prev) => ({ ...prev, categories: [...prev.categories, newCat] }))
    setKeywordInputs((prev) => ({ ...prev, [newId]: '' }))
  }

  const removeCategory = (id: string) => {
    if (draft.categories.length <= 1) return
    setDraft((prev) => {
      const remaining = prev.categories.filter((c) => c.id !== id)
      if (!remaining.some((c) => c.isDefault)) {
        remaining[remaining.length - 1] = { ...remaining[remaining.length - 1], isDefault: true }
      }
      const nextOverrides = { ...prev.manualOverrides }
      for (const [pid, cid] of Object.entries(nextOverrides)) {
        if (cid === id) delete nextOverrides[pid]
      }
      return { categories: remaining, manualOverrides: nextOverrides }
    })
  }

  const moveCategory = (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= draft.categories.length) return
    setDraft((prev) => {
      const arr = [...prev.categories]
      const [item] = arr.splice(idx, 1)
      arr.splice(target, 0, item)
      return { ...prev, categories: arr }
    })
  }

  const toggleStage = (cat: ShelfCategory, stage: 'stardust' | 'star' | 'transformed') => {
    const exists = cat.stages.includes(stage)
    updateCategory(cat.id, {
      stages: exists ? cat.stages.filter((s) => s !== stage) : [...cat.stages, stage],
    })
  }

  const toggleSource = (cat: ShelfCategory, src: string) => {
    const exists = cat.sourceTypes.includes(src)
    updateCategory(cat.id, {
      sourceTypes: exists ? cat.sourceTypes.filter((s) => s !== src) : [...cat.sourceTypes, src],
    })
  }

  const setBookManualCategory = (paperId: string, catId: string) => {
    setDraft((prev) => {
      const nextOverrides = { ...prev.manualOverrides }
      if (!catId) {
        delete nextOverrides[paperId]
      } else {
        nextOverrides[paperId] = catId
      }
      return { ...prev, manualOverrides: nextOverrides }
    })
  }

  const handleSave = async () => {
    await saveShelfTaxonomy(draft)
    setSaveToast(
      isEn
        ? 'Shelf categories saved! Left 3D bookshelves automatically reorganized.'
        : '已儲存分類規則，左側 3D 藏書櫃已自動完成歸類擺放！',
    )
    window.setTimeout(() => setSaveToast(''), 3500)
    setTaxonomyOpen(false)
  }

  return (
    <div
      data-spatial-hud="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#23140b]/45 px-4 backdrop-blur-sm"
      onClick={() => setTaxonomyOpen(false)}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-3xl border border-[#c8a252]/65 bg-[#fbf6ec] text-[#3b2110] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-[#c8a252]/35 bg-gradient-to-r from-[#f7efe0] via-[#fbf6ec] to-[#f4ead6]">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#8c5628] to-[#c8a252] text-[#fffcf7] shadow-md">
              <FolderKanban className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#3b2110]">
                {isEn ? 'Sorting Hat · Auto-Shelving Workbench' : '藏書分類帽 · 自動歸類工坊'}
              </h2>
              <p className="text-xs text-[#6f4b32]">
                {isEn
                  ? `Define up to ${MAX_SHELF_CATEGORIES} shelf sections across 3 floors × 6 double-sided rows. Every book automatically sorts into matching bays.`
                  : `自訂最多 ${MAX_SHELF_CATEGORIES} 個書櫃區塊（3 層 × 6 排雙面書櫃），左側 3D 書櫃與書架頂部牌匾將即時依此重新歸類擺放。`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTaxonomyOpen(false)}
            className="rounded-xl p-1.5 text-[#6f4b32] hover:bg-[#e9dcc4] hover:text-[#3b2110] transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Preset Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-3 border-b border-[#c8a252]/25 bg-[#f5ecdc]/75 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[#5a3720]">
              {isEn ? 'Quick Presets:' : '一鍵套用分類範本：'}
            </span>
            <button
              type="button"
              onClick={() => applyPreset('progress')}
              className="rounded-xl border border-[#c8a252]/50 bg-[#fffaf2] px-3 py-1.5 font-medium text-[#4a2d1b] hover:bg-[#f3e5cb] transition"
            >
              {isEn ? 'By Reading Progress' : '依閱讀進度（2 區）'}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('discipline')}
              className="rounded-xl border border-[#c8a252]/50 bg-[#fffaf2] px-3 py-1.5 font-medium text-[#4a2d1b] hover:bg-[#f3e5cb] transition"
            >
              {isEn ? 'By Academic Discipline' : '依學科主題（5 區）'}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('source')}
              className="rounded-xl border border-[#c8a252]/50 bg-[#fffaf2] px-3 py-1.5 font-medium text-[#4a2d1b] hover:bg-[#f3e5cb] transition"
            >
              {isEn ? 'By Media Source' : '依來源媒介（4 區）'}
            </button>
          </div>

          <button
            type="button"
            disabled={draft.categories.length >= MAX_SHELF_CATEGORIES}
            onClick={addCategory}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#7b4822] px-3.5 py-1.5 text-xs font-semibold text-[#fffaf2] shadow-sm hover:bg-[#653818] disabled:opacity-45 transition"
          >
            <Plus className="h-3.5 w-3.5" />
            {isEn
              ? `Add Section (${draft.categories.length}/${MAX_SHELF_CATEGORIES})`
              : `新增書櫃分區 (${draft.categories.length}/${MAX_SHELF_CATEGORIES})`}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Category Rules Editor */}
          <div className="lg:col-span-7 space-y-3">
            {draft.categories.map((cat, idx) => {
              const bayInfo = bayAssignments[idx]
              const count = groupedPreview.find((g) => g.category.id === cat.id)?.papers.length ?? 0
              return (
                <div
                  key={cat.id}
                  className="rounded-2xl border border-[#c8a252]/45 bg-[#fffcf6] p-4 shadow-sm space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <span
                        className="h-5 w-3.5 rounded-sm border border-black/20 shrink-0"
                        style={{ backgroundColor: cat.colorHex }}
                      />
                      <input
                        type="text"
                        value={cat.name}
                        maxLength={40}
                        onChange={(e) => updateCategory(cat.id, { name: e.target.value })}
                        className="flex-1 rounded-lg border border-[#c8a252]/40 bg-[#fbf6ec] px-2.5 py-1 font-serif-display text-sm font-bold text-[#3b2110] focus:border-[#8c5628] focus:outline-none"
                      />
                      <span className="rounded-full bg-[#f4ead6] px-2 py-0.5 text-[10px] font-semibold text-[#6f4b32]">
                        {isEn
                          ? `${bayInfo?.bays.length ?? 1} bays · ${count} books`
                          : `${bayInfo?.bays.length ?? 1} 區塊 · ${count} 本`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveCategory(idx, -1)}
                        disabled={idx === 0}
                        className="rounded-lg p-1 text-[#6f4b32] hover:bg-[#f0e4cd] disabled:opacity-30"
                        title={isEn ? 'Move Up' : '上移'}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveCategory(idx, 1)}
                        disabled={idx === draft.categories.length - 1}
                        className="rounded-lg p-1 text-[#6f4b32] hover:bg-[#f0e4cd] disabled:opacity-30"
                        title={isEn ? 'Move Down' : '下移'}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDefaultCategory(cat.id)}
                        className={`rounded-lg px-2 py-1 text-[10px] font-semibold border transition ${
                          cat.isDefault
                            ? 'border-[#c8a252] bg-[#f4e5c3] text-[#5c3614]'
                            : 'border-transparent bg-[#f6efe2] text-[#7c5d45] hover:border-[#c8a252]/40'
                        }`}
                      >
                        {cat.isDefault
                          ? isEn
                            ? 'Default Catch-all'
                            : '預設歸類櫃'
                          : isEn
                          ? 'Set Default'
                          : '設為預設'}
                      </button>
                      <button
                        type="button"
                        disabled={draft.categories.length <= 1}
                        onClick={() => removeCategory(cat.id)}
                        className="rounded-lg p-1 text-rose-700 hover:bg-rose-50 disabled:opacity-30"
                        title={isEn ? 'Delete section' : '刪除此分區'}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Leather Color Picker */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="text-[#6f4b32] font-medium">
                      {isEn ? 'Binding:' : '書皮皮革色：'}
                    </span>
                    {SHELF_CATEGORY_COLORS.map((swatch) => (
                      <button
                        key={swatch.hex}
                        type="button"
                        onClick={() => updateCategory(cat.id, { colorHex: swatch.hex })}
                        title={isEn ? swatch.labelEn : swatch.labelZh}
                        className={`h-5 w-5 rounded-full border-2 transition ${
                          cat.colorHex === swatch.hex
                            ? 'border-[#3b2110] scale-115 shadow'
                            : 'border-white/70 opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: swatch.hex }}
                      />
                    ))}
                  </div>

                  {/* Auto-Match Rules */}
                  {!cat.isDefault ? (
                    <div className="space-y-2 pt-1 border-t border-[#c8a252]/20 text-[11px]">
                      <div>
                        <label className="block font-medium text-[#5a3720] mb-1">
                          {isEn
                            ? 'Auto-match keywords (title / discipline / summary, comma-separated):'
                            : '自動比對關鍵字（標題／學科／摘要，以逗號分隔）：'}
                        </label>
                        <input
                          type="text"
                          value={keywordInputs[cat.id] ?? cat.keywords.join(', ')}
                          placeholder={isEn ? 'e.g. AI, Neural, Physics' : '例：AI, LLM, 機器學習, Physics'}
                          onChange={(e) => {
                            const val = e.target.value
                            setKeywordInputs((prev) => ({ ...prev, [cat.id]: val }))
                            updateCategory(cat.id, {
                              keywords: val
                                .split(/[,，]/)
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }}
                          className="w-full rounded-lg border border-[#c8a252]/35 bg-[#fbf6ec] px-2.5 py-1.5 text-xs text-[#3b2110] focus:border-[#8c5628] focus:outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[#6f4b32] font-medium mr-1">
                          {isEn ? 'Stage:' : '閱讀進度：'}
                        </span>
                        {STAGE_OPTIONS.map((st) => {
                          const active = cat.stages.includes(st.id)
                          return (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => toggleStage(cat, st.id)}
                              className={`rounded-md px-2 py-0.5 border transition ${
                                active
                                  ? 'border-[#8c5628] bg-[#8c5628] text-white'
                                  : 'border-[#c8a252]/40 bg-[#fbf6ec] text-[#5a3720]'
                              }`}
                            >
                              {isEn ? st.en : st.zh}
                            </button>
                          )
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[#6f4b32] font-medium mr-1">
                          {isEn ? 'Source:' : '內容來源：'}
                        </span>
                        {SOURCE_OPTIONS.map((src) => {
                          const active = cat.sourceTypes.includes(src.id)
                          return (
                            <button
                              key={src.id}
                              type="button"
                              onClick={() => toggleSource(cat, src.id)}
                              className={`rounded-md px-2 py-0.5 border transition ${
                                active
                                  ? 'border-[#233c63] bg-[#233c63] text-white'
                                  : 'border-[#c8a252]/40 bg-[#fbf6ec] text-[#5a3720]'
                              }`}
                            >
                              {isEn ? src.en : src.zh}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#7c5d45] italic pt-1 border-t border-[#c8a252]/20">
                      {isEn
                        ? 'Fallback section: automatically receives all books that do not match the rules above.'
                        : '預設兜底分區：未命中上方其他規則的藏書，都會自動歸類至此書櫃。'}
                    </p>
                  )}
                </div>
              )
            })}
          </div>

          {/* Right: Live Auto-Shelving Preview + Manual Override */}
          <div className="lg:col-span-5 rounded-2xl border border-[#c8a252]/45 bg-[#fffcf6] p-4 flex flex-col gap-3 max-h-[560px]">
            <div className="flex items-center justify-between border-b border-[#c8a252]/25 pb-2.5">
              <div className="flex items-center gap-1.5 text-sm font-serif-display font-bold text-[#3b2110]">
                <BookMarked className="h-4 w-4 text-[#8c5628]" />
                <span>{isEn ? 'Live Auto-Shelving Preview' : '即時自動歸類預覽與微調'}</span>
              </div>
              {Object.keys(draft.manualOverrides).length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, manualOverrides: {} }))}
                  className="inline-flex items-center gap-1 text-[11px] text-[#8c5628] hover:underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  {isEn ? 'Clear overrides' : '重設手動指定'}
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
              {groupedPreview.map(({ category, papers }) => (
                <div
                  key={category.id}
                  className="rounded-xl border border-[#c8a252]/30 bg-[#fbf6ec]/80 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-bold text-[#3b2110]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: category.colorHex }}
                      />
                      <span>{category.name}</span>
                    </div>
                    <span className="text-[11px] font-medium text-[#6f4b32]">
                      {papers.length} {isEn ? 'books' : '本'}
                    </span>
                  </div>

                  {papers.length === 0 ? (
                    <div className="text-[11px] text-[#8d7057] italic">
                      {isEn ? 'No matching books yet' : '目前尚無吻合的藏書'}
                    </div>
                  ) : (
                    <ul className="space-y-1.5">
                      {papers.map((paper) => {
                        const isManual = Boolean(draft.manualOverrides[paper.id])
                        return (
                          <li
                            key={paper.id}
                            className="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1.5 border border-[#c8a252]/20 text-[11px]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-[#3b2110]">{paper.title}</div>
                              <div className="truncate text-[10px] text-[#7c5d45]">
                                {paper.primary_discipline}
                                {isManual ? (isEn ? ' · Manual' : ' · 手動指定') : ''}
                              </div>
                            </div>
                            <select
                              value={draft.manualOverrides[paper.id] ?? ''}
                              onChange={(e) => setBookManualCategory(paper.id, e.target.value)}
                              className="max-w-[118px] rounded-md border border-[#c8a252]/40 bg-[#fbf6ec] px-1.5 py-0.5 text-[10px] text-[#4a2d1b] focus:outline-none"
                              title={isEn ? 'Override shelf assignment' : '微調這本書要擺放的書櫃'}
                            >
                              <option value="">{isEn ? 'Auto Rule' : '依自動規則'}</option>
                              {draft.categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-[#c8a252]/35 bg-[#f7efe0]">
          <span className="text-[11px] text-[#6f4b32]">
            {isEn
              ? 'New books added in the future will be automatically placed onto the matching shelf.'
              : '日後新增收藏或從探索池拿取新書，皆會依此規則自動歸類擺放。'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTaxonomyOpen(false)}
              className="rounded-xl border border-[#c8a252]/45 bg-white px-4 py-2 text-xs font-medium text-[#4a2d1b] hover:bg-[#f4ead6] transition"
            >
              {isEn ? 'Cancel' : '取消'}
            </button>
            <button
              type="button"
              disabled={savingTaxonomy}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7b4822] to-[#b07b32] px-5 py-2 text-xs font-semibold text-[#fffcf7] shadow-md hover:brightness-105 disabled:opacity-50 transition"
            >
              {savingTaxonomy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {isEn ? 'Save & Auto-Shelve Books' : '儲存並自動歸類擺放'}
              {!savingTaxonomy && <Check className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
