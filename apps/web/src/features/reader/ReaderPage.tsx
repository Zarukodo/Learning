import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Anchor,
  ArrowLeft,
  Bookmark,
  FileText,
  Layers,
  Loader2,
  MessageSquarePlus,
  Microscope,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import { apiDownloadBlob, apiFetch, streamSsePost } from '../../api/client'
import { MarkdownMath } from '../../components/MarkdownMath'
import { MermaidDiagram } from '../../components/MermaidDiagram'
import { useAuthStore } from '../../stores/authStore'

interface PaperBlock {
  id: string
  block_index: number
  block_type: string
  section_path: string
  page_number: number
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
  title: string
  authors: string[]
  abstract: string
  primary_discipline: string
  lifecycle_stage: 'stardust' | 'star' | 'transformed'
  blocks: PaperBlock[]
  artifacts: PaperArtifact[]
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export function ReaderPage() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuthStore()

  const [paper, setPaper] = useState<PaperDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [focusLayer, setFocusLayer] = useState<'macro' | 'anchors' | 'micro'>('macro')
  const [error, setError] = useState('')

  // Macro & Anchors state
  const [macroArtifact, setMacroArtifact] = useState<PaperArtifact | null>(null)
  const [macroLoading, setMacroLoading] = useState(false)
  const [anchorArtifact, setAnchorArtifact] = useState<PaperArtifact | null>(null)
  const [anchorLoading, setAnchorLoading] = useState(false)

  // Micro per-section streaming cache
  const [microBySection, setMicroBySection] = useState<Record<string, string>>({})
  const [microStreamingSec, setMicroStreamingSec] = useState<string | null>(null)

  // Selection bubble & Analogy Chat
  const [selectionBubble, setSelectionBubble] = useState<{
    text: string
    blockId: string | null
    top: number
    left: number
  } | null>(null)
  const [activeQuote, setActiveQuote] = useState('')
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null)
  const [questionInput, setQuestionInput] = useState('')
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([])
  const [chatStreaming, setChatStreaming] = useState(false)

  // Original PDF Drawer
  const [showPdfDrawer, setShowPdfDrawer] = useState(false)
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null)

  const contentRef = useRef<HTMLDivElement | null>(null)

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

      const microMap: Record<string, string> = {}
      for (const a of data.artifacts) {
        if (a.layer_type === 'micro_section' && a.section_key) {
          microMap[a.section_key] = a.content_md
        }
      }
      setMicroBySection(microMap)

      // Auto-trigger 15s Macro generation if missing
      if (!macro) {
        triggerMacro(false, data.id)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法載入論文')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPaper()
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl)
    }
  }, [id])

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
      setError(err instanceof Error ? err.message : '宏觀翻譯生成失敗')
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
      setError(err instanceof Error ? err.message : '記憶錨點掃描失敗')
    } finally {
      setAnchorLoading(false)
    }
  }

  const switchLayer = (layer: 'macro' | 'anchors' | 'micro') => {
    setFocusLayer(layer)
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
  }

  const groupedSections = useMemo(() => {
    if (!paper) return []
    const groups: { section: string; blocks: PaperBlock[] }[] = []
    for (const blk of paper.blocks) {
      const last = groups[groups.length - 1]
      if (last && last.section === blk.section_path) {
        last.blocks.push(blk)
      } else {
        groups.push({ section: blk.section_path || 'Body', blocks: [blk] })
      }
    }
    return groups
  }, [paper])

  const analyzeMicroSection = async (sectionKey: string) => {
    if (!id) return
    setMicroStreamingSec(sectionKey)
    setMicroBySection((prev) => ({ ...prev, [sectionKey]: '' }))
    setError('')
    try {
      await streamSsePost(
        `/api/v1/papers/${id}/micro?section_key=${encodeURIComponent(sectionKey)}`,
        {},
        (delta) => {
          setMicroBySection((prev) => ({
            ...prev,
            [sectionKey]: (prev[sectionKey] || '') + delta,
          }))
        },
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : '微觀解析失敗')
    } finally {
      setMicroStreamingSec(null)
    }
  }

  const handleTextMouseUp = () => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() || ''
    if (text.length < 6) {
      setSelectionBubble(null)
      return
    }
    const range = sel?.getRangeAt(0)
    if (!range) return
    const rect = range.getBoundingClientRect()
    let node: Node | null = range.startContainer
    let blockId: string | null = null
    while (node && node !== contentRef.current) {
      if (node instanceof HTMLElement && node.dataset.blockId) {
        blockId = node.dataset.blockId
        break
      }
      node = node.parentNode
    }
    setSelectionBubble({
      text,
      blockId,
      top: Math.max(70, rect.top - 46),
      left: Math.min(window.innerWidth - 280, Math.max(20, rect.left)),
    })
  }

  const askWithQuote = async (quote: string, blockId: string | null, question: string) => {
    if (!id) return
    setActiveQuote(quote)
    setActiveBlockId(blockId)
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
      const msg = err instanceof Error ? err.message : '追問失敗'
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
    askWithQuote(quoteToUse, activeBlockId, q)
  }

  const saveNote = async (layerType: 'user_highlight' | 'qa_note', contentMd: string, blockId: string | null) => {
    if (!id) return
    const saved = await apiFetch<PaperArtifact>(`/api/v1/papers/${id}/notes`, {
      method: 'POST',
      body: JSON.stringify({
        layer_type: layerType,
        target_block_id: blockId,
        content_md: contentMd,
      }),
    })
    setPaper((prev) =>
      prev ? { ...prev, artifacts: [...prev.artifacts, saved] } : prev,
    )
    setSelectionBubble(null)
  }

  const togglePdfDrawer = async () => {
    if (showPdfDrawer) {
      setShowPdfDrawer(false)
      return
    }
    if (!pdfBlobUrl && id) {
      try {
        const blob = await apiDownloadBlob(`/api/v1/papers/${id}/pdf`)
        setPdfBlobUrl(URL.createObjectURL(blob))
      } catch (err) {
        setError(err instanceof Error ? err.message : '無法開啟原版 PDF')
        return
      }
    }
    setShowPdfDrawer(true)
  }

  if (loading) {
    return <div className="p-12 text-center text-sm text-slate-400">載入沉浸式閱讀艙...</div>
  }
  if (!paper) {
    return <div className="p-12 text-center text-sm text-rose-300">{error || '找不到論文'}</div>
  }

  const macroJson = macroArtifact?.content_json || {}
  const savedNotes = paper.artifacts.filter(
    (a) => a.layer_type === 'qa_note' || a.layer_type === 'user_highlight',
  )

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5">
      {/* Top Paper Bar */}
      <div className="mb-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-2xl border border-slate-800/80 bg-slate-900/70 px-5 py-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <Link to="/library" className="inline-flex items-center gap-1 hover:text-white">
              <ArrowLeft className="h-3.5 w-3.5" /> 返回文獻庫
            </Link>
            <span>·</span>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-indigo-300">
              {paper.primary_discipline}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-white truncate">{paper.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex rounded-xl bg-slate-950/80 p-1 border border-slate-800 text-xs">
            {(
              [
                ['stardust', '待探索星塵'],
                ['star', '精讀恆星'],
                ['transformed', '已轉化產出'],
              ] as const
            ).map(([stageKey, label]) => (
              <button
                key={stageKey}
                onClick={() => handleLifecycleChange(stageKey)}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  paper.lifecycle_stage === stageKey
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            onClick={togglePdfDrawer}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <FileText className="h-3.5 w-3.5 text-indigo-400" />
            {showPdfDrawer ? '關閉原版 PDF' : '查看原版 PDF'}
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <span>⚠️ {error}</span>
          <Link to="/settings/models" className="underline font-semibold ml-3">
            前往設定 API Key →
          </Link>
        </div>
      )}

      {/* Main Split Reader Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: 3-Layer Reading Cabin */}
        <div className="lg:col-span-7 space-y-4">
          {/* 3-Scale Focus Bar */}
          <div className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-1.5">
            <button
              onClick={() => switchLayer('macro')}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-medium transition ${
                focusLayer === 'macro'
                  ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-4 w-4" /> 1. 宏觀意象層
            </button>
            <button
              onClick={() => switchLayer('anchors')}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-medium transition ${
                focusLayer === 'anchors'
                  ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Anchor className="h-4 w-4" /> 2. 個人記憶錨點
            </button>
            <button
              onClick={() => switchLayer('micro')}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-medium transition ${
                focusLayer === 'micro'
                  ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Microscope className="h-4 w-4" /> 3. 精讀與微觀層
            </button>
          </div>

          {/* Layer 1: Macro Overview */}
          {focusLayer === 'macro' && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-indigo-300 flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5" /> 15 秒跨領域降維總覽
                </span>
                <button
                  onClick={() => triggerMacro(true)}
                  disabled={macroLoading}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:text-white disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${macroLoading ? 'animate-spin' : ''}`} />
                  重新翻譯
                </button>
              </div>

              {macroLoading ? (
                <div className="py-12 text-center space-y-3">
                  <Loader2 className="h-7 w-7 animate-spin text-indigo-400 mx-auto" />
                  <p className="text-sm text-slate-300">
                    正在用「{user?.familiar_domains?.join('、') || '你的熟悉領域'}」的語言為你轉譯論文靈魂...
                  </p>
                </div>
              ) : macroArtifact ? (
                <div className="space-y-4">
                  {macroJson.one_line_hook && (
                    <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4">
                      <div className="text-[11px] uppercase tracking-wider text-indigo-300 mb-1">
                        一句話看懂這篇在幹嘛
                      </div>
                      <div className="text-base font-semibold text-white leading-relaxed">
                        {macroJson.one_line_hook}
                      </div>
                    </div>
                  )}

                  {macroJson.familiar_analogy && (
                    <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-4">
                      <div className="text-[11px] uppercase tracking-wider text-violet-300 mb-1">
                        用你的母語座標來類比（{user?.familiar_domains?.join(' / ')}）
                      </div>
                      <p className="text-sm text-slate-200 leading-relaxed">
                        {macroJson.familiar_analogy}
                      </p>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 gap-4">
                    {macroJson.pain_point_story && (
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                        <div className="text-xs font-semibold text-slate-200 mb-1.5">核心痛點故事</div>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          {macroJson.pain_point_story}
                        </p>
                      </div>
                    )}
                    {macroJson.core_trick && (
                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                        <div className="text-xs font-semibold text-slate-200 mb-1.5">關鍵解題招式</div>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          {macroJson.core_trick}
                        </p>
                      </div>
                    )}
                  </div>

                  {macroJson.mermaid_diagram && (
                    <div>
                      <div className="text-xs font-medium text-slate-400 mb-2">直覺機制流程圖</div>
                      <MermaidDiagram chart={macroJson.mermaid_diagram} />
                    </div>
                  )}

                  {macroJson.worth_deep_reading_for && (
                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 px-4 py-3 text-xs text-emerald-200">
                      🎯 <strong>誰適合花時間深讀：</strong> {macroJson.worth_deep_reading_for}
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-slate-400">
                  尚未產生宏觀意象，請確認 API Key 設定後點擊「重新翻譯」。
                </div>
              )}
            </div>
          )}

          {/* Layer 2: Personal Memory Anchors */}
          {focusLayer === 'anchors' && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">個人歷史記憶錨點比對</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    自動檢索你過去匯入或精讀的文獻，建立「繼承 / 改良 / 對立 / 跨界同構」連結。
                  </p>
                </div>
                <button
                  onClick={triggerAnchors}
                  disabled={anchorLoading}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3 w-3 ${anchorLoading ? 'animate-spin' : ''}`} />
                  重新比對
                </button>
              </div>

              {anchorLoading ? (
                <div className="py-10 text-center text-sm text-slate-400">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400 mx-auto mb-2" />
                  正在對照個人文獻記憶庫...
                </div>
              ) : anchorArtifact?.content_json?.anchors?.length ? (
                <div className="space-y-3">
                  {anchorArtifact.content_json.anchors.map((anc: any, i: number) => (
                    <div
                      key={i}
                      className="rounded-xl border border-indigo-500/25 bg-slate-950/60 p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300">
                          {anc.relation}
                        </span>
                        <Link
                          to={`/papers/${anc.related_paper_id}`}
                          className="text-xs text-indigo-400 hover:underline"
                        >
                          跳轉對照論文 →
                        </Link>
                      </div>
                      <div className="text-sm font-semibold text-white">{anc.related_title}</div>
                      <p className="text-xs text-slate-300 leading-relaxed">{anc.explanation}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-5 text-xs text-slate-300 leading-relaxed">
                  {anchorArtifact?.content_md || '多匯入幾篇跨領域論文後，這裡就會自動長出新舊知識的記憶錨點！'}
                </div>
              )}
            </div>
          )}

          {/* Layer 3: Reflowed Paper + Micro Rigor */}
          {focusLayer === 'micro' && (
            <div
              ref={contentRef}
              onMouseUp={handleTextMouseUp}
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-6 select-text"
            >
              <div className="rounded-xl border border-indigo-500/20 bg-indigo-950/20 px-4 py-2.5 text-xs text-indigo-200">
                💡 提示：直接<strong>反白框選</strong>任何看不懂的段落或行話，就能立刻召喚你的背景類比翻譯；或點擊各章節的「🔍 微觀拆解」剖析公式與實驗盲點。
              </div>

              {groupedSections.map((group, gi) => {
                const microMd = microBySection[group.section]
                const isStreamingThis = microStreamingSec === group.section
                return (
                  <section key={`${group.section}_${gi}`} className="space-y-3 border-b border-slate-800/70 pb-5 last:border-none">
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <h3 className="text-base font-bold text-indigo-200">{group.section}</h3>
                      <button
                        type="button"
                        onClick={() => analyzeMicroSection(group.section)}
                        disabled={Boolean(microStreamingSec)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20 transition disabled:opacity-40"
                      >
                        {isStreamingThis ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Microscope className="h-3 w-3" />
                        )}
                        {microMd ? '檢視微觀拆解' : '拆解這節公式與盲點'}
                      </button>
                    </div>

                    {(microMd || isStreamingThis) && (
                      <div className="rounded-xl border border-violet-500/30 bg-slate-950/80 p-4">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-violet-300 mb-2">
                          🔬 微觀嚴謹層拆解
                        </div>
                        <MarkdownMath content={microMd || '正在深度推演公式與實驗盲點...'} />
                      </div>
                    )}

                    <div className="space-y-3">
                      {group.blocks.map((blk) => (
                        <div
                          key={blk.id}
                          data-block-id={blk.id}
                          className={
                            blk.block_type === 'equation'
                              ? 'rounded-xl border border-cyan-500/25 bg-slate-950/80 px-4 py-3 font-mono text-xs text-cyan-200 overflow-x-auto'
                              : blk.block_type === 'heading'
                              ? 'hidden'
                              : 'text-sm leading-7 text-slate-200'
                          }
                        >
                          {blk.content_md}
                        </div>
                      ))}
                    </div>
                  </section>
                )
              })}
            </div>
          )}
        </div>

        {/* Right: Contextual Analogy Chat & Notes */}
        <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/75 backdrop-blur-xl flex flex-col h-[calc(100vh-11rem)]">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="h-4 w-4 text-violet-400" />
                <span className="text-sm font-semibold text-white">隨選降維追問艙</span>
              </div>
              <span className="text-[11px] text-slate-400">
                類比基準：{user?.familiar_domains?.[0] || '未設定'}
              </span>
            </div>

            {activeQuote && (
              <div className="mx-4 mt-3 rounded-xl border border-indigo-500/25 bg-indigo-950/30 p-3 text-xs text-indigo-200 relative">
                <button
                  onClick={() => {
                    setActiveQuote('')
                    setActiveBlockId(null)
                  }}
                  className="absolute right-2 top-2 text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <div className="text-[10px] text-indigo-300 mb-1">已鎖定引文段落：</div>
                <div className="line-clamp-3 pr-4 italic">"{activeQuote}"</div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {chatHistory.length === 0 ? (
                <div className="py-8 text-center space-y-2 text-xs text-slate-400">
                  <Sparkles className="h-6 w-6 text-violet-400/60 mx-auto" />
                  <p>在左側「精讀與微觀層」反白任何段落，或直接在下方輸入你的問題。</p>
                  <p className="text-slate-500">
                    例如：「這段的核心直覺是什麼？請用我的專業領域舉個例子。」
                  </p>
                </div>
              ) : (
                chatHistory.map((m, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl p-3.5 text-sm ${
                      m.role === 'user'
                        ? 'bg-indigo-600/20 border border-indigo-500/30 text-indigo-100 ml-6'
                        : 'bg-slate-950/70 border border-slate-800 text-slate-200 mr-2'
                    }`}
                  >
                    {m.role === 'assistant' ? (
                      <>
                        <MarkdownMath content={m.content || '...'} />
                        {m.content && !chatStreaming && (
                          <div className="mt-2 pt-2 border-t border-slate-800/80 flex justify-end">
                            <button
                              onClick={() => saveNote('qa_note', m.content, activeBlockId)}
                              className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200"
                            >
                              <Bookmark className="h-3 w-3" /> 釘選為個人筆記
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
                <div className="pt-3 border-t border-slate-800 space-y-2">
                  <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <Bookmark className="h-3.5 w-3.5 text-amber-400" />
                    已沉澱筆記與畫線 ({savedNotes.length})
                  </div>
                  {savedNotes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-xl border border-amber-500/20 bg-amber-950/15 p-3 text-xs text-slate-200"
                    >
                      <MarkdownMath content={n.content_md} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleChatSubmit} className="p-3 border-t border-slate-800 flex gap-2">
              <input
                type="text"
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                disabled={chatStreaming}
                placeholder="輸入問題，讓學術大腦為你降維翻譯..."
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950/80 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={chatStreaming || !questionInput.trim()}
                className="rounded-xl bg-violet-600 px-3.5 py-2 text-white hover:bg-violet-500 transition disabled:opacity-40"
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
          style={{ top: selectionBubble.top, left: selectionBubble.left }}
          className="fixed z-50 flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-slate-900/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-md"
        >
          <button
            onClick={() =>
              askWithQuote(
                selectionBubble.text,
                selectionBubble.blockId,
                '請用我最熟悉的背景領域做類比，白話解釋這段話在解決什麼問題？',
              )
            }
            className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
          >
            ✨ 用我的背景類比解釋
          </button>
          <button
            onClick={() =>
              saveNote('user_highlight', `> ${selectionBubble.text}`, selectionBubble.blockId)
            }
            className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
          >
            🖍️ 畫線收藏
          </button>
        </div>
      )}

      {/* Original PDF Drawer */}
      {showPdfDrawer && pdfBlobUrl && (
        <div className="fixed inset-y-0 right-0 z-50 w-full max-w-2xl border-l border-slate-800 bg-slate-950 shadow-2xl flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
            <span className="text-sm font-semibold text-white">原版 PDF 對照檢視</span>
            <button
              onClick={() => setShowPdfDrawer(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <iframe src={pdfBlobUrl} title="Original PDF" className="flex-1 w-full bg-white" />
        </div>
      )}
    </div>
  )
}
