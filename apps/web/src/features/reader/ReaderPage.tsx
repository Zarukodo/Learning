import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  Anchor,
  ArrowLeft,
  Bookmark,
  Check,
  FlaskConical,
  HelpCircle,
  Layers,
  Lightbulb,
  Loader2,
  MapPin,
  MessageSquarePlus,
  Microscope,
  Play,
  RefreshCw,
  ScanSearch,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { apiFetch, streamSsePost } from '../../api/client'
import { MarkdownMath } from '../../components/MarkdownMath'
import { MermaidDiagram } from '../../components/MermaidDiagram'
import { useAuthStore } from '../../stores/authStore'
import { useI18nStore } from '../../stores/i18nStore'
import { useNebulaStore } from '../../stores/nebulaStore'
import { useSpatialStore } from '../../stores/spatialStore'
import { GraphAnchorItem } from '../nebula/types'
import {
  NormalizedRect,
  PdfHighlightItem,
  PdfReaderView,
  TranslatedBlockItem,
  TranslationDisplayMode,
} from './PdfReaderView'
import {
  VideoTranscriptView,
  VideoTranslationMode,
} from './VideoTranscriptView'
import {
  WebSnapshotReaderView,
  WebTranslationMode,
} from './WebSnapshotReaderView'

interface PaperBlock {
  id: string
  block_index: number
  block_type: string
  section_path: string
  page_number: number
  bbox: { start_sec?: number; end_sec?: number } | null
  content_md: string
  latex_raw: string | null
}

interface PaperArtifact {
  id: string
  layer_type: string
  target_block_id: string | null
  section_key: string | null
  content_json: Record<string, any> | null
  content_md: string
  model_used: string
  created_at: string
}

interface PaperDetail {
  id: string
  source_type: string
  external_id: string | null
  source_url: string | null
  has_pdf: boolean
  reader_snapshot_html: string | null
  title: string
  authors: string[]
  abstract: string
  primary_discipline: string
  lifecycle_stage: 'stardust' | 'star' | 'transformed'
  parse_status: 'pending' | 'processing' | 'ready' | 'failed'
  parse_error: string | null
  blocks: PaperBlock[]
  artifacts: PaperArtifact[]
  graph_anchors?: GraphAnchorItem[]
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

interface SelectionBubbleState {
  text: string
  blockId: string | null
  pdfHighlight?: { page: number; rects: NormalizedRect[] }
  startSec?: number
  matchingNoteId?: string
  top: number
  left: number
}

function normalizeHighlightText(s: string): string {
  return s.replace(/^>\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function rectsIntersect(a: NormalizedRect, b: NormalizedRect): boolean {
  const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return xOverlap > 0.002 && yOverlap > 0.002
}

export function ReaderPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const { locale, t } = useI18nStore()
  const readerAnchorGuideDismissed = useNebulaStore((s) => s.readerAnchorGuideDismissed)
  const markReaderAnchorGuideDismissed = useNebulaStore((s) => s.markReaderAnchorGuideDismissed)
  const [anchorGuideOpen, setAnchorGuideOpen] = useState(() => !readerAnchorGuideDismissed)

  const [paper, setPaper] = useState<PaperDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [focusLayer, setFocusLayer] = useState<'macro' | 'anchors' | 'micro'>('macro')
  const [error, setError] = useState('')

  // Macro & Anchors state
  const [macroArtifact, setMacroArtifact] = useState<PaperArtifact | null>(null)
  const [macroLoading, setMacroLoading] = useState(false)
  const [anchorArtifact, setAnchorArtifact] = useState<PaperArtifact | null>(null)
  const [anchorLoading, setAnchorLoading] = useState(false)
  const [graphAnchors, setGraphAnchors] = useState<GraphAnchorItem[]>([])
  const [deepScanLoading, setDeepScanLoading] = useState(false)
  const [deepScanNote, setDeepScanNote] = useState('')
  const autoScanAttemptedRef = useRef<Record<string, boolean>>({})
  const [savedInsightIdxMap, setSavedInsightIdxMap] = useState<Record<number, boolean>>({})

  // Micro per-section or per-page streaming cache
  const [microCache, setMicroCache] = useState<Record<string, string>>({})
  const [microStreamingKey, setMicroStreamingKey] = useState<string | null>(null)

  // Universal Multi-Language Translation state (keyed by cache_key)
  const [translationsByKey, setTranslationsByKey] = useState<Record<string, TranslatedBlockItem[]>>({})
  const [translatingPageNum, setTranslatingPageNum] = useState<number | null>(null)
  const [translatingScope, setTranslatingScope] = useState(false)
  const [translationMode, setTranslationMode] = useState<TranslationDisplayMode>('off')
  const [webTranslationMode, setWebTranslationMode] = useState<WebTranslationMode>('off')
  const [videoTranslationMode, setVideoTranslationMode] = useState<VideoTranslationMode>('off')
  const [activeWebScopeKey, setActiveWebScopeKey] = useState<string>('')
  const [targetLanguage, setTargetLanguage] = useState(locale === 'en' ? 'English' : '繁體中文')

  // Selection bubble & Analogy Chat
  const [selectionBubble, setSelectionBubble] = useState<SelectionBubbleState | null>(null)
  const selectionBubbleRef = useRef<HTMLDivElement | null>(null)
  const [activeQuote, setActiveQuote] = useState('')
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null)
  const [activeNoteMeta, setActiveNoteMeta] = useState<Record<string, any> | null>(null)
  const [questionInput, setQuestionInput] = useState('')
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([])
  const [chatStreaming, setChatStreaming] = useState(false)

  // Jump-to-anchor requests for PDF / Web / Video
  const [pdfJumpReq, setPdfJumpReq] = useState<{ page: number; seq: number } | null>(null)
  const [webJumpReq, setWebJumpReq] = useState<{ quote: string; seq: number } | null>(null)
  const [videoSeekReq, setVideoSeekReq] = useState<{ sec: number; seq: number } | null>(null)

  const loadPaper = async () => {
    if (!id) return
    setLoading(true)
    try {
      const data = await apiFetch<PaperDetail>(`/api/v1/papers/${id}`)
      setPaper(data)

      const macro = data.artifacts.find((a) => a.layer_type === 'macro_overview') || null
      setMacroArtifact(macro)

      const anchors = data.artifacts.find((a) => a.layer_type === 'memory_anchors') || null
      setAnchorArtifact(anchors)
      setGraphAnchors(data.graph_anchors || [])

      const microMap: Record<string, string> = {}
      const transMap: Record<string, TranslatedBlockItem[]> = {}
      for (const a of data.artifacts) {
        if (a.layer_type === 'micro_section' && a.section_key) {
          microMap[a.section_key] = a.content_md
        } else if (a.layer_type === 'page_translation' && a.section_key) {
          transMap[a.section_key] = a.content_json?.items || []
        }
      }
      setMicroCache(microMap)
      setTranslationsByKey(transMap)

      if (data.parse_status === 'ready' && !macro) {
        triggerMacro(false, data.id)
      }
      const alreadyDeepScanned = Boolean(anchors?.content_json?.deep_scanned)
      if (
        data.parse_status === 'ready' &&
        !alreadyDeepScanned &&
        !(data.graph_anchors && data.graph_anchors.length > 0) &&
        !autoScanAttemptedRef.current[data.id]
      ) {
        autoScanAttemptedRef.current[data.id] = true
        void apiFetch<{ anchors: GraphAnchorItem[]; note?: string }>(
          `/api/v1/papers/${data.id}/anchors/deep-scan?auto=true&force=false`,
          { method: 'POST' },
        )
          .then((res) => {
            if (res.anchors && res.anchors.length > 0) {
              setGraphAnchors(res.anchors)
            }
            if (res.note) {
              setDeepScanNote(res.note)
            }
          })
          .catch(() => {})
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.loadContentError'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPaper()
  }, [id])

  // Dismiss floating selection bubble when clicking outside or pressing Escape
  useEffect(() => {
    if (!selectionBubble) return

    const handleMouseDownOutside = (e: MouseEvent) => {
      if (selectionBubbleRef.current?.contains(e.target as Node)) return
      setSelectionBubble(null)
      if (e.button === 0 && !e.shiftKey) {
        window.getSelection()?.removeAllRanges()
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectionBubble(null)
      }
    }

    document.addEventListener('mousedown', handleMouseDownOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDownOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [Boolean(selectionBubble)])

  // Poll while background import is processing
  useEffect(() => {
    if (!paper || (paper.parse_status !== 'processing' && paper.parse_status !== 'pending')) {
      return
    }
    const timer = setInterval(async () => {
      try {
        const latest = await apiFetch<PaperDetail>(`/api/v1/papers/${paper.id}`)
        if (latest.parse_status !== paper.parse_status) {
          setPaper(latest)
          void useSpatialStore.getState().refreshShelves()
          if (latest.parse_status === 'ready') {
            const hasMacro = latest.artifacts.some((a) => a.layer_type === 'macro_overview')
            if (!hasMacro) {
              triggerMacro(false, latest.id)
            }
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 1500)
    return () => clearInterval(timer)
  }, [paper?.id, paper?.parse_status])

  // Dwell heartbeat event every 30s for Phase 2 taste tracking
  useEffect(() => {
    if (!id) return
    apiFetch('/api/v1/events', {
      method: 'POST',
      body: JSON.stringify({
        events: [{ paper_id: id, event_type: 'open_paper', payload: {} }],
      }),
    }).catch(() => {})

    const timer = setInterval(() => {
      apiFetch('/api/v1/events', {
        method: 'POST',
        body: JSON.stringify({
          events: [
            {
              paper_id: id,
              event_type: 'dwell_heartbeat',
              payload: { seconds: 30, layer: focusLayer },
            },
          ],
        }),
      }).catch(() => {})
    }, 30000)
    return () => clearInterval(timer)
  }, [id, focusLayer])

  const triggerMacro = async (force = false, targetId = id) => {
    if (!targetId) return
    setMacroLoading(true)
    setError('')
    try {
      const art = await apiFetch<PaperArtifact>(
        `/api/v1/papers/${targetId}/macro?force=${force}`,
        { method: 'POST' },
      )
      setMacroArtifact(art)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.macroError'))
    } finally {
      setMacroLoading(false)
    }
  }

  const triggerAnchors = async () => {
    if (!id) return
    setAnchorLoading(true)
    setError('')
    try {
      const art = await apiFetch<PaperArtifact>(`/api/v1/papers/${id}/anchors`, {
        method: 'POST',
      })
      setAnchorArtifact(art)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.anchorsError'))
    } finally {
      setAnchorLoading(false)
    }
  }

  const triggerDeepScan = async (force = true) => {
    if (!id) return
    setDeepScanLoading(true)
    setError('')
    try {
      const res = await apiFetch<{ anchors: GraphAnchorItem[]; note: string }>(
        `/api/v1/papers/${id}/anchors/deep-scan?force=${force}`,
        { method: 'POST' },
      )
      setGraphAnchors(res.anchors || [])
      setDeepScanNote(res.note || '')
      const refreshed = await apiFetch<PaperDetail>(`/api/v1/papers/${id}`)
      setPaper(refreshed)
      const anchors = refreshed.artifacts.find((a) => a.layer_type === 'memory_anchors') || null
      setAnchorArtifact(anchors)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.anchorsError'))
    } finally {
      setDeepScanLoading(false)
    }
  }

  const handleJumpToGraphAnchor = (anc: GraphAnchorItem) => {
    setFocusLayer('micro')
    if (paper?.has_pdf && anc.page_number) {
      setPdfJumpReq({ page: anc.page_number, seq: Date.now() })
    } else if (anc.block_excerpt) {
      setWebJumpReq({ quote: anc.block_excerpt, seq: Date.now() })
    }
  }

  const saveReplyAsInsightCard = async (replyMd: string, msgIdx: number) => {
    if (!paper) return
    const titleSnippet = activeQuote
      ? `${paper.title.slice(0, 26)}：${activeQuote.slice(0, 24)}`
      : `${paper.title.slice(0, 36)} — ${t('reader.insightTitleSuffix')}`
    try {
      await apiFetch('/api/v1/insights', {
        method: 'POST',
        body: JSON.stringify({
          title: titleSnippet,
          card_type: 'reading_insight',
          content_md: activeQuote ? `> ${activeQuote}\n\n${replyMd}` : replyMd,
          content_json: {
            quote: activeQuote || null,
            block_id: activeBlockId,
          },
          source_paper_ids: [paper.id],
        }),
      })
      setSavedInsightIdxMap((prev) => ({ ...prev, [msgIdx]: true }))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    }
  }

  const switchLayer = (layer: 'macro' | 'anchors' | 'micro') => {
    setFocusLayer(layer)
    setSelectionBubble(null)
    if (layer === 'anchors' && !anchorArtifact && !anchorLoading) {
      triggerAnchors()
    }
    if (id) {
      apiFetch('/api/v1/events', {
        method: 'POST',
        body: JSON.stringify({
          events: [{ paper_id: id, event_type: 'switch_layer', payload: { layer } }],
        }),
      }).catch(() => {})
    }
  }

  const handleLifecycleChange = async (stage: 'stardust' | 'star' | 'transformed') => {
    if (!paper) return
    await apiFetch(`/api/v1/papers/${paper.id}/lifecycle`, {
      method: 'PATCH',
      body: JSON.stringify({ lifecycle_stage: stage }),
    })
    setPaper({ ...paper, lifecycle_stage: stage })
    void useSpatialStore.getState().refreshShelves()
  }

  const streamMicro = async (params: { sectionKey?: string; pageNumber?: number }) => {
    if (!id) return
    const key =
      params.pageNumber !== undefined ? `page:${params.pageNumber}` : params.sectionKey || 'Body'
    setMicroStreamingKey(key)
    setMicroCache((prev) => ({ ...prev, [key]: '' }))
    setError('')
    const qs =
      params.pageNumber !== undefined
        ? `page_number=${params.pageNumber}`
        : `section_key=${encodeURIComponent(params.sectionKey || 'Body')}`

    try {
      await streamSsePost(`/api/v1/papers/${id}/micro?${qs}`, {}, (delta) => {
        setMicroCache((prev) => ({
          ...prev,
          [key]: (prev[key] || '') + delta,
        }))
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.microError'))
    } finally {
      setMicroStreamingKey(null)
    }
  }

  const handleTranslatePage = async (pageNum: number, force = false) => {
    if (!id) return
    setTranslatingPageNum(pageNum)
    setError('')
    try {
      const art = await apiFetch<PaperArtifact>(
        `/api/v1/papers/${id}/translate?page_number=${pageNum}&target_language=${encodeURIComponent(targetLanguage)}&force=${force}`,
        { method: 'POST' },
      )
      const items: TranslatedBlockItem[] = art.content_json?.items || []
      const key = art.section_key || `page:${pageNum}:${targetLanguage}`
      setTranslationsByKey((prev) => ({ ...prev, [key]: items }))
      if (translationMode === 'off') {
        setTranslationMode('panel')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.translatePageError'))
    } finally {
      setTranslatingPageNum(null)
    }
  }

  const handleTranslateWebOrVideo = async (
    kind: 'web' | 'video',
    sectionKey?: string,
    force = false,
  ) => {
    if (!id) return
    setTranslatingScope(true)
    setError('')
    const qs = sectionKey
      ? `section_key=${encodeURIComponent(sectionKey)}&target_language=${encodeURIComponent(targetLanguage)}&force=${force}`
      : `target_language=${encodeURIComponent(targetLanguage)}&force=${force}`
    try {
      const art = await apiFetch<PaperArtifact>(`/api/v1/papers/${id}/translate?${qs}`, {
        method: 'POST',
      })
      const items: TranslatedBlockItem[] = art.content_json?.items || []
      const key =
        art.section_key ||
        (sectionKey ? `sec:${sectionKey}:${targetLanguage}` : `all:${targetLanguage}`)
      setTranslationsByKey((prev) => ({ ...prev, [key]: items }))
      setActiveWebScopeKey(key)
      if (kind === 'web' && webTranslationMode === 'off') {
        setWebTranslationMode('inline')
      } else if (kind === 'video' && videoTranslationMode === 'off') {
        setVideoTranslationMode('bilingual')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.translateError'))
    } finally {
      setTranslatingScope(false)
    }
  }

  const askWithQuote = async (
    quote: string,
    blockId: string | null,
    question: string,
    noteMeta: Record<string, any> | null = null,
  ) => {
    if (!id) return
    setActiveQuote(quote)
    setActiveBlockId(blockId)
    setActiveNoteMeta(noteMeta)
    setSelectionBubble(null)

    const nextHistory: ChatMessage[] = [...chatHistory, { role: 'user', content: question }]
    setChatHistory([...nextHistory, { role: 'assistant', content: '' }])
    setChatStreaming(true)

    try {
      await streamSsePost(
        `/api/v1/papers/${id}/ask`,
        {
          selected_text: quote,
          question,
          block_id: blockId,
          history: chatHistory,
        },
        (delta) => {
          setChatHistory((curr) => {
            const copy = [...curr]
            const last = copy[copy.length - 1]
            if (last && last.role === 'assistant') {
              copy[copy.length - 1] = { ...last, content: last.content + delta }
            }
            return copy
          })
        },
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('reader.askError')
      setChatHistory((curr) => {
        const copy = [...curr]
        copy[copy.length - 1] = { role: 'assistant', content: `⚠️ ${msg}` }
        return copy
      })
    } finally {
      setChatStreaming(false)
    }
  }

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!questionInput.trim() || chatStreaming) return
    const q = questionInput.trim()
    setQuestionInput('')
    const quoteToUse = activeQuote || paper?.abstract || paper?.title || ''
    askWithQuote(quoteToUse, activeBlockId, q, activeNoteMeta)
  }

  const saveNote = async (
    layerType: 'user_highlight' | 'qa_note',
    contentMd: string,
    blockId: string | null,
    contentJson: Record<string, any> | null = null,
  ) => {
    if (!id) return
    const saved = await apiFetch<PaperArtifact>(`/api/v1/papers/${id}/notes`, {
      method: 'POST',
      body: JSON.stringify({
        layer_type: layerType,
        target_block_id: blockId,
        content_md: contentMd,
        content_json: contentJson,
      }),
    })
    setPaper((prev) => (prev ? { ...prev, artifacts: [...prev.artifacts, saved] } : prev))
    setSelectionBubble(null)
  }

  const deleteNote = async (noteId: string) => {
    if (!id) return
    await apiFetch(`/api/v1/papers/${id}/notes/${noteId}`, { method: 'DELETE' })
    setPaper((prev) =>
      prev ? { ...prev, artifacts: prev.artifacts.filter((a) => a.id !== noteId) } : prev,
    )
  }

  const pdfHighlights = useMemo<PdfHighlightItem[]>(() => {
    if (!paper) return []
    const items: PdfHighlightItem[] = []
    for (const a of paper.artifacts) {
      if (
        (a.layer_type === 'user_highlight' || a.layer_type === 'qa_note') &&
        a.content_json?.pdf_highlight?.rects?.length
      ) {
        items.push({
          id: a.id,
          page: a.content_json.pdf_highlight.page,
          rects: a.content_json.pdf_highlight.rects,
          quote: a.content_json.quote || a.content_md,
          layerType: a.layer_type,
        })
      }
    }
    return items
  }, [paper])

  const webHighlights = useMemo(() => {
    if (!paper) return []
    return paper.artifacts
      .filter((a) => a.layer_type === 'user_highlight' || (a.layer_type === 'qa_note' && a.content_json?.quote))
      .map((a) => ({
        id: a.id,
        quote: a.content_json?.quote || a.content_md,
      }))
  }, [paper])

  const matchingHighlight = useMemo(() => {
    if (!selectionBubble || !paper) return null
    const userHighlights = paper.artifacts.filter((a) => a.layer_type === 'user_highlight')
    if (selectionBubble.matchingNoteId) {
      const byId = userHighlights.find((a) => a.id === selectionBubble.matchingNoteId)
      if (byId) return byId
    }
    if (selectionBubble.pdfHighlight) {
      const { page, rects } = selectionBubble.pdfHighlight
      return (
        userHighlights.find((a) => {
          const hl = a.content_json?.pdf_highlight
          if (!hl || hl.page !== page || !Array.isArray(hl.rects)) return false
          return rects.some((r) => hl.rects.some((hr: NormalizedRect) => rectsIntersect(r, hr)))
        }) || null
      )
    }
    const selNorm = normalizeHighlightText(selectionBubble.text)
    if (!selNorm) return null
    return (
      userHighlights.find((a) => {
        const qNorm = normalizeHighlightText(a.content_json?.quote || a.content_md || '')
        if (!qNorm) return false
        if (qNorm === selNorm) return true
        return (
          (selNorm.length >= 6 && qNorm.includes(selNorm)) ||
          (qNorm.length >= 6 && selNorm.includes(qNorm))
        )
      }) || null
    )
  }, [selectionBubble, paper])

  const pdfTranslationsForCurrentLang = useMemo(() => {
    const out: Record<number, TranslatedBlockItem[]> = {}
    const suffix = `:${targetLanguage}`
    for (const [k, items] of Object.entries(translationsByKey)) {
      if (k.startsWith('page:') && k.endsWith(suffix)) {
        const pageStr = k.slice('page:'.length, k.length - suffix.length)
        const p = Number(pageStr)
        if (!Number.isNaN(p)) out[p] = items
      }
    }
    return out
  }, [translationsByKey, targetLanguage])

  const activeAllOrScopeTranslations = useMemo(() => {
    const allKey = `all:${targetLanguage}`
    if (translationsByKey[allKey]) return translationsByKey[allKey]
    if (activeWebScopeKey && activeWebScopeKey.endsWith(`:${targetLanguage}`) && translationsByKey[activeWebScopeKey]) {
      return translationsByKey[activeWebScopeKey]
    }
    // Check if any section translation matches current targetLanguage
    const matched = Object.entries(translationsByKey).find(
      ([k]) => k.startsWith('sec:') && k.endsWith(`:${targetLanguage}`),
    )
    return matched ? matched[1] : null
  }, [translationsByKey, targetLanguage, activeWebScopeKey])

  if (loading) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="salon-surface rounded-2xl p-8 text-center text-sm text-[#5e3646]">{t('reader.loadingDoc')}</div>
      </div>
    )
  }
  if (!paper) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="salon-surface rounded-2xl p-8 text-center text-sm text-[#be185d]">{error || t('reader.notFound')}</div>
      </div>
    )
  }

  if (paper.parse_status === 'processing' || paper.parse_status === 'pending') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-20">
        <div className="salon-surface rounded-3xl p-10 text-center space-y-6">
          <div className="relative mx-auto h-20 w-20 flex items-center justify-center">
            <div className="absolute inset-0 rounded-full border-2 border-rose-300/60 animate-ping" />
            <div className="absolute inset-2 rounded-full border-2 border-t-[#d6336c] border-r-[#c59b48] border-b-transparent border-l-transparent animate-spin" />
            <Sparkles className="h-7 w-7 text-[#d6336c] animate-pulse" />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#fceef3] border border-rose-200 px-3 py-1 text-xs font-medium text-[#9d174d]">
              {t('reader.parsingBadge')}
            </div>
            <h2 className="font-serif-display text-xl font-bold text-[#3d1e2b]">{paper.title}</h2>
            {paper.source_url && (
              <p className="text-xs text-[#7d5a68] truncate max-w-md mx-auto">{paper.source_url}</p>
            )}
          </div>

          <div className="mx-auto max-w-md space-y-2 text-left text-xs text-[#5e3646] rounded-2xl border border-[#c59b48]/30 bg-white/85 p-4">
            <div className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600 shrink-0" />
              <span>{t('reader.parsingStep1')}</span>
            </div>
            <div className="flex items-center gap-2 text-[#7d5a68]">
              <span className="h-3.5 w-3.5 inline-flex items-center justify-center text-[#c59b48]">○</span>
              <span>{t('reader.parsingStep2')}</span>
            </div>
            <div className="flex items-center gap-2 text-[#7d5a68]">
              <span className="h-3.5 w-3.5 inline-flex items-center justify-center text-[#c59b48]">○</span>
              <span>{t('reader.parsingStep3', { domain: user?.familiar_domains?.[0] || t('reader.yourFamiliarDomain') })}</span>
            </div>
          </div>

          <Link
            to="/library"
            className="inline-flex items-center gap-1.5 text-xs text-[#7d5a68] hover:text-[#d6336c]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {t('reader.backWhileParsing')}
          </Link>
        </div>
      </div>
    )
  }

  if (paper.parse_status === 'failed') {
    return (
      <div className="mx-auto max-w-xl px-4 py-20">
        <div className="salon-surface rounded-3xl p-8 space-y-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b]">{t('reader.failedTitle')}</h2>
              <p className="text-xs text-[#7d5a68] break-all">{paper.source_url}</p>
            </div>
          </div>

          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 leading-relaxed">
            {paper.parse_error || t('reader.failedFallbackError')}
          </div>

          <div className="flex flex-wrap gap-3 justify-end pt-2">
            <Link
              to="/library"
              className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
            >
              {t('reader.backToLibrary')}
            </Link>
            <button
              type="button"
              onClick={async () => {
                await apiFetch(`/api/v1/papers/${paper.id}`, { method: 'DELETE' })
                navigate('/library')
              }}
              className="rounded-xl bg-[#d6336c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#be185d]"
            >
              {t('reader.deleteAndRetry')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const macroJson = macroArtifact?.content_json || {}
  const savedNotes = paper.artifacts.filter(
    (a) => a.layer_type === 'qa_note' || a.layer_type === 'user_highlight',
  )
  const isVideo = paper.source_type === 'youtube' || paper.source_type === 'bilibili'

  const handleJumpToNoteSource = (n: PaperArtifact) => {
    setFocusLayer('micro')
    if (n.content_json?.pdf_highlight?.page) {
      setPdfJumpReq({ page: n.content_json.pdf_highlight.page, seq: Date.now() })
    } else if (typeof n.content_json?.start_sec === 'number') {
      setVideoSeekReq({ sec: n.content_json.start_sec, seq: Date.now() })
    } else if (n.content_json?.quote || n.content_md) {
      setWebJumpReq({
        quote: (n.content_json?.quote || n.content_md).replace(/^>\s*/, ''),
        seq: Date.now(),
      })
    }
  }

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5">
      {/* Top Paper Bar */}
      <div className="mb-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 salon-surface rounded-3xl px-5 py-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-3 text-xs text-[#7d5a68]">
            <Link to="/library" className="inline-flex items-center gap-1 hover:text-[#d6336c] font-medium">
              <ArrowLeft className="h-3.5 w-3.5" /> {t('reader.backToLibrary')}
            </Link>
            <span className="text-[#c59b48]">·</span>
            <span className="rounded-md bg-[#fffaf0] border border-[#c59b48]/35 px-2 py-0.5 text-[#8f6318] font-medium">
              {paper.primary_discipline}
            </span>
          </div>
          <h1 className="font-serif-display text-lg sm:text-xl font-bold text-[#3d1e2b] truncate">{paper.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex rounded-xl bg-[#fceef3] p-1 border border-rose-200/80 text-xs">
            {(
              [
                ['stardust', t('reader.stageStardust')],
                ['star', t('reader.stageStar')],
                ['transformed', t('reader.stageTransformed')],
              ] as const
            ).map(([stageKey, label]) => (
              <button
                key={stageKey}
                onClick={() => handleLifecycleChange(stageKey)}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  paper.lifecycle_stage === stageKey
                    ? 'bg-[#d6336c] text-white shadow-sm'
                    : 'text-[#6e4556] hover:text-[#3d1e2b]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              useNebulaStore.getState().setSlotA({
                id: paper.id,
                title: paper.title,
                primary_discipline: paper.primary_discipline,
                lifecycle_stage: paper.lifecycle_stage,
              })
              navigate(`/collision?a=${encodeURIComponent(paper.id)}`)
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3 py-1.5 text-xs font-medium text-[#8f6318] hover:bg-amber-100/60 shadow-sm"
          >
            <FlaskConical className="h-3.5 w-3.5 text-[#d6336c]" />
            {t('reader.bringToCollision')}
          </button>

          {paper.source_url && (
            <a
              href={paper.source_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 shadow-sm"
            >
              {t('reader.openSourceUrl')}
            </a>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span>⚠️ {error}</span>
          <Link to="/settings/models" className="underline font-semibold ml-3 text-[#d6336c]">
            {t('reader.gotoApiSettings')}
          </Link>
        </div>
      )}

      {/* Main Split Reader Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: 3-Layer Reading Cabin */}
        <div className="lg:col-span-7 space-y-4">
          {/* 3-Scale Focus Bar */}
          <div className="flex items-center gap-2 salon-surface rounded-2xl p-1.5">
            <button
              onClick={() => switchLayer('macro')}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-medium transition ${
                focusLayer === 'macro'
                  ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-md shadow-rose-500/20'
                  : 'text-[#6e4556] hover:text-[#3d1e2b] hover:bg-rose-50/70'
              }`}
            >
              <Sparkles className="h-4 w-4" /> {t('reader.tabMacro')}
            </button>
            <button
              onClick={() => switchLayer('anchors')}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-medium transition ${
                focusLayer === 'anchors'
                  ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-md shadow-rose-500/20'
                  : 'text-[#6e4556] hover:text-[#3d1e2b] hover:bg-rose-50/70'
              }`}
            >
              <Anchor className="h-4 w-4" /> {t('reader.tabAnchors')}
            </button>
            <button
              onClick={() => switchLayer('micro')}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-medium transition ${
                focusLayer === 'micro'
                  ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-md shadow-rose-500/20'
                  : 'text-[#6e4556] hover:text-[#3d1e2b] hover:bg-rose-50/70'
              }`}
            >
              <Microscope className="h-4 w-4" />
              {paper.has_pdf
                ? t('reader.tabOriginal')
                : isVideo
                ? t('reader.tabVideo')
                : t('reader.tabOriginal')}
            </button>
          </div>

          {/* Layer 1: Macro Overview */}
          {focusLayer === 'macro' && (
            <div className="salon-surface rounded-3xl p-6 space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#9d174d] flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-[#c59b48]" /> {t('reader.macroTitle')}
                </span>
                <button
                  onClick={() => triggerMacro(true)}
                  disabled={macroLoading}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-1 text-xs text-[#5e3646] hover:bg-rose-50 disabled:opacity-40 shadow-sm"
                >
                  <RefreshCw className={`h-3 w-3 ${macroLoading ? 'animate-spin' : ''}`} />
                  {t('reader.macroRegenerate')}
                </button>
              </div>

              {macroLoading ? (
                <div className="py-12 text-center space-y-3">
                  <Loader2 className="h-7 w-7 animate-spin text-[#d6336c] mx-auto" />
                  <p className="text-sm text-[#5e3646]">
                    {t('reader.macroGenerating', { domains: user?.familiar_domains?.join(locale === 'en' ? ', ' : '、') || t('reader.yourFamiliarDomain') })}
                  </p>
                </div>
              ) : macroArtifact ? (
                <div className="space-y-4">
                  {macroJson.one_line_hook && (
                    <div className="rounded-2xl border border-rose-200 bg-[#fceef3]/80 p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#be185d] mb-1">
                        {t('reader.macroOneLiner')}
                      </div>
                      <div className="font-serif-display text-base font-bold text-[#3d1e2b] leading-relaxed">
                        {macroJson.one_line_hook}
                      </div>
                    </div>
                  )}

                  {macroJson.familiar_analogy && (
                    <div className="rounded-2xl border border-[#c59b48]/40 bg-[#fffaf0] p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9a6b1b] mb-1">
                        {t('reader.macroAnalogyTarget', { domains: user?.familiar_domains?.join(' / ') || '' })}
                      </div>
                      <p className="text-sm text-[#4e2d3b] leading-relaxed">
                        {macroJson.familiar_analogy}
                      </p>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 gap-4">
                    {macroJson.pain_point_story && (
                      <div className="rounded-2xl border border-[#c59b48]/25 bg-white/90 p-4">
                        <div className="text-xs font-semibold text-[#5b1831] mb-1.5">{t('reader.macroContributions')}</div>
                        <p className="text-xs text-[#5e3646] leading-relaxed">
                          {macroJson.pain_point_story}
                        </p>
                      </div>
                    )}
                    {macroJson.core_trick && (
                      <div className="rounded-2xl border border-[#c59b48]/25 bg-white/90 p-4">
                        <div className="text-xs font-semibold text-[#5b1831] mb-1.5">{t('reader.macroGaps')}</div>
                        <p className="text-xs text-[#5e3646] leading-relaxed">
                          {macroJson.core_trick}
                        </p>
                      </div>
                    )}
                  </div>

                  {macroJson.mermaid_diagram && (
                    <div>
                      <div className="text-xs font-medium text-[#7d5a68] mb-2">{t('reader.macroFlowchart')}</div>
                      <MermaidDiagram chart={macroJson.mermaid_diagram} />
                    </div>
                  )}

                  {macroJson.worth_deep_reading_for && (
                    <div className="rounded-2xl border border-sky-300/70 bg-sky-50/80 px-4 py-3 text-xs text-sky-900">
                      🎯 <strong>{t('reader.macroWorthFor')}</strong> {macroJson.worth_deep_reading_for}
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-[#7d5a68]">
                  {t('reader.macroEmptyHint')}
                </div>
              )}
            </div>
          )}

          {/* Layer 2: Personal Memory Anchors (Upgraded with GraphAnchorService Paragraph Links) */}
          {focusLayer === 'anchors' && (
            <div className="salon-surface rounded-3xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-serif-display text-base font-bold text-[#3d1e2b]">{t('reader.anchorsTitle')}</h2>
                  <p className="text-xs text-[#7d5a68] mt-0.5">
                    {t('reader.anchorsDesc')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => triggerDeepScan(true)}
                    disabled={deepScanLoading || anchorLoading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:opacity-40"
                  >
                    {deepScanLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ScanSearch className="h-3.5 w-3.5" />
                    )}
                    {t('reader.anchorsDeepScanBtn')}
                  </button>
                  <button
                    onClick={triggerAnchors}
                    disabled={anchorLoading || deepScanLoading}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#4e2d3b] hover:bg-rose-50 shadow-sm"
                  >
                    <RefreshCw className={`h-3 w-3 ${anchorLoading ? 'animate-spin' : ''}`} />
                    {t('reader.anchorsRegenerate')}
                  </button>
                </div>
              </div>

              {/* Plain-Language Explainer: How Paragraph-Level Cross-Referencing Works (Open on first visit) */}
              <div className="rounded-2xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-950 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAnchorGuideOpen((prev) => {
                      if (prev) markReaderAnchorGuideDismissed()
                      return !prev
                    })
                  }}
                  className="w-full font-bold flex items-center justify-between gap-2 text-sky-900 text-left"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <HelpCircle className="h-3.5 w-3.5 text-sky-700 shrink-0" />
                    <span>{t('reader.anchorsHowItWorksTitle')}</span>
                  </span>
                  <span className="text-[10px] font-medium text-sky-700">
                    {anchorGuideOpen ? '▲' : '▼'}
                  </span>
                </button>
                {anchorGuideOpen && (
                  <p className="text-[11px] leading-relaxed text-[#4e2d3b]">
                    {t('reader.anchorsHowItWorksBody')}
                  </p>
                )}
              </div>

              {deepScanNote && graphAnchors.length === 0 && (
                <div className="rounded-xl border border-[#c59b48]/35 bg-[#fffaf0] px-3.5 py-2.5 text-[11px] text-[#754f11] leading-relaxed">
                  {deepScanNote}
                </div>
              )}

              {anchorLoading || deepScanLoading ? (
                <div className="py-10 text-center text-sm text-[#7d5a68]">
                  <Loader2 className="h-6 w-6 animate-spin text-[#d6336c] mx-auto mb-2" />
                  {deepScanLoading ? t('reader.anchorsDeepScanning') : t('reader.anchorsGenerating')}
                </div>
              ) : graphAnchors.length > 0 ? (
                <div className="space-y-3">
                  {graphAnchors.map((anc) => (
                    <div
                      key={anc.edge_id}
                      className="rounded-2xl border border-[#c59b48]/35 bg-white/95 p-4 space-y-2 shadow-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-sky-100 border border-sky-200 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
                            {t('reader.anchorsParagraphTag')}
                          </span>
                          <span className="rounded-full bg-[#fceef3] border border-rose-200 px-2.5 py-0.5 text-[11px] font-semibold text-[#9d174d]">
                            {t(`nebula.relations.${anc.relation_type}`)}
                          </span>
                          {anc.section_path && (
                            <span className="rounded-md bg-[#fffaf0] border border-[#c59b48]/30 px-2 py-0.5 text-[10px] text-[#8f6318]">
                              {anc.section_path}
                              {anc.page_number ? ` · p.${anc.page_number}` : ''}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {(anc.page_number || anc.block_excerpt) && (
                            <button
                              type="button"
                              onClick={() => handleJumpToGraphAnchor(anc)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#9a6b1b] hover:text-[#d6336c]"
                            >
                              <MapPin className="h-3 w-3" />
                              {t('reader.anchorsLocatePara')}
                            </button>
                          )}
                          <Link
                            to={`/papers/${anc.related_paper_id}`}
                            className="text-xs font-semibold text-sky-700 hover:underline"
                          >
                            {t('reader.anchorsJump')}
                          </Link>
                        </div>
                      </div>
                      <div className="font-serif-display text-sm font-bold text-[#3d1e2b]">
                        《{anc.related_title}》
                      </div>
                      {anc.block_excerpt && (
                        <div className="rounded-xl bg-[#fceef3]/60 border border-rose-200/70 px-3 py-1.5 text-[11px] text-[#5b1831] italic line-clamp-2">
                          “{anc.block_excerpt}”
                        </div>
                      )}
                      <p className="text-xs text-[#5e3646] leading-relaxed">{anc.explanation_md}</p>
                    </div>
                  ))}
                </div>
              ) : anchorArtifact?.content_json?.anchors?.length ? (
                <div className="space-y-3">
                  {anchorArtifact.content_json.anchors.map((anc: any, i: number) => (
                    <div
                      key={i}
                      className="rounded-2xl border border-[#c59b48]/30 bg-white/90 p-4 space-y-1.5 shadow-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-full bg-[#fffaf0] border border-[#c59b48]/35 px-2 py-0.5 text-[10px] font-semibold text-[#8f6318]">
                            {t('reader.anchorsOverviewTag')}
                          </span>
                          <span className="rounded-full bg-[#fceef3] border border-rose-200 px-2.5 py-0.5 text-[11px] font-medium text-[#9d174d]">
                            {anc.relation}
                          </span>
                        </div>
                        <Link
                          to={`/papers/${anc.related_paper_id}`}
                          className="text-xs font-medium text-sky-700 hover:underline"
                        >
                          {t('reader.anchorsJump')}
                        </Link>
                      </div>
                      <div className="font-serif-display text-sm font-bold text-[#3d1e2b]">{anc.related_title}</div>
                      <p className="text-xs text-[#5e3646] leading-relaxed">{anc.explanation}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-[#c59b48]/25 bg-white/80 p-5 text-xs text-[#5e3646] leading-relaxed space-y-3">
                  <p>{deepScanNote || anchorArtifact?.content_md || t('reader.anchorsEmpty')}</p>
                  {paper.lifecycle_stage === 'stardust' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#c59b48]/20">
                      <span className="text-[11px] text-[#7d5a68]">{t('reader.anchorsQuickPromoteTip')}</span>
                      <button
                        type="button"
                        onClick={() => handleLifecycleChange('star')}
                        className="rounded-xl bg-[#d6336c] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#be185d]"
                      >
                        {t('reader.markAsStarBtn')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Layer 3: Media-Specific Native Reader (PDF.js / Web Snapshot / Video+Timestamp) */}
          {focusLayer === 'micro' && (
            <>
              {paper.has_pdf ? (
                <PdfReaderView
                  paperId={paper.id}
                  highlights={pdfHighlights}
                  graphAnchors={graphAnchors}
                  microByPage={microCache}
                  streamingPageKey={microStreamingKey}
                  translationsByPage={pdfTranslationsForCurrentLang}
                  translatingPageNum={translatingPageNum}
                  translationMode={translationMode}
                  targetLanguage={targetLanguage}
                  onChangeTranslationMode={setTranslationMode}
                  onChangeTargetLanguage={setTargetLanguage}
                  onTranslatePage={handleTranslatePage}
                  scrollToPageRequest={pdfJumpReq}
                  onAnalyzePage={(pageNum) => streamMicro({ pageNumber: pageNum })}
                  onSelectText={(payload) =>
                    setSelectionBubble({
                      text: payload.text,
                      blockId: null,
                      pdfHighlight: { page: payload.pageNumber, rects: payload.rects },
                      top: payload.top,
                      left: payload.left,
                    })
                  }
                  onClickHighlight={(hl, top, left) => {
                    setActiveQuote(hl.quote)
                    setSelectionBubble({
                      text: hl.quote,
                      blockId: null,
                      pdfHighlight: { page: hl.page, rects: hl.rects },
                      matchingNoteId: hl.id,
                      top,
                      left,
                    })
                  }}
                />
              ) : isVideo ? (
                <VideoTranscriptView
                  sourceType={paper.source_type}
                  externalId={paper.external_id}
                  sourceUrl={paper.source_url}
                  blocks={paper.blocks}
                  graphAnchors={graphAnchors}
                  microMd={microCache['影片逐字稿內容']}
                  isStreamingMicro={microStreamingKey === '影片逐字稿內容'}
                  translationItems={activeAllOrScopeTranslations}
                  translating={translatingScope}
                  translationMode={videoTranslationMode}
                  targetLanguage={targetLanguage}
                  onChangeTranslationMode={setVideoTranslationMode}
                  onChangeTargetLanguage={setTargetLanguage}
                  onTranslateTranscript={(force) =>
                    handleTranslateWebOrVideo('video', undefined, force)
                  }
                  seekRequest={videoSeekReq}
                  onAnalyzeTranscript={() => streamMicro({ sectionKey: '影片逐字稿內容' })}
                  onSelectText={(payload) =>
                    setSelectionBubble({
                      text: payload.text,
                      blockId: payload.blockId,
                      startSec: payload.startSec,
                      top: payload.top,
                      left: payload.left,
                    })
                  }
                />
              ) : (
                <WebSnapshotReaderView
                  snapshotHtml={paper.reader_snapshot_html}
                  blocks={paper.blocks}
                  highlights={webHighlights}
                  graphAnchors={graphAnchors}
                  microBySection={microCache}
                  streamingSec={microStreamingKey}
                  translationItems={activeAllOrScopeTranslations}
                  translating={translatingScope}
                  translationMode={webTranslationMode}
                  targetLanguage={targetLanguage}
                  onChangeTranslationMode={setWebTranslationMode}
                  onChangeTargetLanguage={setTargetLanguage}
                  onTranslateScope={(sec, force) =>
                    handleTranslateWebOrVideo('web', sec, force)
                  }
                  scrollToQuoteRequest={webJumpReq}
                  onAnalyzeSection={(sec) => streamMicro({ sectionKey: sec })}
                  onSelectText={(text, top, left) =>
                    setSelectionBubble({
                      text,
                      blockId: null,
                      top,
                      left,
                    })
                  }
                  onClickHighlight={(hl, top, left) => {
                    setActiveQuote(hl.quote)
                    setSelectionBubble({
                      text: hl.quote,
                      blockId: null,
                      matchingNoteId: hl.id,
                      top,
                      left,
                    })
                  }}
                />
              )}
            </>
          )}
        </div>

        {/* Right: Contextual Analogy Chat & Notes */}
        <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-4">
          <div className="salon-surface rounded-3xl flex flex-col h-[calc(100vh-8.5rem)]">
            <div className="px-4 py-3 border-b border-[#c59b48]/25 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="h-4 w-4 text-[#d6336c]" />
                <span className="font-serif-display text-sm font-bold text-[#3d1e2b]">{t('reader.sidebarTitle')}</span>
              </div>
              <span className="text-[11px] text-[#7d5a68]">
                {t('reader.sidebarFamiliar', { domain: user?.familiar_domains?.[0] || t('reader.sidebarUnset') })}
              </span>
            </div>

            {activeQuote && (
              <div className="mx-4 mt-3 rounded-xl border border-[#d6336c]/25 bg-[#fceef3]/90 p-3 text-xs text-[#5b1831] relative">
                <button
                  onClick={() => {
                    setActiveQuote('')
                    setActiveBlockId(null)
                    setActiveNoteMeta(null)
                  }}
                  className="absolute right-2 top-2 text-[#9e7c89] hover:text-[#d6336c]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <div className="text-[10px] font-semibold text-[#be185d] mb-1">{t('reader.chatQuoteLabel')}</div>
                <div className="line-clamp-3 pr-4 italic">"{activeQuote}"</div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {chatHistory.length === 0 ? (
                <div className="py-8 text-center space-y-2 text-xs text-[#7d5a68]">
                  <Sparkles className="h-6 w-6 text-[#c59b48] mx-auto" />
                  <p>{t('reader.chatEmptyRich')}</p>
                </div>
              ) : (
                chatHistory.map((m, idx) => (
                  <div
                    key={idx}
                    className={`rounded-2xl p-3.5 text-sm ${
                      m.role === 'user'
                        ? 'bg-gradient-to-r from-[#fceef3] to-rose-50 border border-rose-200 text-[#5b1831] ml-6'
                        : 'bg-white/95 border border-[#c59b48]/30 text-[#3d1e2b] mr-2 shadow-sm'
                    }`}
                  >
                    {m.role === 'assistant' ? (
                      <>
                        <MarkdownMath content={m.content || '...'} />
                        {m.content && !chatStreaming && (
                          <div className="mt-2 pt-2 border-t border-[#c59b48]/20 flex flex-wrap items-center justify-end gap-3">
                            {savedInsightIdxMap[idx] ? (
                              <Link
                                to="/nebula"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-700 hover:underline"
                              >
                                <Check className="h-3 w-3" /> {t('reader.savedToNebulaLink')}
                              </Link>
                            ) : (
                              <button
                                type="button"
                                onClick={() => saveReplyAsInsightCard(m.content, idx)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-700 hover:text-purple-900"
                              >
                                <Lightbulb className="h-3 w-3" /> {t('reader.saveReplyAsInsight')}
                              </button>
                            )}
                            <button
                              onClick={() =>
                                saveNote('qa_note', m.content, activeBlockId, activeNoteMeta)
                              }
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#d6336c] hover:text-[#be185d]"
                            >
                              <Bookmark className="h-3 w-3" /> {t('reader.saveReplyAsNote')}
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      m.content
                    )}
                  </div>
                ))
              )}

              {/* Saved Highlights & Notes */}
              {savedNotes.length > 0 && (
                <div className="pt-3 border-t border-[#c59b48]/25 space-y-2">
                  <div className="text-xs font-semibold text-[#4e2d3b] flex items-center gap-1.5">
                    <Bookmark className="h-3.5 w-3.5 text-[#c59b48]" />
                    {t('reader.savedNotesHeading', { count: savedNotes.length })}
                  </div>
                  {savedNotes.map((n) => (
                    <div
                      key={n.id}
                      className="group rounded-2xl border border-[#c59b48]/35 bg-[#fffaf0]/90 p-3 text-xs text-[#3d1e2b] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleJumpToNoteSource(n)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9a6b1b] hover:text-[#d6336c]"
                        >
                          {n.content_json?.pdf_highlight?.page ? (
                            <>{t('reader.jumpPdfPage', { page: n.content_json.pdf_highlight.page })}</>
                          ) : typeof n.content_json?.start_sec === 'number' ? (
                            <>
                              <Play className="h-3 w-3" /> {t('reader.jumpVideoTime')}{' '}
                              {Math.floor(n.content_json.start_sec / 60)}:
                              {String(Math.floor(n.content_json.start_sec % 60)).padStart(2, '0')}
                            </>
                          ) : (
                            <>{t('reader.jumpWebQuote')}</>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteNote(n.id)}
                          className="opacity-0 group-hover:opacity-100 text-[#9e7c89] hover:text-[#d6336c] transition"
                          title={t('reader.deleteNoteTooltip')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <MarkdownMath content={n.content_md} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleChatSubmit} className="p-3 border-t border-[#c59b48]/25 flex gap-2">
              <input
                type="text"
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                disabled={chatStreaming}
                placeholder={t('reader.chatPlaceholder')}
                className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-xs text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
              />
              <button
                type="submit"
                disabled={chatStreaming || !questionInput.trim()}
                className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3.5 py-2 text-white shadow-sm hover:brightness-105 transition disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Floating Selection Bubble */}
      {selectionBubble && (
        <div
          ref={selectionBubbleRef}
          style={{ top: selectionBubble.top, left: selectionBubble.left }}
          className="fixed z-50 flex items-center gap-1.5 rounded-2xl border border-[#c59b48]/50 bg-[#fffcf9]/95 px-2.5 py-1.5 shadow-2xl shadow-rose-900/15 backdrop-blur-md"
        >
          <button
            onClick={() => {
              const meta: Record<string, any> = { quote: selectionBubble.text }
              if (selectionBubble.pdfHighlight) meta.pdf_highlight = selectionBubble.pdfHighlight
              if (selectionBubble.startSec !== undefined) meta.start_sec = selectionBubble.startSec
              askWithQuote(
                selectionBubble.text,
                selectionBubble.blockId,
                t('reader.selectionExplainPrompt'),
                meta,
              )
            }}
            className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3 py-1 text-xs font-semibold text-white shadow-sm hover:brightness-105"
          >
            {t('reader.selectionExplainBtn')}
          </button>
          {matchingHighlight ? (
            <button
              onClick={async () => {
                await deleteNote(matchingHighlight.id)
                setSelectionBubble(null)
              }}
              className="rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-2.5 py-1 text-xs font-medium text-[#9a6b1b] hover:bg-rose-50 hover:border-rose-300 hover:text-[#be185d] transition"
            >
              {t('reader.selectionClearHighlight')}
            </button>
          ) : (
            <button
              onClick={() => {
                const meta: Record<string, any> = { quote: selectionBubble.text }
                if (selectionBubble.pdfHighlight) meta.pdf_highlight = selectionBubble.pdfHighlight
                if (selectionBubble.startSec !== undefined) meta.start_sec = selectionBubble.startSec
                saveNote('user_highlight', `> ${selectionBubble.text}`, selectionBubble.blockId, meta)
              }}
              className="rounded-xl border border-[#c59b48]/40 bg-white px-2.5 py-1 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
            >
              {t('reader.selectionSaveHighlight')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
