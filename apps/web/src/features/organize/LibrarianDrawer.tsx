import { FormEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BookPlus,
  Bot,
  CheckCircle2,
  Inbox,
  Loader2,
  Presentation,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { HelpPopover } from '../../components/HelpPopover'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
import { useSpatialStore } from '../../stores/spatialStore'
import type {
  BoardStance,
  KnowledgeBoardSummary,
  LibrarianAuditCheck,
  LibrarianSuggestion,
} from './types'

interface LibrarianDrawerProps {
  open: boolean
  onClose: () => void
  boardId?: string | null
  boardTitle?: string
  onPinnedToBoard?: () => void
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

const STANCE_LABEL: Record<BoardStance, { zh: string; en: string }> = {
  must_follow: { zh: '核心基準', en: 'Must-Follow' },
  devils_advocate: { zh: '反方檢核', en: "Devil's Advocate" },
  analogy_only: { zh: '跨領域借鏡', en: 'Analogy Only' },
  notes_only: { zh: '僅用我的筆記', en: 'Notes Only' },
}

export function LibrarianDrawer({
  open,
  onClose,
  boardId,
  boardTitle,
  onPinnedToBoard,
}: LibrarianDrawerProps) {
  const { locale } = useI18nStore()
  const isEn = locale === 'en'
  const navigate = useNavigate()
  const setExploreMode = useSpatialStore((s) => s.setExploreMode)

  const [boards, setBoards] = useState<KnowledgeBoardSummary[]>([])
  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(boardId ?? null)
  const [busyAction, setBusyAction] = useState<'suggest' | 'audit' | 'triage' | 'chat' | null>(null)
  const [suggestions, setSuggestions] = useState<LibrarianSuggestion[]>([])
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set())
  const [auditChecks, setAuditChecks] = useState<LibrarianAuditCheck[]>([])
  const [auditAiNote, setAuditAiNote] = useState<string | null>(null)
  const [triageMessage, setTriageMessage] = useState<string>('')
  const [triageItems, setTriageItems] = useState<
    Array<{ inbox_id: string; title: string; recommendation: string }>
  >([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (!open) return
    setError('')
    if (boardId !== undefined) {
      setSelectedBoardId(boardId)
    }
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 8000)
    apiFetch<{ boards: KnowledgeBoardSummary[] }>('/api/v1/boards', { signal: ctrl.signal })
      .then((res) => {
        setBoards(res.boards || [])
        if (!boardId && res.boards?.length) {
          const active = res.boards.find((b) => b.is_active) ?? res.boards[0]
          setSelectedBoardId(active.id)
        }
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(timer))
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [open, boardId])

  if (!open) return null

  const activeBoardObj = boards.find((b) => b.id === selectedBoardId)
  const resolvedTitle = boardTitle || activeBoardObj?.title || (isEn ? 'Personal Library' : '個人書庫')

  const handleSuggest = async () => {
    if (!selectedBoardId) {
      setError(isEn ? 'Create or select a whiteboard first.' : '請先建立或選擇一張玻璃白板，再請我補書。')
      return
    }
    setBusyAction('suggest')
    setError('')
    try {
      const res = await apiFetch<{
        suggestions: LibrarianSuggestion[]
        message: string
      }>(`/api/v1/boards/${selectedBoardId}/librarian/suggest`, {
        method: 'POST',
        body: JSON.stringify({ top_k: 3 }),
      })
      setSuggestions(res.suggestions || [])
      setMessages((prev) => [...prev, { role: 'assistant', content: res.message }])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to suggest books')
    } finally {
      setBusyAction(null)
    }
  }

  const handleAudit = async () => {
    if (!selectedBoardId) {
      setError(isEn ? 'Create or select a whiteboard first.' : '請先建立或選擇一張玻璃白板，再請我體檢。')
      return
    }
    setBusyAction('audit')
    setError('')
    try {
      const res = await apiFetch<{
        checks: LibrarianAuditCheck[]
        ai_observation: string | null
      }>(`/api/v1/boards/${selectedBoardId}/librarian/audit`, {
        method: 'POST',
      })
      setAuditChecks(res.checks || [])
      setAuditAiNote(res.ai_observation)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to audit board')
    } finally {
      setBusyAction(null)
    }
  }

  const handleTriage = async () => {
    setBusyAction('triage')
    setError('')
    try {
      const qs = selectedBoardId ? `?board_id=${encodeURIComponent(selectedBoardId)}` : ''
      const res = await apiFetch<{
        message: string
        items: Array<{ inbox_id: string; title: string; recommendation: string }>
      }>(`/api/v1/boards/librarian/triage${qs}`, {
        method: 'POST',
      })
      setTriageMessage(res.message)
      setTriageItems(res.items || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to triage inbox')
    } finally {
      setBusyAction(null)
    }
  }

  const handlePinSuggestion = async (s: LibrarianSuggestion) => {
    if (!selectedBoardId) return
    try {
      await apiFetch(`/api/v1/boards/${selectedBoardId}/items`, {
        method: 'POST',
        body: JSON.stringify({
          item_type: 'paper',
          ref_id: s.paper_id,
          stance: s.recommended_stance,
          user_note: s.reason,
        }),
      })
      setPinnedIds((prev) => new Set(prev).add(s.paper_id))
      onPinnedToBoard?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pin paper')
    }
  }

  const handleSend = async (e: FormEvent) => {
    e.preventDefault()
    const msg = input.trim()
    if (!msg || busyAction) return
    setInput('')
    setError('')
    const nextHist = [...messages, { role: 'user' as const, content: msg }]
    setMessages(nextHist)
    setBusyAction('chat')
    try {
      const res = await apiFetch<{ reply: string }>('/api/v1/boards/librarian/chat', {
        method: 'POST',
        body: JSON.stringify({
          board_id: selectedBoardId,
          message: msg,
          history: nextHist.slice(-6),
        }),
      })
      setMessages((prev) => [...prev, { role: 'assistant', content: res.reply }])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Librarian chat failed')
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div
      data-spatial-hud="true"
      className="fixed inset-0 z-50 flex justify-end bg-[#2b171f]/30 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-[#c59b48]/45 bg-[#fffcf9] shadow-2xl"
      >
        {/* Warm Study-Room Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#c59b48]/25 bg-gradient-to-r from-[#fff6f9] via-[#fffcf9] to-[#fbf4e6] px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6b252b] to-[#c59b48] text-white shadow-md">
              <Bot className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                  {isEn ? 'Standby AI Librarian' : 'AI 圖書管理員助手（待命中）'}
                </h3>
                <HelpPopover
                  title={isEn ? 'What Can the Librarian Do?' : '圖書管理員三項協作說明'}
                  description={
                    isEn
                      ? 'The librarian waits quietly until you ask for help on your current whiteboard.'
                      : '管理員不會擅自更動白板或筆記，只會在你主動點擊下方功能或提問時協助：'
                  }
                  bullets={
                    isEn
                      ? [
                          'Suggest Books: searches your library for 2–3 missing perspectives to pin.',
                          'Audit Board: checks for missing counterarguments or conflicting premises.',
                          'Triage Inbox: summarizes drafts from external agents and suggests where to save them.',
                        ]
                      : [
                          '幫我從書庫補書：依目前白板缺口，從大書庫推薦 2～3 篇延伸文獻並說明理由。',
                          '體檢這張白板：檢查是否缺少反方觀點、或文獻前提是否存在衝突。',
                          '整理歸還收件匣：彙整外部助手交回的草稿，建議該貼上白板、收入星圖或存為筆記。',
                        ]
                  }
                />
              </div>
              <p className="text-[11px] text-[#7d5a68]">
                {isEn
                  ? 'Never alters your notes unasked — ready whenever you summon.'
                  : '平時在旁安靜待命，不擅自改寫資料；隨時協助補書與檢核。'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active Whiteboard Context Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#c59b48]/20 bg-[#fbf6ec]/70 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Presentation className="h-3.5 w-3.5 shrink-0 text-[#9d174d]" />
            <span className="text-[#7d5a68] shrink-0">{isEn ? 'Board:' : '目前白板：'}</span>
            {boards.length > 0 && boardId === undefined ? (
              <select
                value={selectedBoardId ?? ''}
                onChange={(e) => setSelectedBoardId(e.target.value || null)}
                className="max-w-[180px] truncate rounded-lg border border-[#c59b48]/40 bg-white px-2 py-1 text-xs font-medium text-[#3d1e2b]"
              >
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.is_active ? `★ ${b.title}` : b.title}
                  </option>
                ))}
              </select>
            ) : (
              <span className="truncate font-semibold text-[#3d1e2b]">{resolvedTitle}</span>
            )}
          </div>
          {boardId === undefined && (
            <button
              type="button"
              onClick={() => {
                onClose()
                setExploreMode(false)
                navigate('/organize')
              }}
              className="text-[11px] font-semibold text-[#9d174d] hover:underline"
            >
              {isEn ? 'Open Whiteboard →' : '打開玻璃白板 →'}
            </button>
          )}
        </div>

        {/* Quick Standby Actions */}
        <div className="grid grid-cols-3 gap-2 border-b border-[#c59b48]/20 px-5 py-3">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleSuggest}
            className="flex flex-col items-center gap-1 rounded-2xl border border-[#c59b48]/35 bg-[#fff8fa] px-2.5 py-2.5 text-[11px] font-medium text-[#5b1831] hover:bg-rose-50 transition disabled:opacity-50"
          >
            {busyAction === 'suggest' ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#d6336c]" />
            ) : (
              <BookPlus className="h-4 w-4 text-[#d6336c]" />
            )}
            <span>{isEn ? 'Suggest Books' : '幫我從書庫補書'}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleAudit}
            className="flex flex-col items-center gap-1 rounded-2xl border border-[#c59b48]/35 bg-[#fffaf0] px-2.5 py-2.5 text-[11px] font-medium text-[#6b3f1c] hover:bg-amber-50 transition disabled:opacity-50"
          >
            {busyAction === 'audit' ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#c59b48]" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[#c59b48]" />
            )}
            <span>{isEn ? 'Audit Board' : '體檢這張白板'}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleTriage}
            className="flex flex-col items-center gap-1 rounded-2xl border border-[#c59b48]/35 bg-[#f7fbff] px-2.5 py-2.5 text-[11px] font-medium text-sky-900 hover:bg-sky-50 transition disabled:opacity-50"
          >
            {busyAction === 'triage' ? (
              <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
            ) : (
              <Inbox className="h-4 w-4 text-sky-600" />
            )}
            <span>{isEn ? 'Triage Inbox' : '整理歸還收件匣'}</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}

          {/* Supplement Suggestions */}
          {suggestions.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#5b1831] flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[#c59b48]" />
                {isEn ? 'Recommended Books from Your Library' : '從你的書庫找到的延伸好書'}
              </div>
              {suggestions.map((s) => {
                const pinned = pinnedIds.has(s.paper_id)
                return (
                  <div
                    key={s.paper_id}
                    className="rounded-2xl border border-[#c59b48]/35 bg-white p-3 shadow-sm space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-semibold text-[#3d1e2b] leading-snug">
                        {s.title}
                      </div>
                      <span className="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-[#9d174d] border border-rose-200">
                        {isEn
                          ? STANCE_LABEL[s.recommended_stance].en
                          : STANCE_LABEL[s.recommended_stance].zh}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6e4556] leading-relaxed">{s.reason}</p>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[10px] text-[#8d6b78]">{s.primary_discipline}</span>
                      <button
                        type="button"
                        disabled={pinned}
                        onClick={() => handlePinSuggestion(s)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#fceef3] px-2.5 py-1 text-[11px] font-semibold text-[#9d174d] hover:bg-rose-200/70 disabled:opacity-60"
                      >
                        {pinned ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            {isEn ? 'Pinned' : '已貼上白板'}
                          </>
                        ) : (
                          <>
                            <BookPlus className="h-3 w-3" />
                            {isEn ? 'Pin to Board' : '貼上白板'}
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Board Audit Results */}
          {auditChecks.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#5b1831]">
                {isEn ? 'Whiteboard Health Check' : '白板結構體檢報告'}
              </div>
              {auditChecks.map((ck, idx) => (
                <div
                  key={idx}
                  className={`rounded-2xl border p-3 text-xs space-y-0.5 ${
                    ck.level === 'warning'
                      ? 'border-amber-300 bg-amber-50/70 text-amber-950'
                      : ck.level === 'ok'
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                      : 'border-[#c59b48]/30 bg-white text-[#3d1e2b]'
                  }`}
                >
                  <div className="font-semibold">{ck.title}</div>
                  <div className="text-[11px] opacity-85 leading-relaxed">{ck.detail}</div>
                </div>
              ))}
              {auditAiNote && (
                <div className="rounded-2xl border border-rose-200 bg-[#fff8fa] p-3 text-xs">
                  <div className="mb-1 text-[11px] font-semibold text-[#9d174d]">
                    {isEn ? 'Librarian Observation' : '管理員深度補充'}
                  </div>
                  <MarkdownMath content={auditAiNote} />
                </div>
              )}
            </div>
          )}

          {/* Inbox Triage */}
          {triageMessage && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3 space-y-2">
              <div className="text-xs font-semibold text-sky-950">{triageMessage}</div>
              {triageItems.map((it) => (
                <div key={it.inbox_id} className="rounded-xl bg-white p-2.5 border border-sky-100 text-[11px]">
                  <div className="font-semibold text-[#3d1e2b]">{it.title}</div>
                  <div className="text-sky-800 mt-0.5">{it.recommendation}</div>
                </div>
              ))}
            </div>
          )}

          {/* Conversation History */}
          {messages.length === 0 && !suggestions.length && !auditChecks.length && !triageMessage && (
            <div className="rounded-2xl border border-dashed border-[#c59b48]/40 bg-[#fbf6ec]/50 p-4 text-xs text-[#6e4556] leading-relaxed">
              {isEn
                ? 'Click any quick button above, or ask me about conflicts, gaps, or books across your library.'
                : '你可以點上方三個按鈕請我協助，或直接問我「這幾篇的前提哪裡衝突？」「我還缺哪類研究視角？」。'}
            </div>
          )}

          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`rounded-2xl px-3.5 py-2.5 text-xs ${
                m.role === 'user'
                  ? 'ml-8 bg-[#fceef3] text-[#4a1226] border border-rose-200'
                  : 'mr-4 bg-white text-[#3d1e2b] border border-[#c59b48]/30 shadow-sm'
              }`}
            >
              {m.role === 'assistant' ? <MarkdownMath content={m.content} /> : m.content}
            </div>
          ))}
        </div>

        {/* Bottom Chat Input */}
        <form
          onSubmit={handleSend}
          className="flex items-center gap-2 border-t border-[#c59b48]/25 bg-[#fbf6ec]/60 px-4 py-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={isEn ? 'Ask your standby librarian...' : '向待命管理員提問…'}
            className="flex-1 rounded-xl border border-[#c59b48]/40 bg-white px-3 py-2 text-xs text-[#3d1e2b] placeholder:text-[#9f7d8b] focus:outline-none focus:ring-2 focus:ring-[#c59b48]/45"
          />
          <button
            type="submit"
            disabled={!input.trim() || busyAction !== null}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-sm hover:brightness-105 disabled:opacity-45"
          >
            {busyAction === 'chat' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
          </button>
        </form>
      </aside>
    </div>
  )
}
