import { useEffect, useMemo, useRef, useState } from 'react'
import { Languages, Loader2, Microscope, Play } from 'lucide-react'
import { LanguagePicker } from '../../components/LanguagePicker'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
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
      <div className="rounded-2xl border border-slate-800 bg-black overflow-hidden shadow-xl">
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
          <div className="p-6 text-xs text-slate-400">
            {t('reader.videoEmbedError')}
            {sourceUrl && (
              <a href={sourceUrl} target="_blank" rel="noreferrer" className="text-indigo-400 underline ml-1">
                {t('reader.videoOpenOriginal')}
              </a>
            )}
          </div>
        )}
      </div>

      {/* Transcript + Translation + Micro Analysis */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        {/* Translation & Micro Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-400">{t('reader.videoBarLabel')}</span>
            <LanguagePicker value={targetLanguage} onChange={onChangeTargetLanguage} />

            <div className="flex rounded-lg bg-slate-950 p-0.5 border border-slate-800 ml-1">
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
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-300 hover:text-white'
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-40"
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

        <div className="text-xs text-indigo-200">
          💡 {t('reader.videoTip')}
        </div>

        {(microMd || isStreamingMicro) && (
          <div className="rounded-xl border border-violet-500/30 bg-slate-950/85 p-4">
            <div className="text-[11px] font-semibold text-violet-300 mb-2">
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
                    ? 'border-indigo-500/50 bg-indigo-500/10'
                    : 'border-slate-800/80 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => seekTo(start)}
                  className="shrink-0 h-7 inline-flex items-center gap-1 rounded-lg bg-indigo-600/20 border border-indigo-500/30 px-2 text-[11px] font-mono text-indigo-300 hover:bg-indigo-600 hover:text-white transition"
                  title={t('reader.videoSeekTip')}
                >
                  <Play className="h-2.5 w-2.5" />
                  {formatTime(start)}
                </button>
                <div className="space-y-1.5 flex-1">
                  {translationMode !== 'translated_only' && (
                    <p className="text-sm leading-6 text-slate-200">{cleanText}</p>
                  )}
                  {translationMode !== 'off' && trText && (
                    <p
                      className={
                        translationMode === 'translated_only'
                          ? 'text-sm leading-6 text-cyan-100'
                          : 'text-xs leading-6 text-cyan-200 border-l-2 border-cyan-500/60 pl-2.5'
                      }
                    >
                      {trText}
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
