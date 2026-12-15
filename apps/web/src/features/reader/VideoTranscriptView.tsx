import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Languages, Link2, Loader2, Microscope, Play } from 'lucide-react'
import { LanguagePicker } from '../../components/LanguagePicker'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
import { GraphAnchorItem } from '../nebula/types'
import { TranslatedBlockItem } from './PdfReaderView'

interface TranscriptBlock {
  id: string
  block_index: number
  section_path: string
  bbox: { start_sec?: number; end_sec?: number } | null
  content_md: string
}

export type VideoTranslationMode = 'off' | 'bilingual' | 'translated_only'

interface VideoTranscriptViewProps {
  sourceType: 'youtube' | 'bilibili' | string
  externalId: string | null
  sourceUrl: string | null
  blocks: TranscriptBlock[]
  graphAnchors?: GraphAnchorItem[]
  microMd?: string
  isStreamingMicro: boolean
  translationItems: TranslatedBlockItem[] | null
  translating: boolean
  translationMode: VideoTranslationMode
  targetLanguage: string
  onChangeTranslationMode: (mode: VideoTranslationMode) => void
  onChangeTargetLanguage: (lang: string) => void
  onTranslateTranscript: (force?: boolean) => void
  seekRequest: { sec: number; seq: number } | null
  onAnalyzeTranscript: () => void
  onSelectText: (payload: {
    text: string
    blockId: string
    startSec?: number
    top: number
    left: number
  }) => void
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  const h = Math.floor(m / 60)
  const mm = m % 60
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${String(mm).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function VideoTranscriptView({
  sourceType,
  externalId,
  sourceUrl,
  blocks,
  graphAnchors = [],
  microMd,
  isStreamingMicro,
  translationItems,
  translating,
  translationMode,
  targetLanguage,
  onChangeTranslationMode,
  onChangeTargetLanguage,
  onTranslateTranscript,
  seekRequest,
  onAnalyzeTranscript,
  onSelectText,
}: VideoTranscriptViewProps) {
  const t = useI18nStore((s) => s.t)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [activeSec, setActiveSec] = useState<number>(0)
  const [biliSeekSec, setBiliSeekSec] = useState<number>(0)

  const ytId =
    sourceType === 'youtube' && externalId?.startsWith('yt:') ? externalId.slice(3) : null
  const biliId =
    sourceType === 'bilibili' && externalId?.startsWith('bili:') ? externalId.slice(5) : null

  const translationMap = useMemo(() => {
    const m: Record<string, string> = {}
    for (const it of translationItems || []) {
      m[it.block_id] = it.translated.replace(/^\[[\d:]+\]\s*/, '')
    }
    return m
  }, [translationItems])

  const seekTo = (sec: number) => {
    const target = Math.max(0, Math.floor(sec))
    setActiveSec(target)
    if (ytId && iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: 'seekTo', args: [target, true] }),
        '*',
      )
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
        '*',
      )
    } else if (biliId) {
      setBiliSeekSec(target)
    }
  }

  useEffect(() => {
    if (seekRequest) {
      seekTo(seekRequest.sec)
    }
  }, [seekRequest])

  const handleMouseUp = (blk: TranscriptBlock) => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() || ''
    if (text.length < 4 || !sel || sel.rangeCount === 0) return
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    onSelectText({
      text,
      blockId: blk.id,
      startSec: blk.bbox?.start_sec,
      top: Math.max(70, rect.top - 48),
      left: Math.min(window.innerWidth - 300, Math.max(20, rect.left)),
    })
  }

  return (
    <div className="space-y-4">
      {/* Embedded Player */}
      <div className="rounded-2xl border border-[#c59b48]/40 bg-black overflow-hidden shadow-xl">
        {ytId ? (
          <div className="aspect-video w-full">
            <iframe
              ref={iframeRef}
              src={`https://www.youtube.com/embed/${ytId}?enablejsapi=1&rel=0`}
              title="YouTube Player"
              className="w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          </div>
        ) : biliId ? (
          <div className="aspect-video w-full">
            <iframe
              key={biliSeekSec}
              src={`https://player.bilibili.com/player.html?bvid=${biliId}&t=${biliSeekSec}&high_quality=1&danmaku=0`}
              title="Bilibili Player"
              className="w-full h-full"
              allowFullScreen
            />
          </div>
        ) : (
          <div className="p-6 text-xs text-rose-100">
            {t('reader.videoEmbedError')}
            {sourceUrl && (
              <a href={sourceUrl} target="_blank" rel="noreferrer" className="text-sky-300 underline ml-1">
                {t('reader.videoOpenOriginal')}
              </a>
            )}
          </div>
        )}
      </div>

      {/* Transcript + Translation + Micro Analysis */}
      <div className="salon-surface rounded-3xl p-5 space-y-4">
        {/* Translation & Micro Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#c59b48]/25">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[#7d5a68]">{t('reader.videoBarLabel')}</span>
            <LanguagePicker value={targetLanguage} onChange={onChangeTargetLanguage} />

            <div className="flex rounded-lg bg-[#fceef3] p-0.5 border border-rose-200 ml-1">
              {(
                [
                  ['off', t('reader.videoModeOriginal')],
                  ['bilingual', t('reader.videoModeBilingual')],
                  ['translated_only', t('reader.videoModeTranslatedOnly')],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeTranslationMode(m)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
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

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={translating}
              onClick={() => onTranslateTranscript(Boolean(translationItems?.length))}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40 shadow-sm"
            >
              {translating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Languages className="h-3.5 w-3.5" />
              )}
              {translating
                ? t('reader.videoTranslating')
                : translationItems?.length
                ? t('reader.videoRetranslate')
                : t('reader.videoTranslate')}
            </button>

            <button
              type="button"
              onClick={onAnalyzeTranscript}
              disabled={isStreamingMicro}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#d6336c]/35 bg-[#fceef3] px-3 py-1.5 text-xs font-medium text-[#9d174d] hover:bg-rose-100 disabled:opacity-40"
            >
              {isStreamingMicro ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Microscope className="h-3.5 w-3.5" />
              )}
              {microMd ? t('reader.videoViewAnalysis') : t('reader.videoAnalyze')}
            </button>
          </div>
        </div>

        <div className="text-xs text-[#6e4556]">
          💡 {t('reader.videoTip')}
        </div>

        {(microMd || isStreamingMicro) && (
          <div className="rounded-2xl border border-[#c59b48]/35 bg-[#fffcf9] p-4 shadow-sm">
            <div className="text-[11px] font-semibold text-[#d6336c] mb-2">
              {t('reader.videoAnalysisTitle')}
            </div>
            <MarkdownMath content={microMd || t('reader.videoAnalyzing')} />
          </div>
        )}

        <div className="space-y-2.5 select-text">
          {blocks.map((blk) => {
            const start = blk.bbox?.start_sec ?? 0
            const cleanText = blk.content_md.replace(/^\[[\d:]+\]\s*/, '')
            const trText = translationMap[blk.id]
            const isCurrent = Math.abs(activeSec - start) < 5 && activeSec > 0
            return (
              <div
                key={blk.id}
                onMouseUp={() => handleMouseUp(blk)}
                className={`group flex gap-3 rounded-xl border p-3 transition ${
                  isCurrent
                    ? 'border-[#d6336c]/55 bg-[#fceef3]'
                    : 'border-[#c59b48]/25 bg-white/85 hover:border-[#d6336c]/35'
                }`}
              >
                <button
                  type="button"
                  onClick={() => seekTo(start)}
                  className="shrink-0 h-7 inline-flex items-center gap-1 rounded-lg bg-[#fceef3] border border-rose-200 px-2 text-[11px] font-mono text-[#9d174d] hover:bg-[#d6336c] hover:text-white transition"
                  title={t('reader.videoSeekTip')}
                >
                  <Play className="h-2.5 w-2.5" />
                  {formatTime(start)}
                </button>
                <div className="space-y-1.5 flex-1">
                  {translationMode !== 'translated_only' && (
                    <p className="text-sm leading-6 text-[#3d1e2b]">{cleanText}</p>
                  )}
                  {translationMode !== 'off' && trText && (
                    <p
                      className={
                        translationMode === 'translated_only'
                          ? 'text-sm leading-6 text-sky-900'
                          : 'text-xs leading-6 text-sky-800 border-l-2 border-sky-400 pl-2.5'
                      }
                    >
                      {trText}
                    </p>
                  )}
                  {graphAnchors
                    .filter((a) => a.anchor_block_id === blk.id)
                    .map((anc) => (
                      <div
                        key={anc.edge_id}
                        className="mt-1 rounded-xl border border-amber-300/80 bg-[#fffaf0]/95 px-2.5 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex-1 min-w-0">
                          <span className="inline-flex items-center gap-1 rounded bg-[#fceef3] px-1.5 py-0.5 text-[10px] font-semibold text-[#9d174d] mr-1">
                            <Link2 className="h-2.5 w-2.5" />
                            {t(`nebula.relations.${anc.relation_type}`)}
                          </span>
                          <span className="font-semibold text-[#3d1e2b]">《{anc.related_title}》</span>
                          <span className="text-[#5e3646] ml-1">{anc.explanation_md}</span>
                        </div>
                        <Link
                          to={`/papers/${anc.related_paper_id}`}
                          className="shrink-0 text-sky-700 font-semibold hover:underline"
                        >
                          {t('reader.anchorsJump')}
                        </Link>
                      </div>
                    ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
