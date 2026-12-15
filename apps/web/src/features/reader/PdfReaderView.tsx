import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import * as pdfjsLib from 'pdfjs-dist'
import { TextLayer, setLayerDimensions } from 'pdfjs-dist'
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { Languages, Link2, Loader2, Microscope, ZoomIn, ZoomOut } from 'lucide-react'
import { apiDownloadBlob } from '../../api/client'
import { LanguagePicker } from '../../components/LanguagePicker'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
import { GraphAnchorItem } from '../nebula/types'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl

export interface NormalizedRect {
  x: number
  y: number
  w: number
  h: number
}

export interface PdfHighlightItem {
  id: string
  page: number
  rects: NormalizedRect[]
  quote: string
  layerType: string
}

export interface PdfTextSelectionPayload {
  text: string
  pageNumber: number
  rects: NormalizedRect[]
  top: number
  left: number
}

export interface TranslatedBlockItem {
  block_id: string
  block_type: string
  original: string
  translated: string
  norm_bbox: NormalizedRect | null
}

export type TranslationDisplayMode = 'off' | 'panel' | 'overlay'

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy
  pageNum: number
  scale: number
  highlights: PdfHighlightItem[]
  pageAnchors?: GraphAnchorItem[]
  microMd?: string
  isStreamingMicro: boolean
  translationItems?: TranslatedBlockItem[]
  translatingPage: boolean
  translationMode: TranslationDisplayMode
  onAnalyzePage: (pageNum: number) => void
  onTranslatePage: (pageNum: number, force?: boolean) => void
  onSelectText: (payload: PdfTextSelectionPayload) => void
  onClickHighlight: (item: PdfHighlightItem, top: number, left: number) => void
  registerPageRef: (pageNum: number, el: HTMLDivElement | null) => void
}

function PdfPageCanvas({
  pdfDoc,
  pageNum,
  scale,
  highlights,
  pageAnchors = [],
  microMd,
  isStreamingMicro,
  translationItems,
  translatingPage,
  translationMode,
  onAnalyzePage,
  onTranslatePage,
  onSelectText,
  onClickHighlight,
  registerPageRef,
}: PdfPageCanvasProps) {
  const t = useI18nStore((s) => s.t)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const textLayerRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(pageNum <= 2)
  const [dims, setDims] = useState<{ width: number; height: number }>({ width: 612, height: 792 })

  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
        }
      },
      { rootMargin: '500px 0px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let renderTask: pdfjsLib.RenderTask | null = null
    let textLayerObj: TextLayer | null = null

    async function renderPage() {
      const page = await pdfDoc.getPage(pageNum)
      if (cancelled) return

      const viewport = page.getViewport({ scale })
      setDims({ width: viewport.width, height: viewport.height })

      const canvas = canvasRef.current
      const textDiv = textLayerRef.current
      const wrap = wrapperRef.current
      if (!canvas || !textDiv || !wrap) return

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`

      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      renderTask = page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      })
      await renderTask.promise
      if (cancelled) return

      textDiv.innerHTML = ''
      wrap.style.setProperty('--total-scale-factor', String(scale))
      wrap.style.setProperty('--scale-factor', String(scale))
      setLayerDimensions(textDiv, viewport)

      textLayerObj = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: textDiv,
        viewport,
      })
      await textLayerObj.render()
    }

    renderPage().catch(() => {})

    return () => {
      cancelled = true
      try {
        renderTask?.cancel()
        textLayerObj?.cancel()
      } catch {
        // ignore cancel
      }
    }
  }, [pdfDoc, pageNum, scale, visible])

  const handleMouseUp = () => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() || ''
    if (text.length < 4 || !sel || sel.rangeCount === 0) return

    const range = sel.getRangeAt(0)
    const wrap = wrapperRef.current
    if (!wrap || !wrap.contains(range.commonAncestorContainer)) return

    const pageRect = wrap.getBoundingClientRect()
    if (pageRect.width <= 0 || pageRect.height <= 0) return

    const rawRects = Array.from(range.getClientRects())
    const normalized: NormalizedRect[] = []
    for (const r of rawRects) {
      if (r.width < 2 || r.height < 2) continue
      const nx = Math.max(0, (r.left - pageRect.left) / pageRect.width)
      const ny = Math.max(0, (r.top - pageRect.top) / pageRect.height)
      const nw = Math.min(1 - nx, r.width / pageRect.width)
      const nh = Math.min(1 - ny, r.height / pageRect.height)
      if (nw > 0.002 && nh > 0.002) {
        normalized.push({
          x: Number(nx.toFixed(4)),
          y: Number(ny.toFixed(4)),
          w: Number(nw.toFixed(4)),
          h: Number(nh.toFixed(4)),
        })
      }
    }

    const firstRect = range.getBoundingClientRect()
    onSelectText({
      text,
      pageNumber: pageNum,
      rects: normalized,
      top: Math.max(70, firstRect.top - 48),
      left: Math.min(window.innerWidth - 300, Math.max(20, firstRect.left)),
    })
  }

  return (
    <div ref={(el) => registerPageRef(pageNum, el)} className="space-y-3">
      {/* Per-page header with Translate & Micro AI actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <span className="font-serif-display text-xs font-semibold text-[#6e4556]">
          {t('reader.pdfPageLabel', { page: pageNum })}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onTranslatePage(pageNum, Boolean(translationItems))}
            disabled={translatingPage}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 transition disabled:opacity-40 shadow-sm"
          >
            {translatingPage ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Languages className="h-3 w-3" />
            )}
            {translationItems ? t('reader.pdfRetranslatePage') : t('reader.pdfTranslatePage')}
          </button>

          <button
            type="button"
            onClick={() => onAnalyzePage(pageNum)}
            disabled={isStreamingMicro}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#d6336c]/35 bg-[#fceef3] px-2.5 py-1 text-xs font-medium text-[#9d174d] hover:bg-rose-100 transition disabled:opacity-40 shadow-sm"
          >
            {isStreamingMicro ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Microscope className="h-3 w-3" />
            )}
            {microMd ? t('reader.pdfViewPageAnalysis') : t('reader.pdfAnalyzePage')}
          </button>
        </div>
      </div>

      {(microMd || isStreamingMicro) && (
        <div className="salon-surface rounded-2xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#d6336c] mb-2">
            {t('reader.pdfPageAnalysisTitle', { page: pageNum })}
          </div>
          <MarkdownMath content={microMd || t('reader.pdfPageAnalyzing')} />
        </div>
      )}

      {pageAnchors.length > 0 && (
        <div className="space-y-1.5">
          {pageAnchors.map((anc) => (
            <div
              key={anc.edge_id}
              className="rounded-2xl border border-amber-300/80 bg-[#fffaf0]/95 px-3.5 py-2.5 text-xs text-[#4e2d3b] flex flex-wrap items-center justify-between gap-2 shadow-2xs"
            >
              <div className="space-y-0.5 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#fceef3] border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-[#9d174d]">
                    <Link2 className="h-2.5 w-2.5" />
                    {t(`nebula.relations.${anc.relation_type}`)}
                  </span>
                  <span className="font-semibold text-[#3d1e2b]">《{anc.related_title}》</span>
                </div>
                {anc.block_excerpt && (
                  <div className="text-[10px] text-[#7d5a68] italic truncate">
                    “{anc.block_excerpt}”
                  </div>
                )}
                <p className="text-[11px] text-[#5e3646] leading-snug">{anc.explanation_md}</p>
              </div>
              <Link
                to={`/papers/${anc.related_paper_id}`}
                className="shrink-0 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
              >
                {t('reader.anchorsJump')}
              </Link>
            </div>
          ))}
        </div>
      )}

      {/* PDF Canvas + TextLayer + Highlight Overlay + Optional In-Place Translation Overlay */}
      <div className="overflow-x-auto flex justify-center">
        <div
          ref={wrapperRef}
          onMouseUp={handleMouseUp}
          style={{ width: dims.width, height: dims.height }}
          className="relative bg-white rounded-xl shadow-xl shadow-rose-900/10 ring-1 ring-[#c59b48]/35 overflow-hidden select-text shrink-0"
        >
          <canvas ref={canvasRef} className="block" />

          {/* Persistent Highlight Overlay */}
          <div className="pointer-events-none absolute inset-0 z-[1]">
            {highlights.map((hl) =>
              hl.rects.map((rect, idx) => (
                <div
                  key={`${hl.id}_${idx}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    const sel = window.getSelection()?.toString().trim() || ''
                    if (sel.length >= 4) return
                    const top = Math.max(70, e.clientY - 48)
                    const left = Math.min(window.innerWidth - 320, Math.max(20, e.clientX - 40))
                    onClickHighlight(hl, top, left)
                  }}
                  title={hl.quote}
                  style={{
                    left: `${rect.x * 100}%`,
                    top: `${rect.y * 100}%`,
                    width: `${rect.w * 100}%`,
                    height: `${rect.h * 100}%`,
                  }}
                  className={`pointer-events-auto absolute cursor-pointer rounded-[2px] transition ${
                    hl.layerType === 'qa_note'
                      ? 'bg-rose-400/25 border-b-2 border-rose-500/70 hover:bg-rose-400/40'
                      : 'bg-amber-300/35 border-b-2 border-[#c59b48]/80 hover:bg-amber-300/50'
                  }`}
                />
              )),
            )}
          </div>

          <div ref={textLayerRef} className="textLayer" />

          {/* Mode B: In-Place Bilingual Overlay */}
          {translationMode === 'overlay' && translationItems && translationItems.length > 0 && (
            <div className="absolute inset-0 z-[4] pointer-events-none">
              {translationItems.map((it) => {
                if (!it.norm_bbox || it.block_type === 'equation') return null
                return (
                  <div
                    key={it.block_id}
                    title={`${t('reader.pdfOriginalPrefix')}${it.original}`}
                    style={{
                      left: `${it.norm_bbox.x * 100}%`,
                      top: `${it.norm_bbox.y * 100}%`,
                      width: `${it.norm_bbox.w * 100}%`,
                      minHeight: `${it.norm_bbox.h * 100}%`,
                    }}
                    className="pointer-events-auto absolute overflow-y-auto rounded-md bg-[#fffcf9]/95 border border-sky-400/60 px-2 py-1 text-[11px] leading-snug text-[#3d1e2b] shadow-lg backdrop-blur-sm hover:opacity-20 transition-opacity"
                  >
                    {it.translated}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Mode A: Side-by-Side / Below Bilingual Panel */}
      {translationMode === 'panel' && translationItems && translationItems.length > 0 && (
        <div className="salon-surface rounded-2xl border-sky-300/60 p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-sky-200/70 pb-2">
            <span className="text-xs font-semibold text-sky-800">
              🌐 {t('reader.pdfBilingualPanelTitle', { page: pageNum })}
            </span>
            <span className="text-[11px] text-[#7d5a68]">{t('reader.pdfBilingualPanelTip')}</span>
          </div>
          <div className="space-y-3">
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
    </div>
  )
}

interface PdfReaderViewProps {
  paperId: string
  highlights: PdfHighlightItem[]
  graphAnchors?: GraphAnchorItem[]
  microByPage: Record<string, string>
  streamingPageKey: string | null
  translationsByPage: Record<number, TranslatedBlockItem[]>
  translatingPageNum: number | null
  translationMode: TranslationDisplayMode
  targetLanguage: string
  onChangeTranslationMode: (mode: TranslationDisplayMode) => void
  onChangeTargetLanguage: (lang: string) => void
  onTranslatePage: (pageNum: number, force?: boolean) => void
  scrollToPageRequest: { page: number; seq: number } | null
  onAnalyzePage: (pageNum: number) => void
  onSelectText: (payload: PdfTextSelectionPayload) => void
  onClickHighlight: (item: PdfHighlightItem, top: number, left: number) => void
}

export function PdfReaderView({
  paperId,
  highlights,
  graphAnchors = [],
  microByPage,
  streamingPageKey,
  translationsByPage,
  translatingPageNum,
  translationMode,
  targetLanguage,
  onChangeTranslationMode,
  onChangeTargetLanguage,
  onTranslatePage,
  scrollToPageRequest,
  onAnalyzePage,
  onSelectText,
  onClickHighlight,
}: PdfReaderViewProps) {
  const t = useI18nStore((s) => s.t)
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [scale, setScale] = useState(1.15)
  const [jumpInput, setJumpInput] = useState('1')
  const [loading, setLoading] = useState(true)
  const [errMsg, setErrMsg] = useState('')
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({})

  useEffect(() => {
    let cancelled = false
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null

    async function loadPdf() {
      setLoading(true)
      setErrMsg('')
      try {
        const blob = await apiDownloadBlob(`/api/v1/papers/${paperId}/pdf`)
        const buf = await blob.arrayBuffer()
        loadingTask = pdfjsLib.getDocument({ data: buf })
        const loadedDoc = await loadingTask.promise
        if (!cancelled) {
          setPdfDoc(loadedDoc)
          setNumPages(loadedDoc.numPages)
        }
      } catch (err) {
        if (!cancelled) {
          setErrMsg(err instanceof Error ? err.message : t('reader.pdfLoadError'))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadPdf()
    return () => {
      cancelled = true
      loadingTask?.destroy()
    }
  }, [paperId])

  useEffect(() => {
    if (!scrollToPageRequest) return
    const target = pageRefs.current[scrollToPageRequest.page]
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [scrollToPageRequest])

  const jumpToPage = (p: number) => {
    const clamped = Math.max(1, Math.min(numPages, p))
    setJumpInput(String(clamped))
    pageRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  if (loading) {
    return (
      <div className="salon-surface rounded-2xl py-16 text-center space-y-2">
        <Loader2 className="h-7 w-7 animate-spin text-[#d6336c] mx-auto" />
        <p className="text-xs text-[#6e4556]">{t('reader.pdfLoadingCanvas')}</p>
      </div>
    )
  }

  if (errMsg || !pdfDoc) {
    return (
      <div className="rounded-2xl border border-rose-300 bg-rose-50 p-6 text-xs text-rose-800">
        {errMsg || t('reader.pdfLoadError')}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="sticky top-4 z-20 flex flex-col gap-2 salon-surface rounded-2xl px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[#7d5a68] mr-1">{t('reader.pdfTranslateMode')}</span>
            {(
              [
                ['off', t('reader.pdfModeOriginal')],
                ['panel', t('reader.pdfModePanel')],
                ['overlay', t('reader.pdfModeOverlay')],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeTranslationMode(m)}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  translationMode === m
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'border border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-sky-50'
                }`}
              >
                {label}
              </button>
            ))}

            <LanguagePicker value={targetLanguage} onChange={onChangeTargetLanguage} />
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.75, Number((s - 0.15).toFixed(2))))}
              className="rounded-lg border border-[#c59b48]/30 bg-white p-1.5 text-[#5e3646] hover:bg-rose-50"
              title={t('reader.pdfZoomOut')}
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-11 text-center text-[#4e2d3b] font-medium">{Math.round(scale * 100)}%</span>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))}
              className="rounded-lg border border-[#c59b48]/30 bg-white p-1.5 text-[#5e3646] hover:bg-rose-50"
              title={t('reader.pdfZoomIn')}
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>

            <div className="ml-1 flex items-center gap-1.5 border-l border-[#c59b48]/30 pl-2.5">
              <input
                type="number"
                min={1}
                max={numPages}
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && jumpToPage(Number(jumpInput) || 1)}
                className="w-12 rounded-lg border border-[#c59b48]/35 bg-white px-2 py-1 text-center text-xs text-[#3d1e2b]"
              />
              <span className="text-[#7d5a68]">{t('reader.pdfPagesTotal', { total: numPages })}</span>
              <button
                type="button"
                onClick={() => jumpToPage(Number(jumpInput) || 1)}
                className="rounded-lg bg-[#fceef3] border border-rose-200 px-2 py-1 text-[#881337] font-medium hover:bg-rose-100"
              >
                {t('reader.pdfJump')}
              </button>
            </div>
          </div>
        </div>

        <div className="text-[11px] text-[#7d5a68]">
          {t('reader.pdfToolbarTip')}
        </div>
      </div>

      {/* Pages */}
      <div className="space-y-8">
        {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => {
          const key = `page:${pageNum}`
          return (
            <PdfPageCanvas
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNum={pageNum}
              scale={scale}
              highlights={highlights.filter((h) => h.page === pageNum)}
              pageAnchors={graphAnchors.filter((a) => a.page_number === pageNum)}
              microMd={microByPage[key]}
              isStreamingMicro={streamingPageKey === key}
              translationItems={translationsByPage[pageNum]}
              translatingPage={translatingPageNum === pageNum}
              translationMode={translationMode}
              onAnalyzePage={onAnalyzePage}
              onTranslatePage={onTranslatePage}
              onSelectText={onSelectText}
              onClickHighlight={onClickHighlight}
              registerPageRef={(p, el) => {
                pageRefs.current[p] = el
              }}
            />
          )
        })}
      </div>
    </div>
  )
}
