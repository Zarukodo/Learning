import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Cloud, Compass, Cpu, Plus, Sparkles, X } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'
import { useI18nStore } from '../../stores/i18nStore'

export function OnboardingPage() {
  const { user, fetchMe } = useAuthStore()
  const { locale, t, tArray } = useI18nStore()
  const navigate = useNavigate()

  const presetInterests = tArray('onboarding.presetInterests')
  const presetFamiliar = tArray('onboarding.presetFamiliar')

  const [step, setStep] = useState(1)
  const [interests, setInterests] = useState<string[]>([])
  const [customInterest, setCustomInterest] = useState('')
  const [familiar, setFamiliar] = useState<string[]>([])
  const [customFamiliar, setCustomFamiliar] = useState('')
  const [bgNote, setBgNote] = useState('')
  const [style, setStyle] = useState<'intuition_first' | 'rigor_first'>('intuition_first')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (user) {
      if (user.interest_domains?.length) setInterests(user.interest_domains)
      if (user.familiar_domains?.length) setFamiliar(user.familiar_domains)
      if (user.familiar_background_note) setBgNote(user.familiar_background_note)
      if (user.reading_preferences?.style === 'rigor_first') setStyle('rigor_first')
    }
  }, [user])

  const toggleTag = (list: string[], setList: (v: string[]) => void, item: string) => {
    if (list.includes(item)) {
      setList(list.filter((x) => x !== item))
    } else {
      setList([...list, item])
    }
  }

  const addCustomTag = (
    input: string,
    setInput: (v: string) => void,
    list: string[],
    setList: (v: string[]) => void,
  ) => {
    const clean = input.trim()
    if (!clean) return
    if (!list.includes(clean)) setList([...list, clean])
    setInput('')
  }

  const handleComplete = async () => {
    if (interests.length === 0) {
      setStep(1)
      setError(t('onboarding.needInterestError'))
      return
    }
    if (familiar.length === 0) {
      setStep(2)
      setError(t('onboarding.needFamiliarError'))
      return
    }
    setSaving(true)
    setError('')
    try {
      await apiFetch('/api/v1/profile/onboarding', {
        method: 'PUT',
        body: JSON.stringify({
          interest_domains: interests,
          familiar_domains: familiar,
          familiar_background_note: bgNote,
          reading_preferences: {
            style,
            language: locale,
            preserve_english_terms: true,
          },
          model_mode: 'cloud_default',
        }),
      })
      await fetchMe()
      navigate('/library')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('onboarding.saveError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14 space-y-6">
      <div className="salon-surface rounded-3xl p-6 text-center">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-[#c59b48]/45 bg-[#fffcf9]/90 px-3.5 py-1 text-xs font-medium text-[#881337] mb-3 shadow-sm">
          <Sparkles className="h-3.5 w-3.5 text-[#c59b48]" />
          {t('onboarding.badge', { step })}
        </div>
        <h1 className="font-serif-display text-2xl sm:text-3xl font-bold text-[#3d1e2b]">{t('onboarding.title')}</h1>
        <p className="mt-2 text-sm text-[#5e3646]">
          {t('onboarding.subtitle')}
        </p>

        {/* Step Indicator */}
        <div className="mt-5 flex items-center justify-center gap-3">
          {[1, 2, 3].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStep(s)}
              className={`h-2 rounded-full transition-all ${
                s === step
                  ? 'w-12 bg-gradient-to-r from-[#d6336c] to-[#ec4899]'
                  : s < step
                  ? 'w-8 bg-[#c59b48]/70'
                  : 'w-8 bg-rose-200/70'
              }`}
            />
          ))}
        </div>
      </div>

      <div className="salon-surface rounded-3xl p-6 sm:p-8">
        {step === 1 && (
          <div className="space-y-5">
            <div className="flex items-start gap-3">
              <Compass className="h-6 w-6 text-[#d6336c] shrink-0 mt-0.5" />
              <div>
                <h2 className="font-serif-display text-lg font-semibold text-[#3d1e2b]">{t('onboarding.step1Title')}</h2>
                <p className="text-xs text-[#7d5a68] mt-1">
                  {t('onboarding.step1Hint')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {presetInterests.map((tag) => {
                const active = interests.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(interests, setInterests, tag)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition ${
                      active
                        ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-md shadow-rose-500/20'
                        : 'border border-[#c59b48]/35 bg-white/85 text-[#4e2d3b] hover:border-[#d6336c]/60 hover:bg-rose-50'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {tag}
                  </button>
                )
              })}
              {interests
                .filter((item) => !presetInterests.includes(item))
                .map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3.5 py-1.5 text-sm text-white shadow-sm"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => toggleTag(interests, setInterests, tag)}
                      className="hover:text-rose-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
            </div>

            <div className="flex gap-2 pt-2">
              <input
                type="text"
                value={customInterest}
                onChange={(e) => setCustomInterest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustomTag(customInterest, setCustomInterest, interests, setInterests)
                  }
                }}
                placeholder={t('onboarding.customInterestPlaceholder')}
                className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => addCustomTag(customInterest, setCustomInterest, interests, setInterests)}
                className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/40 bg-[#fffaf6] px-3.5 py-2 text-sm text-[#4e2d3b] hover:bg-rose-50"
              >
                <Plus className="h-4 w-4" /> {t('onboarding.add')}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="flex items-start gap-3">
              <Sparkles className="h-6 w-6 text-[#c59b48] shrink-0 mt-0.5" />
              <div>
                <h2 className="font-serif-display text-lg font-semibold text-[#3d1e2b]">{t('onboarding.step2Title')}</h2>
                <p className="text-xs text-[#7d5a68] mt-1">
                  {t('onboarding.step2Hint')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {presetFamiliar.map((tag) => {
                const active = familiar.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(familiar, setFamiliar, tag)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition ${
                      active
                        ? 'bg-gradient-to-r from-[#0284c7] to-[#38bdf8] text-white shadow-md shadow-sky-500/20'
                        : 'border border-[#c59b48]/35 bg-white/85 text-[#4e2d3b] hover:border-sky-400 hover:bg-sky-50/50'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {tag}
                  </button>
                )
              })}
              {familiar
                .filter((item) => !presetFamiliar.includes(item))
                .map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1.5 rounded-full bg-sky-600 px-3.5 py-1.5 text-sm text-white shadow-sm"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => toggleTag(familiar, setFamiliar, tag)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={customFamiliar}
                onChange={(e) => setCustomFamiliar(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustomTag(customFamiliar, setCustomFamiliar, familiar, setFamiliar)
                  }
                }}
                placeholder={t('onboarding.customFamiliarPlaceholder')}
                className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => addCustomTag(customFamiliar, setCustomFamiliar, familiar, setFamiliar)}
                className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/40 bg-[#fffaf6] px-3.5 py-2 text-sm text-[#4e2d3b] hover:bg-rose-50"
              >
                <Plus className="h-4 w-4" /> {t('onboarding.add')}
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                {t('onboarding.bgNoteLabel')}
              </label>
              <textarea
                rows={2}
                value={bgNote}
                onChange={(e) => setBgNote(e.target.value)}
                placeholder={t('onboarding.bgNotePlaceholder')}
                className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-serif-display text-lg font-semibold text-[#3d1e2b]">{t('onboarding.step3Title')}</h2>
              <p className="text-xs text-[#7d5a68] mt-1">
                {t('onboarding.step3Hint')}
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setStyle('intuition_first')}
                className={`rounded-2xl border p-4 text-left transition ${
                  style === 'intuition_first'
                    ? 'border-[#d6336c] bg-[#fceef3] shadow-sm'
                    : 'border-[#c59b48]/30 bg-white/80 hover:border-rose-300'
                }`}
              >
                <div className="font-serif-display text-sm font-semibold text-[#3d1e2b]">{t('onboarding.styleIntuitionTitle')}</div>
                <p className="mt-1 text-xs text-[#7d5a68]">
                  {t('onboarding.styleIntuitionDesc')}
                </p>
              </button>
              <button
                type="button"
                onClick={() => setStyle('rigor_first')}
                className={`rounded-2xl border p-4 text-left transition ${
                  style === 'rigor_first'
                    ? 'border-[#d6336c] bg-[#fceef3] shadow-sm'
                    : 'border-[#c59b48]/30 bg-white/80 hover:border-rose-300'
                }`}
              >
                <div className="font-serif-display text-sm font-semibold text-[#3d1e2b]">{t('onboarding.styleRigorTitle')}</div>
                <p className="mt-1 text-xs text-[#7d5a68]">
                  {t('onboarding.styleRigorDesc')}
                </p>
              </button>
            </div>

            <div className="rounded-2xl border border-sky-300/70 bg-sky-50/75 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-medium text-sky-900">
                <Cloud className="h-4 w-4 text-sky-600" />
                {t('onboarding.aiReminderTitle')}
              </div>
              <p className="text-xs text-sky-900/80 leading-relaxed">
                {t('onboarding.aiReminderDesc')}
              </p>
              <div className="flex items-center gap-2 text-xs text-sky-800/75 pt-1">
                <Cpu className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                <span>
                  {t('onboarding.aiReminderHint')}
                </span>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            {error}
          </div>
        )}

        <div className="mt-8 flex items-center justify-between pt-4 border-t border-[#c59b48]/25">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="rounded-xl px-4 py-2 text-sm text-[#7d5a68] hover:text-[#3d1e2b] disabled:opacity-30"
          >
            {t('onboarding.prevStep')}
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => {
                setError('')
                setStep((s) => s + 1)
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 transition"
            >
              {t('onboarding.nextStep')} <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={handleComplete}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] via-[#ec4899] to-[#c59b48] px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 hover:brightness-105 transition disabled:opacity-50"
            >
              {saving ? t('onboarding.savingButton') : t('onboarding.saveButton')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
