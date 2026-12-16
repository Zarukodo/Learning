import { FormEvent, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Edit3,
  FlaskConical,
  HelpCircle,
  Lightbulb,
  Loader2,
  Network,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { apiFetch, streamTypedSsePost } from '../../api/client'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
import { CollisionDirection, useNebulaStore } from '../../stores/nebulaStore'
import { useSpatialStore } from '../../stores/spatialStore'
import { PaperListItem } from '../library/LibraryPage'
import { InsightCardItem } from '../nebula/types'

type StepKey =
  | 'structure_synthesis'
  | 'grafting_hypothesis'
  | 'conflict_audit'
  | 'question_tree'

const STEP_ORDER: StepKey[] = [
  'structure_synthesis',
  'grafting_hypothesis',
  'conflict_audit',
  'question_tree',
]

interface QuestionItem {
  title: string
  hypothesis: string
  metrics_and_baseline: string
  pilot_direction: string
}

interface CollisionResultPayload {
  suggested_title: string
  source_paper_ids: string[]
  model_used: string
  steps: Record<StepKey, string>
  conflicts_summary: string[]
  question_tree: QuestionItem[]
  synthesis_takeaway: string
  content_md: string
}

interface ModelMetaInfo {
  provider: string
  provider_name: string
  model: string
  deployment: string
  is_flagship_recommended: boolean
  advisory_note: string
}

export function CollisionPage() {
  const [params] = useSearchParams()
  const { t, locale } = useI18nStore()
  const isEn = locale === 'en'
  const {
    compareSlotA,
    compareSlotB,
    compareDirection,
    collisionGuideDismissed,
    setSlotA,
    setSlotB,
    setCompareDirection,
    markCollisionGuideDismissed,
  } = useNebulaStore()

  const [papers, setPapers] = useState<PaperListItem[]>([])
  const [insights, setInsights] = useState<InsightCardItem[]>([])
  const [loadingInit, setLoadingInit] = useState(true)

  const [paperAId, setPaperAId] = useState<string>(params.get('a') || compareSlotA?.id || '')
  const [paperBId, setPaperBId] = useState<string>(params.get('b') || compareSlotB?.id || '')
  const [direction, setDirection] = useState<CollisionDirection>(
    (params.get('dir') as CollisionDirection) || compareDirection || 'a_to_b',
  )
  const [userPrompt, setUserPrompt] = useState('')

  const [modelMeta, setModelMeta] = useState<ModelMetaInfo | null>(null)
  const [running, setRunning] = useState(false)
  const [activeStep, setActiveStep] = useState<StepKey | null>(null)
  const [completedSteps, setCompletedSteps] = useState<Set<StepKey>>(new Set())
  const [stepBuffers, setStepBuffers] = useState<Record<StepKey, string>>({
    structure_synthesis: '',
    grafting_hypothesis: '',
    conflict_audit: '',
    question_tree: '',
  })
  const [result, setResult] = useState<CollisionResultPayload | null>(null)
  const [error, setError] = useState('')

  // Save as Insight Card state
  const [cardTitle, setCardTitle] = useState('')
  const [cardType, setCardType] = useState<'collision_synthesis' | 'research_question_tree'>(
    'collision_synthesis',
  )
  const [savingCard, setSavingCard] = useState(false)
  const [savedCard, setSavedCard] = useState<InsightCardItem | null>(null)
  const [lifecyclePromptDone, setLifecyclePromptDone] = useState<{ a?: boolean; b?: boolean }>({})

  // Archive editing state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editMd, setEditMd] = useState('')
  const [guideOpen, setGuideOpen] = useState(() => !collisionGuideDismissed)

  const toggleGuide = () => {
    setGuideOpen((prev) => {
      if (prev) markCollisionGuideDismissed()
      return !prev
    })
  }

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoadingInit(true)
      try {
        const [paperList, settingsRes, insightList] = await Promise.all([
          apiFetch<PaperListItem[]>('/api/v1/papers'),
          apiFetch<{
            task_configs: Record<string, { provider: string; model: string; deployment: string }>
            providers: Array<{ id: string; name: string; deployment: string }>
          }>(`/api/v1/settings/models?lang=${encodeURIComponent(locale)}`).catch(() => null),
          apiFetch<InsightCardItem[]>('/api/v1/insights').catch(() => []),
        ])
        if (cancelled) return
        const readyPapers = paperList.filter((p) => p.parse_status === 'ready')
        setPapers(readyPapers)
        setInsights(insightList)

        const qA = params.get('a') || compareSlotA?.id || ''
        const qB = params.get('b') || compareSlotB?.id || ''
        if (!qA && readyPapers.length >= 1) setPaperAId(readyPapers[0].id)
        if (!qB && readyPapers.length >= 2) {
          const second = readyPapers.find((p) => p.id !== (qA || readyPapers[0].id))
          if (second) setPaperBId(second.id)
        }

        if (settingsRes?.task_configs?.collision_synthesis) {
          const cfg = settingsRes.task_configs.collision_synthesis
          const prov = settingsRes.providers?.find((p) => p.id === cfg.provider)
          const dep = cfg.deployment || prov?.deployment || 'cloud'
          const mdlLow = (cfg.model || '').toLowerCase()
          const isFlagship =
            dep === 'cloud' &&
            !['lite', 'nano', '8b', '7b', '3b', '1b'].some((tok) => mdlLow.includes(tok))
          setModelMeta({
            provider: cfg.provider,
            provider_name: prov?.name || cfg.provider,
            model: cfg.model,
            deployment: dep,
            is_flagship_recommended: isFlagship,
            advisory_note: isFlagship
              ? t('collision.modelFlagshipOk')
              : t('collision.modelAdvisoryWarn'),
          })
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('common.unknownError'))
        }
      } finally {
        if (!cancelled) setLoadingInit(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [locale])

  const paperA = useMemo(() => papers.find((p) => p.id === paperAId) || null, [papers, paperAId])
  const paperB = useMemo(() => papers.find((p) => p.id === paperBId) || null, [papers, paperBId])

  useEffect(() => {
    if (paperA) {
      setSlotA({
        id: paperA.id,
        title: paperA.title,
        primary_discipline: paperA.primary_discipline,
        lifecycle_stage: paperA.lifecycle_stage,
      })
    }
  }, [paperA?.id])

  useEffect(() => {
    if (paperB) {
      setSlotB({
        id: paperB.id,
        title: paperB.title,
        primary_discipline: paperB.primary_discipline,
        lifecycle_stage: paperB.lifecycle_stage,
      })
    }
  }, [paperB?.id])

  const handleRunCollision = async (e: FormEvent) => {
    e.preventDefault()
    if (!paperAId || !paperBId || paperAId === paperBId) {
      setError(t('collision.pickTwoDistinctError'))
      return
    }
    setRunning(true)
    setError('')
    setResult(null)
    setSavedCard(null)
    setLifecyclePromptDone({})
    setCompletedSteps(new Set())
    setActiveStep('structure_synthesis')
    setStepBuffers({
      structure_synthesis: '',
      grafting_hypothesis: '',
      conflict_audit: '',
      question_tree: '',
    })

    try {
      await streamTypedSsePost<Record<string, any>>(
        '/api/v1/collision/run',
        {
          paper_a_id: paperAId,
          paper_b_id: paperBId,
          direction,
          user_prompt: userPrompt.trim(),
        },
        (ev) => {
          if (ev.event === 'model_meta') {
            setModelMeta({
              provider: ev.provider,
              provider_name: ev.provider_name,
              model: ev.model,
              deployment: ev.deployment,
              is_flagship_recommended: ev.is_flagship_recommended,
              advisory_note: ev.advisory_note,
            })
          } else if (ev.event === 'step_start') {
            setActiveStep(ev.step_key as StepKey)
          } else if (ev.event === 'step_delta') {
            const k = ev.step_key as StepKey
            setStepBuffers((prev) => ({
              ...prev,
              [k]: (prev[k] || '') + (ev.delta || ''),
            }))
          } else if (ev.event === 'step_complete') {
            const k = ev.step_key as StepKey
            setCompletedSteps((prev) => {
              const next = new Set(prev)
              next.add(k)
              return next
            })
            if (ev.content_md) {
              setStepBuffers((prev) => ({ ...prev, [k]: ev.content_md }))
            }
          } else if (ev.event === 'collision_result' && ev.result) {
            setResult(ev.result as CollisionResultPayload)
            setCardTitle(ev.result.suggested_title || '')
          }
        },
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : t('collision.runError'))
    } finally {
      setRunning(false)
      setActiveStep(null)
    }
  }

  const handleSaveInsightCard = async () => {
    if (!result) return
    setSavingCard(true)
    setError('')
    try {
      const res = await apiFetch<{ card: InsightCardItem }>('/api/v1/insights', {
        method: 'POST',
        body: JSON.stringify({
          title: cardTitle.trim() || result.suggested_title,
          card_type: cardType,
          content_md: result.content_md,
          content_json: {
            direction,
            model_used: result.model_used,
            steps: result.steps,
            conflicts_summary: result.conflicts_summary,
            question_tree: result.question_tree,
            synthesis_takeaway: result.synthesis_takeaway,
          },
          source_paper_ids: result.source_paper_ids,
        }),
      })
      setSavedCard(res.card)
      setInsights((prev) => [res.card, ...prev])
    } catch (err) {
      setError(err instanceof Error ? err.message : t('collision.saveInsightError'))
    } finally {
      setSavingCard(false)
    }
  }

  const markPaperTransformed = async (which: 'a' | 'b' | 'both') => {
    const targets: Array<{ key: 'a' | 'b'; id: string }> = []
    if ((which === 'a' || which === 'both') && paperAId) targets.push({ key: 'a', id: paperAId })
    if ((which === 'b' || which === 'both') && paperBId) targets.push({ key: 'b', id: paperBId })

    try {
      await Promise.all(
        targets.map((tgt) =>
          apiFetch(`/api/v1/papers/${tgt.id}/lifecycle`, {
            method: 'PATCH',
            body: JSON.stringify({ lifecycle_stage: 'transformed' }),
          }),
        ),
      )
      setPapers((prev) =>
        prev.map((p) =>
          targets.some((tgt) => tgt.id === p.id) ? { ...p, lifecycle_stage: 'transformed' } : p,
        ),
      )
      setLifecyclePromptDone((prev) => ({
        a: prev.a || which === 'a' || which === 'both',
        b: prev.b || which === 'b' || which === 'both',
      }))
      void useSpatialStore.getState().refreshShelves()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    }
  }

  const handleSaveArchivedEdit = async (cardId: string) => {
    try {
      const updated = await apiFetch<InsightCardItem>(`/api/v1/insights/${cardId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: editTitle, content_md: editMd }),
      })
      setInsights((prev) => prev.map((c) => (c.id === cardId ? updated : c)))
      setEditingId(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    }
  }

  const handleDeleteArchived = async (cardId: string) => {
    try {
      await apiFetch(`/api/v1/insights/${cardId}`, { method: 'DELETE' })
      setInsights((prev) => prev.filter((c) => c.id !== cardId))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    }
  }

  const stepTitle = (k: StepKey) => t(`collision.steps.${k}`)

  if (loadingInit) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="salon-surface rounded-2xl px-6 py-4 flex items-center gap-2 text-sm text-[#5e3646]">
          <Loader2 className="h-5 w-5 animate-spin text-[#d6336c]" />
          <span>{t('common.loading')}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-8 space-y-6">
      {/* Header + Model Advisory Banner */}
      <div className="salon-surface rounded-3xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9d174d]">
              <FlaskConical className="h-4 w-4 text-[#d6336c]" />
              <span>{t('collision.badge')}</span>
            </div>
            <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#3d1e2b]">
              {t('collision.title')}
            </h1>
            <p className="text-xs text-[#6e4556]">{t('collision.subtitle')}</p>
            <button
              type="button"
              onClick={toggleGuide}
              className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-sky-300/70 bg-sky-50/90 px-3 py-1 text-[11px] font-semibold text-sky-900 hover:bg-sky-100 transition"
            >
              <HelpCircle className="h-3.5 w-3.5 text-sky-700" />
              <span>{t('collision.guideBtn')}</span>
              {guideOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          </div>

          {/* Active Reasoning Engine Pill (Phase 3 Spec 4.3) */}
          {modelMeta && (
            <div
              className={`rounded-2xl border px-4 py-2.5 text-xs space-y-1 max-w-md ${
                modelMeta.is_flagship_recommended
                  ? 'border-sky-300 bg-sky-50/85 text-sky-950'
                  : 'border-amber-300 bg-amber-50 text-amber-950'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Cpu className="h-3.5 w-3.5" />
                  {t('collision.activeEngine', {
                    provider: modelMeta.provider_name,
                    model: modelMeta.model,
                  })}
                </span>
                <Link
                  to="/settings/models"
                  className="underline font-semibold text-[#d6336c] shrink-0"
                >
                  {t('collision.changeModelLink')}
                </Link>
              </div>
              <p className="text-[11px] opacity-85 leading-snug">{modelMeta.advisory_note}</p>
            </div>
          )}
        </div>

        {/* Collapsible Plain-Language 4-Step Guide & Real Example */}
        {guideOpen && (
          <div className="rounded-2xl border border-sky-200 bg-sky-50/75 p-4 space-y-3 text-xs text-[#3d1e2b]">
            <div className="font-bold text-sky-950">{t('collision.guideTitle')}</div>
            <div className="rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] px-3.5 py-2.5 text-[11px] text-[#5b1831] leading-relaxed">
              {t('collision.guideExample')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {(
                [
                  ['structure_synthesis', t('collision.guideStep1Desc')],
                  ['grafting_hypothesis', t('collision.guideStep2Desc')],
                  ['conflict_audit', t('collision.guideStep3Desc')],
                  ['question_tree', t('collision.guideStep4Desc')],
                ] as const
              ).map(([sk, desc], idx) => (
                <div key={sk} className="rounded-xl border border-sky-200/80 bg-white p-3 space-y-1">
                  <div className="font-bold text-[#9d174d]">
                    {idx + 1}. {stepTitle(sk)}
                  </div>
                  <p className="text-[11px] text-[#5e3646] leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Paper A & Paper B Pickers + Direction */}
        <form onSubmit={handleRunCollision} className="space-y-3 pt-2 border-t border-[#c59b48]/25">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-[#d6336c] flex items-center justify-between gap-2">
                <span>{t('collision.paperALabel')}</span>
                <span className="font-normal text-[#7d5a68]">{t('collision.paperARoleHint')}</span>
              </label>
              <select
                value={paperAId}
                onChange={(e) => setPaperAId(e.target.value)}
                disabled={running}
                className="w-full rounded-xl border border-[#c59b48]/40 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              >
                <option value="">{t('collision.selectPaperPlaceholder')}</option>
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.primary_discipline}] {p.title}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={running}
              onClick={() => {
                const prevA = paperAId
                setPaperAId(paperBId)
                setPaperBId(prevA)
              }}
              className="mt-5 rounded-xl border border-[#c59b48]/40 bg-white p-2 text-[#5e3646] hover:bg-rose-50"
              title={t('nebula.swapSlotsTooltip')}
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-sky-700 flex items-center justify-between gap-2">
                <span>{t('collision.paperBLabel')}</span>
                <span className="font-normal text-[#7d5a68]">{t('collision.paperBRoleHint')}</span>
              </label>
              <select
                value={paperBId}
                onChange={(e) => setPaperBId(e.target.value)}
                disabled={running}
                className="w-full rounded-xl border border-[#c59b48]/40 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              >
                <option value="">{t('collision.selectPaperPlaceholder')}</option>
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.primary_discipline}] {p.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['a_to_b', t('collision.dirAtoB')],
                  ['b_to_a', t('collision.dirBtoA')],
                  ['bidirectional', t('collision.dirBidirectional')],
                ] as const
              ).map(([dirKey, lbl]) => (
                <button
                  key={dirKey}
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setDirection(dirKey)
                    setCompareDirection(dirKey)
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    direction === dirKey
                      ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] shadow-2xs'
                      : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              disabled={running}
              placeholder={t('collision.userPromptPlaceholder')}
              className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-xs text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
            />

            <button
              type="submit"
              disabled={running || !paperAId || !paperBId || paperAId === paperBId}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2.5 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 disabled:opacity-40 transition whitespace-nowrap"
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {running ? t('collision.runningBtn') : t('collision.runBtn')}
            </button>
          </div>
        </form>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          <span>⚠️ {error}</span>
          <Link to="/settings/models" className="underline font-semibold text-[#d6336c]">
            {t('reader.gotoApiSettings')}
          </Link>
        </div>
      )}

      {/* Three-Column Synthesis Workspace: Paper A | 4-Step Stream | Paper B */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Paper A Summary Card */}
        <div className="xl:col-span-3 salon-surface rounded-3xl p-4 space-y-3">
          <div className="flex items-center justify-between text-[11px] font-bold text-[#d6336c]">
            <span>PAPER A</span>
            {paperA && (
              <span className="rounded-md bg-[#fceef3] px-2 py-0.5 text-[10px] text-[#9d174d]">
                {paperA.primary_discipline}
              </span>
            )}
          </div>
          {paperA ? (
            <>
              <Link
                to={`/papers/${paperA.id}`}
                className="font-serif-display text-sm font-bold text-[#3d1e2b] hover:text-[#d6336c] block"
              >
                {paperA.title}
              </Link>
              {paperA.macro_hook && (
                <div className="rounded-xl bg-[#fceef3]/80 p-2.5 text-[11px] text-[#5b1831] leading-relaxed">
                  💡 {paperA.macro_hook}
                </div>
              )}
              <p className="text-[11px] text-[#5e3646] leading-relaxed line-clamp-6">
                {paperA.abstract || t('library.abstractFallback')}
              </p>
            </>
          ) : (
            <p className="text-xs text-[#7d5a68]">{t('collision.selectPaperPlaceholder')}</p>
          )}
        </div>

        {/* Center: 4-Step Streaming Synthesis Canvas */}
        <div className="xl:col-span-6 space-y-4">
          {/* 4-Step Progress Bar */}
          <div className="salon-surface rounded-2xl p-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {STEP_ORDER.map((sk, idx) => {
              const isDone = completedSteps.has(sk)
              const isCurr = activeStep === sk
              return (
                <div
                  key={sk}
                  className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] transition ${
                    isCurr
                      ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] font-semibold'
                      : isDone
                      ? 'border-sky-300 bg-sky-50 text-sky-900 font-medium'
                      : 'border-[#c59b48]/25 bg-white/70 text-[#7d5a68]'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                  ) : isCurr ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#d6336c] shrink-0" />
                  ) : (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-rose-100 text-[10px] font-bold text-[#9d174d] shrink-0">
                      {idx + 1}
                    </span>
                  )}
                  <span className="truncate">{stepTitle(sk)}</span>
                </div>
              )
            })}
          </div>

          {!running &&
          !stepBuffers.structure_synthesis &&
          !stepBuffers.grafting_hypothesis &&
          !stepBuffers.conflict_audit &&
          !stepBuffers.question_tree ? (
            <div className="salon-surface rounded-3xl p-10 text-center space-y-3">
              <Sparkles className="mx-auto h-8 w-8 text-[#c59b48]" />
              <h2 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                {t('collision.idleTitle')}
              </h2>
              <p className="text-xs text-[#6e4556] max-w-md mx-auto leading-relaxed">
                {t('collision.idleDesc')}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Step 1 */}
              {(stepBuffers.structure_synthesis || activeStep === 'structure_synthesis') && (
                <section className="salon-surface rounded-3xl p-5 space-y-2.5">
                  <div className="text-xs font-bold text-[#5b1831]">
                    1. {stepTitle('structure_synthesis')}
                  </div>
                  <div className="text-xs">
                    <MarkdownMath content={stepBuffers.structure_synthesis || '...'} />
                  </div>
                </section>
              )}

              {/* Step 2 */}
              {(stepBuffers.grafting_hypothesis || activeStep === 'grafting_hypothesis') && (
                <section className="salon-surface rounded-3xl p-5 space-y-2.5">
                  <div className="text-xs font-bold text-sky-800">
                    2. {stepTitle('grafting_hypothesis')}
                  </div>
                  <div className="text-xs">
                    <MarkdownMath content={stepBuffers.grafting_hypothesis || '...'} />
                  </div>
                </section>
              )}

              {/* Step 3: Harsh Reviewer Conflict Audit */}
              {(stepBuffers.conflict_audit || activeStep === 'conflict_audit') && (
                <section className="rounded-3xl border-2 border-amber-300 bg-gradient-to-br from-amber-50/90 to-rose-50/80 p-5 space-y-2.5 shadow-md">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                    <ShieldAlert className="h-4 w-4 text-rose-600" />
                    <span>3. {stepTitle('conflict_audit')}</span>
                  </div>
                  <div className="text-xs text-[#3d1e2b]">
                    <MarkdownMath content={stepBuffers.conflict_audit || '...'} />
                  </div>
                </section>
              )}

              {/* Step 4: Research Question Tree */}
              {(stepBuffers.question_tree || activeStep === 'question_tree') && (
                <section className="salon-surface rounded-3xl border-purple-300/60 p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-purple-900">
                    <Lightbulb className="h-4 w-4 text-purple-600" />
                    <span>4. {stepTitle('question_tree')}</span>
                  </div>

                  {result?.question_tree && result.question_tree.length > 0 ? (
                    <div className="space-y-3">
                      {result.synthesis_takeaway && (
                        <div className="rounded-2xl border border-purple-200 bg-purple-50/75 p-3 text-xs text-purple-950">
                          {result.synthesis_takeaway}
                        </div>
                      )}
                      {result.question_tree.map((q, i) => (
                        <div
                          key={i}
                          className="rounded-2xl border border-[#c59b48]/35 bg-white/95 p-4 space-y-1.5 text-xs shadow-2xs"
                        >
                          <div className="font-serif-display text-sm font-bold text-[#3d1e2b]">
                            {isEn ? `Q${i + 1}. ` : `子題 ${i + 1}：`}
                            {q.title}
                          </div>
                          <div>
                            <strong className="text-[#9d174d]">
                              {t('collision.qHypothesis')}：
                            </strong>
                            <span className="text-[#4e2d3b]">{q.hypothesis}</span>
                          </div>
                          <div>
                            <strong className="text-sky-800">{t('collision.qMetrics')}：</strong>
                            <span className="text-[#4e2d3b]">{q.metrics_and_baseline}</span>
                          </div>
                          <div className="rounded-xl bg-[#fffaf0] border border-[#c59b48]/30 px-3 py-1.5 text-[#754f11]">
                            <strong>{t('collision.qPilot')}：</strong>
                            {q.pilot_direction}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs">
                      <MarkdownMath content={stepBuffers.question_tree || '...'} />
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* Bottom Save as Insight Card & Lifecycle Transition Prompt */}
          {result && (
            <div className="salon-surface rounded-3xl border-purple-300/70 p-5 space-y-4">
              {!savedCard ? (
                <>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                        <BookmarkPlus className="h-4 w-4 text-purple-600" />
                        {t('collision.saveCardTitle')}
                      </span>
                      <select
                        value={cardType}
                        onChange={(e) =>
                          setCardType(
                            e.target.value as 'collision_synthesis' | 'research_question_tree',
                          )
                        }
                        className="rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-1 text-xs text-[#3d1e2b]"
                      >
                        <option value="collision_synthesis">{t('collision.typeSynthesis')}</option>
                        <option value="research_question_tree">{t('collision.typeQuestionTree')}</option>
                      </select>
                    </div>
                    <p className="text-[11px] text-[#6e4556]">{t('collision.saveCardHint')}</p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={cardTitle}
                      onChange={(e) => setCardTitle(e.target.value)}
                      placeholder={t('collision.cardTitlePlaceholder')}
                      className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-xs text-[#3d1e2b]"
                    />
                    <button
                      type="button"
                      disabled={savingCard}
                      onClick={handleSaveInsightCard}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-[#d6336c] px-4 py-2 text-xs font-semibold text-white shadow-md hover:brightness-105 disabled:opacity-50"
                    >
                      {savingCard ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <BookmarkPlus className="h-3.5 w-3.5" />
                      )}
                      {t('collision.saveCardBtn')}
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-sky-900">
                    <span className="inline-flex items-center gap-1.5">
                      <Check className="h-4 w-4 text-sky-600" />
                      {t('collision.savedBanner', { title: savedCard.title })}
                    </span>
                    <Link
                      to="/nebula"
                      className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                    >
                      <Network className="h-3.5 w-3.5" />
                      {t('collision.viewInNebulaBtn')}
                    </Link>
                  </div>

                  {/* Phase 3 Spec 4.2: Ask whether to mark source papers as transformed */}
                  <div className="rounded-2xl border border-[#c59b48]/40 bg-[#fffaf0] p-3.5 space-y-2.5 text-xs">
                    <div className="font-semibold text-[#754f11]">
                      {t('collision.markTransformedPrompt')}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {paperA && (
                        <button
                          type="button"
                          disabled={lifecyclePromptDone.a || paperA.lifecycle_stage === 'transformed'}
                          onClick={() => markPaperTransformed('a')}
                          className="rounded-xl border border-[#c59b48]/45 bg-white px-3 py-1.5 text-[11px] font-medium text-[#4e2d3b] hover:bg-amber-100/70 disabled:opacity-50"
                        >
                          {paperA.lifecycle_stage === 'transformed' || lifecyclePromptDone.a
                            ? `✓ A (${paperA.title.slice(0, 18)})`
                            : t('collision.markABtn')}
                        </button>
                      )}
                      {paperB && (
                        <button
                          type="button"
                          disabled={lifecyclePromptDone.b || paperB.lifecycle_stage === 'transformed'}
                          onClick={() => markPaperTransformed('b')}
                          className="rounded-xl border border-[#c59b48]/45 bg-white px-3 py-1.5 text-[11px] font-medium text-[#4e2d3b] hover:bg-amber-100/70 disabled:opacity-50"
                        >
                          {paperB.lifecycle_stage === 'transformed' || lifecyclePromptDone.b
                            ? `✓ B (${paperB.title.slice(0, 18)})`
                            : t('collision.markBBtn')}
                        </button>
                      )}
                      {paperA && paperB && (
                        <button
                          type="button"
                          disabled={
                            (lifecyclePromptDone.a && lifecyclePromptDone.b) ||
                            (paperA.lifecycle_stage === 'transformed' &&
                              paperB.lifecycle_stage === 'transformed')
                          }
                          onClick={() => markPaperTransformed('both')}
                          className="rounded-xl bg-[#c59b48] px-3 py-1.5 text-[11px] font-semibold text-white hover:brightness-105 disabled:opacity-50"
                        >
                          {t('collision.markBothBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Paper B Summary Card */}
        <div className="xl:col-span-3 salon-surface rounded-3xl p-4 space-y-3">
          <div className="flex items-center justify-between text-[11px] font-bold text-sky-700">
            <span>PAPER B</span>
            {paperB && (
              <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] text-sky-800 border border-sky-200">
                {paperB.primary_discipline}
              </span>
            )}
          </div>
          {paperB ? (
            <>
              <Link
                to={`/papers/${paperB.id}`}
                className="font-serif-display text-sm font-bold text-[#3d1e2b] hover:text-[#d6336c] block"
              >
                {paperB.title}
              </Link>
              {paperB.macro_hook && (
                <div className="rounded-xl bg-sky-50/80 p-2.5 text-[11px] text-sky-950 leading-relaxed">
                  💡 {paperB.macro_hook}
                </div>
              )}
              <p className="text-[11px] text-[#5e3646] leading-relaxed line-clamp-6">
                {paperB.abstract || t('library.abstractFallback')}
              </p>
            </>
          ) : (
            <p className="text-xs text-[#7d5a68]">{t('collision.selectPaperPlaceholder')}</p>
          )}
        </div>
      </div>

      {/* Saved Insight Cards Archive */}
      {insights.length > 0 && (
        <section className="salon-surface rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b] flex items-center gap-2">
              <Lightbulb className="h-4 w-4 text-purple-600" />
              {t('collision.archiveTitle', { count: insights.length })}
            </h2>
            <Link
              to="/nebula"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#d6336c] hover:underline"
            >
              {t('collision.viewInNebulaBtn')}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {insights.map((card) => (
              <div
                key={card.id}
                className="rounded-2xl border border-[#c59b48]/30 bg-white/95 p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="rounded-md bg-purple-50 border border-purple-200 px-2 py-0.5 text-[10px] font-medium text-purple-800">
                      {card.card_type}
                    </span>
                    <h3 className="font-serif-display text-sm font-bold text-[#3d1e2b] mt-1">
                      {card.title}
                    </h3>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (editingId === card.id) {
                          setEditingId(null)
                        } else {
                          setEditingId(card.id)
                          setEditTitle(card.title)
                          setEditMd(card.content_md)
                        }
                      }}
                      className="rounded-lg p-1 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteArchived(card.id)}
                      className="rounded-lg p-1 text-[#7d5a68] hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {editingId === card.id ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs"
                    />
                    <textarea
                      rows={5}
                      value={editMd}
                      onChange={(e) => setEditMd(e.target.value)}
                      className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveArchivedEdit(card.id)}
                      className="rounded-xl bg-[#d6336c] px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      {t('common.save')}
                    </button>
                  </div>
                ) : (
                  <div className="max-h-48 overflow-y-auto text-xs pr-1">
                    <MarkdownMath content={card.content_md} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
