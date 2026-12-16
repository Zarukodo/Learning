import { FormEvent, useEffect, useState } from 'react'
import { CheckCircle2, Loader2, Mail, Send, Sparkles, XCircle } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useI18nStore } from '../../stores/i18nStore'

type MailProvider = 'none' | 'smtp' | 'resend'

interface MailSettingsResponse {
  provider: MailProvider
  is_configured: boolean
  smtp_host: string
  smtp_port: number
  smtp_user: string
  has_smtp_password: boolean
  smtp_from: string
  smtp_use_tls: boolean
  has_resend_api_key: boolean
  resend_from: string
}

export function MailSettingsSection() {
  const { t } = useI18nStore()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  const [provider, setProvider] = useState<MailProvider>('none')
  const [isConfigured, setIsConfigured] = useState(false)
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState(587)
  const [smtpUser, setSmtpUser] = useState('')
  const [smtpPassword, setSmtpPassword] = useState('')
  const [hasSmtpPassword, setHasSmtpPassword] = useState(false)
  const [smtpFrom, setSmtpFrom] = useState('')
  const [smtpUseTls, setSmtpUseTls] = useState(true)

  const [resendApiKey, setResendApiKey] = useState('')
  const [hasResendKey, setHasResendKey] = useState(false)
  const [resendFrom, setResendFrom] = useState('LearningLibrary <onboarding@resend.dev>')

  const [testRecipient, setTestRecipient] = useState('')
  const [dirty, setDirty] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const applyServerState = (data: MailSettingsResponse) => {
    setProvider(data.provider || 'none')
    setIsConfigured(Boolean(data.is_configured))
    setSmtpHost(data.smtp_host || '')
    setSmtpPort(data.smtp_port || 587)
    setSmtpUser(data.smtp_user || '')
    setHasSmtpPassword(Boolean(data.has_smtp_password))
    setSmtpPassword('')
    setSmtpFrom(data.smtp_from || '')
    setSmtpUseTls(Boolean(data.smtp_use_tls))
    setHasResendKey(Boolean(data.has_resend_api_key))
    setResendApiKey('')
    setResendFrom(data.resend_from || 'LearningLibrary <onboarding@resend.dev>')
    setDirty(false)
  }

  useEffect(() => {
    let mounted = true
    const load = async () => {
      try {
        const res = await apiFetch<MailSettingsResponse>('/api/v1/settings/mail')
        if (mounted) applyServerState(res)
      } catch (err) {
        if (mounted) {
          setFeedback({
            type: 'err',
            text: err instanceof Error ? err.message : t('settings.mail.loadError'),
          })
        }
      } finally {
        if (mounted) setLoading(false)
      }
    }
    void load()
    return () => {
      mounted = false
    }
  }, [t])

  const persistMailSettings = async (): Promise<MailSettingsResponse> => {
    const payload: Record<string, unknown> = {
      provider,
      smtp_host: smtpHost.trim(),
      smtp_port: Number(smtpPort) || 587,
      smtp_user: smtpUser.trim(),
      smtp_from: smtpFrom.trim(),
      smtp_use_tls: smtpUseTls,
      resend_from: resendFrom.trim() || 'LearningLibrary <onboarding@resend.dev>',
    }
    if (smtpPassword.trim()) payload.smtp_password = smtpPassword.trim()
    if (resendApiKey.trim()) payload.resend_api_key = resendApiKey.trim()

    const res = await apiFetch<{ ok: boolean; mail: MailSettingsResponse; message: string }>(
      '/api/v1/settings/mail',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    )
    applyServerState(res.mail)
    return res.mail
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setFeedback(null)
    try {
      const payload: Record<string, unknown> = {
        provider,
        smtp_host: smtpHost.trim(),
        smtp_port: Number(smtpPort) || 587,
        smtp_user: smtpUser.trim(),
        smtp_from: smtpFrom.trim(),
        smtp_use_tls: smtpUseTls,
        resend_from: resendFrom.trim() || 'LearningLibrary <onboarding@resend.dev>',
      }
      if (smtpPassword.trim()) payload.smtp_password = smtpPassword.trim()
      if (resendApiKey.trim()) payload.resend_api_key = resendApiKey.trim()

      const res = await apiFetch<{ ok: boolean; mail: MailSettingsResponse; message: string }>(
        '/api/v1/settings/mail',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        },
      )
      applyServerState(res.mail)
      setFeedback({ type: 'ok', text: res.message })
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('settings.mail.saveError'),
      })
    } finally {
      setSaving(false)
    }
  }

  const handleSendTest = async () => {
    setTesting(true)
    setFeedback(null)
    try {
      if (dirty) {
        await persistMailSettings()
      }
      const res = await apiFetch<{ ok: boolean; recipient: string; message: string }>(
        '/api/v1/settings/mail/test',
        {
          method: 'POST',
          body: JSON.stringify({
            recipient: testRecipient.trim() ? testRecipient.trim() : null,
          }),
        },
      )
      setFeedback({ type: 'ok', text: res.message })
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('settings.mail.testFailed'),
      })
    } finally {
      setTesting(false)
    }
  }

  const applyGmailPreset = () => {
    setProvider('smtp')
    setSmtpHost('smtp.gmail.com')
    setSmtpPort(587)
    setSmtpUseTls(true)
    setDirty(true)
  }

  return (
    <section className="salon-surface rounded-3xl border border-[#c59b48]/35 p-5 sm:p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Mail className="h-5 w-5 text-[#be185d]" />
            <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
              {t('settings.mail.title')}
            </h2>
          </div>
          <p className="text-xs text-[#5e3646] leading-relaxed max-w-2xl">
            {t('settings.mail.subtitle')}
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
            isConfigured
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
              : 'border-[#c59b48]/40 bg-[#fffaf0] text-[#7a5412]'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              isConfigured ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          {isConfigured
            ? t('settings.mail.statusConfigured', { provider: provider.toUpperCase() })
            : t('settings.mail.statusDisabled')}
        </span>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-[#6f4454]">
          <Loader2 className="h-4 w-4 animate-spin text-[#d6336c]" />
          <span>{t('common.loading')}</span>
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#4e2d3b]">
              {t('settings.mail.providerLabel')}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'none', label: t('settings.mail.providerNone') },
                  { id: 'smtp', label: t('settings.mail.providerSmtp') },
                  { id: 'resend', label: t('settings.mail.providerResend') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setProvider(opt.id)
                    setDirty(true)
                  }}
                  className={`rounded-2xl border px-3.5 py-2.5 text-left text-xs font-medium transition-all ${
                    provider === opt.id
                      ? 'border-[#d6336c] bg-[#fff0f6] text-[#9d174d] shadow-sm'
                      : 'border-[#c59b48]/30 bg-white text-[#4e2d3b] hover:bg-[#fffaf4]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {provider === 'smtp' && (
            <div className="rounded-2xl border border-[#c59b48]/30 bg-white/85 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[#6f4454] leading-relaxed">
                  {t('settings.mail.gmailHint')}
                </p>
                <button
                  type="button"
                  onClick={applyGmailPreset}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3 py-1.5 text-xs font-semibold text-[#7a5412] hover:bg-amber-100/70 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {t('settings.mail.presetGmailBtn')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-3 space-y-1">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('settings.mail.smtpHostLabel')}
                  </label>
                  <input
                    type="text"
                    value={smtpHost}
                    onChange={(e) => {
                      setSmtpHost(e.target.value)
                      setDirty(true)
                    }}
                    placeholder="smtp.gmail.com"
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('settings.mail.smtpPortLabel')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={smtpPort}
                    onChange={(e) => {
                      setSmtpPort(Number(e.target.value) || 587)
                      setDirty(true)
                    }}
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('settings.mail.smtpUserLabel')}
                  </label>
                  <input
                    type="text"
                    value={smtpUser}
                    onChange={(e) => {
                      setSmtpUser(e.target.value)
                      setDirty(true)
                    }}
                    placeholder="you@gmail.com"
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('settings.mail.smtpPassLabel')}
                  </label>
                  <input
                    type="password"
                    value={smtpPassword}
                    onChange={(e) => {
                      setSmtpPassword(e.target.value)
                      setDirty(true)
                    }}
                    placeholder={
                      hasSmtpPassword
                        ? t('settings.mail.smtpPassSavedPlaceholder')
                        : t('settings.mail.smtpPassNewPlaceholder')
                    }
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('settings.mail.smtpFromLabel')}
                  </label>
                  <input
                    type="text"
                    value={smtpFrom}
                    onChange={(e) => {
                      setSmtpFrom(e.target.value)
                      setDirty(true)
                    }}
                    placeholder="LearningLibrary <you@gmail.com>"
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
                <label className="inline-flex items-center gap-2 rounded-xl border border-[#c59b48]/25 bg-[#fffcf9] px-3 py-2 text-xs text-[#4e2d3b] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smtpUseTls}
                    onChange={(e) => {
                      setSmtpUseTls(e.target.checked)
                      setDirty(true)
                    }}
                    className="rounded border-[#c59b48] text-[#d6336c] focus:ring-[#d6336c]"
                  />
                  {t('settings.mail.smtpTlsLabel')}
                </label>
              </div>
            </div>
          )}

          {provider === 'resend' && (
            <div className="rounded-2xl border border-[#c59b48]/30 bg-white/85 p-4 space-y-4">
              <p className="text-xs text-[#6f4454] leading-relaxed">
                {t('settings.mail.resendHint')}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('settings.mail.resendKeyLabel')}
                  </label>
                  <input
                    type="password"
                    value={resendApiKey}
                    onChange={(e) => {
                      setResendApiKey(e.target.value)
                      setDirty(true)
                    }}
                    placeholder={
                      hasResendKey
                        ? t('settings.mail.resendKeySavedPlaceholder')
                        : 're_xxxxxxxxxxxxxxxx'
                    }
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5e3646]">
                    {t('settings.mail.resendFromLabel')}
                  </label>
                  <input
                    type="text"
                    value={resendFrom}
                    onChange={(e) => {
                      setResendFrom(e.target.value)
                      setDirty(true)
                    }}
                    placeholder="LearningLibrary <onboarding@resend.dev>"
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : 'border-rose-300 bg-rose-50 text-rose-800'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="submit"
              disabled={saving || testing}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t('settings.mail.saveBtn')}
            </button>

            {provider !== 'none' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={testRecipient}
                  onChange={(e) => setTestRecipient(e.target.value)}
                  placeholder={t('settings.mail.testEmailPlaceholder')}
                  className="w-60 rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSendTest}
                  disabled={saving || testing}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-white px-3.5 py-2 text-xs font-semibold text-[#4e2d3b] hover:bg-[#fff0f6] disabled:opacity-60"
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#d6336c]" />
                  ) : (
                    <Send className="h-3.5 w-3.5 text-[#d6336c]" />
                  )}
                  {testing ? t('settings.mail.sendingTest') : t('settings.mail.testBtn')}
                </button>
              </div>
            )}
          </div>
        </form>
      )}
    </section>
  )
}
