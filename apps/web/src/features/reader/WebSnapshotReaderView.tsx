import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Languages, Link2, Loader2, Microscope } from 'lucide-react'
import { LanguagePicker } from '../../components/LanguagePicker'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
import { GraphAnchorItem } from '../nebula/types'
import { TranslatedBlockItem } from './PdfReaderView'

export interface WebHighlightQuote {
  id: string
  quote: string
}

export type WebTranslationMode = 'off' | 'panel' | 'inline'

interface WebSnapshotReaderViewProps {
  snapshotHtml: string | null
  blocks: Array<{
    id: string
    block_type: string
    section_path: string
    content_md: string
  }>
  highlights: WebHighlightQuote[]
  graphAnchors?: GraphAnchorItem[]
  microBySection: Record<string, string>
  streamingSec: string | null
  translationItems: TranslatedBlockItem[] | null
  translating: boolean
  translationMode: WebTranslationMode
  targetLanguage: string
  onChangeTranslationMode: (mode: WebTranslationMode) => void
  onChangeTargetLanguage: (lang: string) => void
  onTranslateScope: (sectionKey?: string, force?: boolean) => void
  scrollToQuoteRequest: { quote: string; seq: number } | null
  onAnalyzeSection: (sectionKey: string) => void
  onSelectText: (text: string, top: number, left: number) => void
  onClickHighlight?: (item: WebHighlightQuote, top: number, left: number) => void
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function WebSnapshotReaderView({
  snapshotHtml,
  blocks,
  highlights,
  graphAnchors = [],
  microBySection,
  streamingSec,
  translationItems,
  translating,
  translationMode,
  targetLanguage,
  onChangeTranslationMode,
  onChangeTargetLanguage,
  onTranslateScope,
  scrollToQuoteRequest,
  onAnalyzeSection,
  onSelectText,
  onClickHighlight,
}: WebSnapshotReaderViewProps) {
  const t = useI18nStore((s) => s.t)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [selectedSection, setSelectedSection] = useState<string>('__ALL__')

  const sections = useMemo(() => {
    const seen = new Set<string>()
    const list: string[] = []
    for (const b of blocks) {
      const sec = b.section_path || t('reader.webMainSection')
      if (!seen.has(sec)) {
        seen.add(sec)
        list.push(sec)
      }
    }
    return list
  }, [blocks, t])

  const translationMap = useMemo(() => {
    const m: Record<string, TranslatedBlockItem> = {}
    for (const it of translationItems || []) {
      m[it.block_id] = it
    }
    return m
  }, [translationItems])

  // Render sanitized snapshot HTML, apply persistent <mark> highlights AND optional inline bilingual translations
  useEffect(() => {
    const root = containerRef.current
    if (!root || !snapshotHtml) return
    root.innerHTML = snapshotHtml

    // 1. Persistent <mark> highlights
    const normalizedHighlights = highlights
      .map((h) => ({
        id: h.id,
        quote: h.quote.replace(/^>\s*/, '').trim(),
      }))
      .filter((h) => h.quote.length >= 4)

    if (normalizedHighlights.length > 0) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const textNodes: Text[] = []
      let curr = walker.nextNode()
      while (curr) {
        if (
          curr.nodeType === Node.TEXT_NODE &&
          curr.parentElement &&
          !['SCRIPT', 'STYLE', 'MARK'].includes(curr.parentElement.tagName)
        ) {
          textNodes.push(curr as Text)
        }
        curr = walker.nextNode()
      }

      for (const hl of normalizedHighlights) {
        const q = hl.quote
        const snippet = q.slice(0, 120)
        const re = new RegExp(escapeRegExp(snippet), 'i')
        for (const tn of textNodes) {
          const val = tn.nodeValue || ''
          const m = re.exec(val)
          if (!m || !tn.parentNode) continue
          const before = document.createTextNode(val.slice(0, m.index))
          const mark = document.createElement('mark')
          mark.className = 'nebula-mark'
          mark.dataset.quote = q
          mark.dataset.highlightId = hl.id
          mark.style.cursor = 'pointer'
          mark.title = '點擊可追問或清除畫線記號'
          mark.textContent = m[0]
          const after = document.createTextNode(val.slice(m.index + m[0].length))
          const frag = document.createDocumentFragment()
          frag.appendChild(before)
          frag.appendChild(mark)
          frag.appendChild(after)
          tn.parentNode.replaceChild(frag, tn)
          break
        }
      }
    }

    // 2. Inline bilingual translations directly beneath matching elements
    if (translationMode === 'inline' && translationItems && translationItems.length > 0) {
      const domBlocks = Array.from(
        root.querySelectorAll('h1, h2, h3, h4, p, li, blockquote'),
      )
      for (const item of translationItems) {
        const needle = item.original.replace(/\s+/g, ' ').trim().slice(0, 48).toLowerCase()
        if (!needle || !item.translated || item.translated === item.original) continue
        const matched = domBlocks.find((el) => {
          const elTxt = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
          return elTxt.includes(needle) && !(el as HTMLElement).dataset.trAttached
        }) as HTMLElement | undefined
        if (matched) {
          matched.dataset.trAttached = '1'
          const box = document.createElement('div')
          box.className =
            'my-1.5 rounded-xl border-l-2 border-sky-500 bg-sky-50/90 px-3 py-1.5 text-xs leading-relaxed text-sky-950 select-none'
          box.textContent = item.translated
          matched.insertAdjacentElement('afterend', box)
        }
      }
    }

    // 3. Paragraph-level Historical Graph Anchor Marginalia (Phase 3)
    if (graphAnchors.length > 0) {
      const domBlocks = Array.from(root.querySelectorAll('p, li, blockquote, h2, h3'))
      for (const anc of graphAnchors) {
        const needle = (anc.block_excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 44).toLowerCase()
        if (!needle) continue
        const matched = domBlocks.find((el) => {
          const elTxt = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
          return elTxt.includes(needle)
        }) as HTMLElement | undefined
        if (matched) {
          const relBadge = t(`nebula.relations.${anc.relation_type}`)
          const card = document.createElement('div')
          card.className =
            'my-2 rounded-xl border border-amber-300/80 bg-[#fffaf0]/95 px-3 py-2 text-xs text-[#4e2d3b] shadow-2xs select-none flex flex-wrap items-center justify-between gap-2'
          const left = document.createElement('div')
          left.className = 'space-y-0.5 min-w-0 flex-1'
          const badge = document.createElement('span')
          badge.className =
            'inline-block rounded-md bg-[#fceef3] border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-[#9d174d] mr-1.5'
          badge.textContent = `🔗 ${relBadge}`
          const titleSpan = document.createElement('span')
          titleSpan.className = 'font-semibold text-[#3d1e2b]'
          titleSpan.textContent = `《${anc.related_title}》`
          const expP = document.createElement('div')
          expP.className = 'text-[11px] text-[#5e3646] leading-snug'
          expP.textContent = anc.explanation_md
          left.appendChild(badge)
          left.appendChild(titleSpan)
          left.appendChild(expP)

          const link = document.createElement('a')
          link.href = `/papers/${anc.related_paper_id}`
          link.className =
            'shrink-0 rounded-lg border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100 no-underline'
          link.textContent = t('reader.anchorsJump')
          card.appendChild(left)
          card.appendChild(link)
          matched.insertAdjacentElement('afterend', card)
        }
      }
    }
  }, [snapshotHtml, highlights, graphAnchors, translationMode, translationItems, t])

  useEffect(() => {
    if (!scrollToQuoteRequest || !containerRef.current) return
    const needle = scrollToQuoteRequest.quote.slice(0, 40).toLowerCase()
    const targetMark = Array.from(containerRef.current.querySelectorAll('mark.nebula-mark')).find(
      (el) =>
        (el as HTMLElement).dataset.quote
          ?.toLowerCase()
          .includes(needle),
    )
    if (targetMark) {
      targetMark.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    const targetPara = Array.from(containerRef.current.querySelectorAll('p, li, blockquote, h2, h3')).find(
      (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase().includes(needle),
    )
    if (targetPara) {
      targetPara.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [scrollToQuoteRequest])

  const handleMouseUp = () => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() || ''
    if (text.length < 4 || !sel || sel.rangeCount === 0) return
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    onSelectText(
      text,
      Math.max(70, rect.top - 48),
      Math.min(window.innerWidth - 300, Math.max(20, rect.left)),
    )
  }

  return (
    <div className="space-y-4">
      {/* Sticky Universal Translation Toolbar */}
      <div className="sticky top-4 z-20 flex flex-wrap items-center justify-between gap-2 salon-surface rounded-2xl px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[#7d5a68] mr-0.5">{t('reader.webTranslateLabel')}</span>
          <LanguagePicker value={targetLanguage} onChange={onChangeTargetLanguage} />

          <div className="flex rounded-lg bg-[#fceef3] p-0.5 border border-rose-200 ml-1">
            {(
              [
                ['off', t('reader.pdfModeOriginal')],
                ['panel', t('reader.pdfModePanel')],
                ['inline', t('reader.webModeInline')],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeTranslationMode(m)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  translationMode === m
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-[#5e3646] hover:text-[#3d1e2b]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {sections.length > 1 && (
            <select
              value={selectedSection}
              onChange={(e) => setSelectedSection(e.target.value)}
              className="rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-1 text-xs text-[#3d1e2b] max-w-[150px]"
            >
              <option value="__ALL__">{t('reader.webAllSections', { count: blocks.length })}</option>
              {sections.map((sec) => (
                <option key={sec} value={sec}>
                  {t('reader.webSectionOption', { sec })}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={translating}
            onClick={() =>
              onTranslateScope(
                selectedSection === '__ALL__' ? undefined : selectedSection,
                Boolean(translationItems && translationItems.length > 0),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 transition disabled:opacity-40 shadow-sm"
          >
            {translating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Languages className="h-3.5 w-3.5" />
            )}
            {translating
              ? t('reader.webTranslating')
              : translationItems && translationItems.length > 0
              ? t('reader.webRetranslate')
              : selectedSection === '__ALL__'
              ? t('reader.webTranslateAll')
              : t('reader.webTranslateSection')}
          </button>
        </div>
      </div>

      {/* Mode A: Bilingual Comparison Panel */}
      {translationMode === 'panel' && translationItems && translationItems.length > 0 && (
        <div className="salon-surface rounded-2xl border-sky-300/60 p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-sky-200/70 pb-2">
            <span className="text-xs font-semibold text-sky-800">
              🌐 {t('reader.webBilingualTitle', { lang: targetLanguage })}
            </span>
            <span className="text-[11px] text-[#7d5a68]">{t('reader.webBilingualTip')}</span>
          </div>
          <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
            {translationItems.map((it) => (
              <div
                key={it.block_id}
                className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-[#c59b48]/25 bg-white/90 p-3 text-xs leading-relaxed"
              >
                <div className="text-[#7d5a68] border-b md:border-b-0 md:border-r border-[#c59b48]/20 pb-2 md:pb-0 md:pr-3">
                  {it.original}
                </div>
                <div className="text-[#3d1e2b]">
                  <MarkdownMath content={it.translated} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Section-level Micro Rigor Bar */}
      {sections.length > 0 && (
        <div className="salon-surface rounded-2xl p-4 space-y-3">
          <div className="text-xs font-semibold text-[#881337]">
            🔍 {t('reader.webSectionAnalysisTitle')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sections.slice(0, 14).map((sec) => (
              <button
                key={sec}
                type="button"
                disabled={Boolean(streamingSec)}
                onClick={() => onAnalyzeSection(sec)}
                className="inline-flex items-center gap-1 rounded-xl border border-[#d6336c]/30 bg-[#fceef3] px-2.5 py-1 text-xs text-[#9d174d] hover:bg-rose-100 disabled:opacity-40 transition"
              >
                {streamingSec === sec ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Microscope className="h-3 w-3" />
                )}
                <span className="truncate max-w-[180px]">{sec}</span>
              </button>
            ))}
          </div>

          {Object.entries(microBySection).map(([sec, md]) =>
            md || streamingSec === sec ? (
              <div
                key={sec}
                className="rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] p-4 shadow-sm"
              >
                <div className="text-[11px] font-semibold text-[#d6336c] mb-2">
                  {t('reader.webDeepAnalysis', { sec })}
                </div>
                <MarkdownMath content={md || t('reader.webAnalyzingSec')} />
              </div>
            ) : null,
          )}
        </div>
      )}

      {/* Rich HTML Snapshot or Plaintext Blocks */}
      {snapshotHtml ? (
        <div
          ref={containerRef}
          onMouseUp={handleMouseUp}
          onClick={(e) => {
            const sel = window.getSelection()?.toString().trim() || ''
            if (sel.length >= 4) return
            const mark = (e.target as HTMLElement | null)?.closest('mark.nebula-mark') as HTMLElement | null
            if (!mark || !onClickHighlight) return
            const hlId = mark.dataset.highlightId || ''
            const quote = mark.dataset.quote || mark.textContent || ''
            const matched = highlights.find((h) => h.id === hlId) || { id: hlId, quote }
            const rect = mark.getBoundingClientRect()
            onClickHighlight(
              matched,
              Math.max(70, rect.top - 48),
              Math.min(window.innerWidth - 320, Math.max(20, rect.left)),
            )
          }}
          className="nebula-snapshot salon-surface rounded-3xl p-6 sm:p-8 select-text"
        />
      ) : (
        <div
          onMouseUp={handleMouseUp}
          className="salon-surface rounded-3xl p-6 space-y-3 select-text"
        >
          {blocks.map((blk) => {
            const trItem = translationMap[blk.id]
            const blkAnchors = graphAnchors.filter((a) => a.anchor_block_id === blk.id)
            return (
              <div key={blk.id} className="space-y-1">
                <p
                  className={
                    blk.block_type === 'heading'
                      ? 'font-serif-display text-base font-bold text-[#6e1f3a] pt-3'
                      : 'text-sm leading-7 text-[#3d1e2b]'
                  }
                >
                  {blk.content_md}
                </p>
                {translationMode === 'inline' && trItem && (
                  <div className="rounded-xl border-l-2 border-sky-500 bg-sky-50/90 px-3 py-1.5 text-xs leading-relaxed text-sky-950">
                    {trItem.translated}
                  </div>
                )}
                {blkAnchors.map((anc) => (
                  <div
                    key={anc.edge_id}
                    className="rounded-xl border border-amber-300/80 bg-[#fffaf0]/95 px-3 py-2 text-xs text-[#4e2d3b] flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5 flex-1 min-w-0">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#fceef3] border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-[#9d174d] mr-1.5">
                        <Link2 className="h-2.5 w-2.5" />
                        {t(`nebula.relations.${anc.relation_type}`)}
                      </span>
                      <span className="font-semibold text-[#3d1e2b]">《{anc.related_title}》</span>
                      <p className="text-[11px] text-[#5e3646]">{anc.explanation_md}</p>
                    </div>
                    <Link
                      to={`/papers/${anc.related_paper_id}`}
                      className="shrink-0 rounded-lg border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                    >
                      {t('reader.anchorsJump')}
                    </Link>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
