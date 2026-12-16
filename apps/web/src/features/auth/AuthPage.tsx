import { FormEvent, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Sparkles, Compass, Layers, Share2, Mail, KeyRound, LifeBuoy, FileText } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { LocaleSwitcher } from '../../components/LocaleSwitcher'
import { useAuthStore } from '../../stores/authStore'
import { useI18nStore } from '../../stores/i18nStore'

interface AuthProviders {
  password_enabled: boolean
  google_enabled: boolean
  email_otp_enabled: boolean
  mail_provider?: string
  local_reset_available?: boolean
}

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'otp' | 'register' | 'forgot'>('login')
  const [forgotMethod, setForgotMethod] = useState<'code' | 'recovery_key'>('code')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [recoveryKey, setRecoveryKey] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [localResetFile, setLocalResetFile] = useState('')
  const [providers, setProviders] = useState<AuthProviders>({
    password_enabled: true,
    google_enabled: false,
    email_otp_enabled: false,
    mail_provider: 'none',
    local_reset_available: false,
  })
  const [infoMsg, setInfoMsg] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [searchParams] = useSearchParams()
  const { setToken, fetchMe } = useAuthStore()
  const t = useI18nStore((s) => s.t)
  const navigate = useNavigate()

  useEffect(() => {
    const oauthErr = searchParams.get('error')
    const oauthDetail = searchParams.get('detail')
    if (oauthErr) {
      const msg = oauthDetail ? `${oauthErr} (${oauthDetail})` : oauthErr
      const isDenied =
        oauthErr === 'access_denied' ||
        oauthErr === 'admin_policy_enforced' ||
        oauthErr === 'org_internal'
      setError(
        `${t('auth.googleIncomplete', { error: msg })}${
          isDenied ? `\n${t('auth.googleAccessDeniedTip')}` : ''
        }`,
      )
    }
    apiFetch<AuthProviders>('/api/v1/auth/providers')
      .then((res) => {
        setProviders(res)
        if (!res.email_otp_enabled) {
          setMode((prev) => (prev === 'otp' ? 'login' : prev))
        }
      })
      .catch(() => {})
  }, [searchParams, t])

  const handlePasswordOrRegister = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setInfoMsg('')
    setSubmitting(true)
    try {
      const endpoint = mode === 'login' ? '/api/v1/auth/login' : '/api/v1/auth/register'
      const body =
        mode === 'login'
          ? { email, password }
          : { email, password, display_name: displayName || email.split('@')[0] }
      const res = await apiFetch<{ access_token: string; onboarding_completed: boolean }>(
        endpoint,
        { method: 'POST', body: JSON.stringify(body) },
      )
      setToken(res.access_token)
      await fetchMe()
      navigate(res.onboarding_completed ? '/library' : '/onboarding')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.actionFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleRequestOtp = async () => {
    if (!email.trim()) {
      setError(t('auth.needEmail'))
      return
    }
    setError('')
    setInfoMsg('')
    setSubmitting(true)
    try {
      const res = await apiFetch<{ sent: boolean; message: string }>(
        '/api/v1/auth/email-otp/request',
        { method: 'POST', body: JSON.stringify({ email: email.trim() }) },
      )
      setOtpSent(true)
      setInfoMsg(res.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.sendOtpFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const res = await apiFetch<{ access_token: string; onboarding_completed: boolean }>(
        '/api/v1/auth/email-otp/verify',
        {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim(),
            code: otpCode.trim(),
            display_name: displayName.trim() || undefined,
          }),
        },
      )
      setToken(res.access_token)
      await fetchMe()
      navigate(res.onboarding_completed ? '/library' : '/onboarding')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.verifyFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleRequestForgotCode = async () => {
    if (!email.trim()) {
      setError(t('auth.needEmail'))
      return
    }
    setError('')
    setInfoMsg('')
    setLocalResetFile('')
    setSubmitting(true)
    try {
      const res = await apiFetch<{
        sent: boolean
        delivery_mode?: 'email' | 'local_file'
        local_file_path?: string | null
        message: string
      }>('/api/v1/auth/forgot-password/request', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      })
      setResetSent(true)
      setLocalResetFile(res.delivery_mode === 'local_file' ? res.local_file_path || '' : '')
      setInfoMsg(res.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.sendOtpFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setInfoMsg('')
    setSubmitting(true)
    try {
      const res = await apiFetch<{ reset: boolean; message: string }>(
        '/api/v1/auth/forgot-password/reset',
        {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim(),
            code: otpCode.trim(),
            new_password: newPassword,
          }),
        },
      )
      setMode('login')
      setPassword('')
      setNewPassword('')
      setOtpCode('')
      setResetSent(false)
      setLocalResetFile('')
      setInfoMsg(res.message || t('auth.forgotSuccess'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.actionFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleResetWithRecoveryKey = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setInfoMsg('')
    setSubmitting(true)
    try {
      const res = await apiFetch<{ reset: boolean; message: string }>(
        '/api/v1/auth/forgot-password/reset-with-recovery-key',
        {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim(),
            recovery_key: recoveryKey.trim(),
            new_password: newPassword,
          }),
        },
      )
      setMode('login')
      setPassword('')
      setNewPassword('')
      setRecoveryKey('')
      setResetSent(false)
      setLocalResetFile('')
      setInfoMsg(res.message || t('auth.forgotSuccess'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.actionFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleGoogleLogin = () => {
    if (!providers.google_enabled) {
      setError(t('auth.googleOauthMissing'))
      return
    }
    window.location.href = `/api/v1/auth/google/login?origin=${encodeURIComponent(window.location.origin)}`
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 sm:p-8">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-8">
        <LocaleSwitcher />
      </div>
      <div className="grid w-full max-w-5xl grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Vision Showcase */}
        <div className="lg:col-span-7 space-y-5">
          <div className="salon-surface rounded-3xl p-6 sm:p-7 space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#c59b48]/45 bg-[#fffcf9] px-3.5 py-1 text-xs font-medium text-[#881337] shadow-sm">
              <Sparkles className="h-3.5 w-3.5 text-[#c59b48]" />
              {t('auth.badge')}
            </div>
            <h1 className="font-serif-display text-3xl sm:text-4xl font-bold tracking-tight text-[#3d1e2b] leading-tight">
              {t('auth.heroTitleLine1')}<br />
              <span className="bg-gradient-to-r from-[#d6336c] via-[#ec4899] to-[#0284c7] bg-clip-text text-transparent">
                {t('auth.heroTitleHighlight')}
              </span>
            </h1>
            <p className="text-[#5e3646] leading-relaxed max-w-xl">
              {t('auth.heroDesc')}<br />
            </p>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="salon-surface rounded-2xl p-4">
              <Compass className="h-5 w-5 text-[#d6336c] mb-2" />
              <div className="font-serif-display text-sm font-semibold text-[#3d1e2b]">{t('auth.feature1Title')}</div>
              <p className="mt-1 text-xs text-[#7d5a68]">{t('auth.feature1Desc')}</p>
            </div>
            <div className="salon-surface rounded-2xl p-4">
              <Layers className="h-5 w-5 text-[#c59b48] mb-2" />
              <div className="font-serif-display text-sm font-semibold text-[#3d1e2b]">{t('auth.feature2Title')}</div>
              <p className="mt-1 text-xs text-[#7d5a68]">{t('auth.feature2Desc')}</p>
            </div>
            <div className="salon-surface rounded-2xl p-4">
              <Share2 className="h-5 w-5 text-sky-600 mb-2" />
              <div className="font-serif-display text-sm font-semibold text-[#3d1e2b]">{t('auth.feature3Title')}</div>
              <p className="mt-1 text-xs text-[#7d5a68]">{t('auth.feature3Desc')}</p>
            </div>
          </div>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-5">
          <div className="salon-surface rounded-3xl p-6 sm:p-8 space-y-5">
            {providers.google_enabled && (
              <>
                {/* Google OAuth Button (shown only when configured on server) */}
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2.5 text-sm font-semibold text-[#3d1e2b] hover:bg-rose-50/70 transition shadow-sm"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  {t('auth.googleLogin')}
                </button>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-[#c59b48]/25" />
                  <span className="mx-3 shrink text-[11px] text-[#7d5a68]">{t('auth.orEmail')}</span>
                  <div className="flex-grow border-t border-[#c59b48]/25" />
                </div>
              </>
            )}

            <div className="flex rounded-xl bg-[#fceef3] p-1 border border-rose-200/80 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode('login')
                  setError('')
                  setInfoMsg('')
                }}
                className={`flex-1 rounded-lg py-2 font-medium transition ${
                  mode === 'login' ? 'bg-[#d6336c] text-white shadow-sm' : 'text-[#6e4556] hover:text-[#3d1e2b]'
                }`}
              >
                {t('auth.tabPassword')}
              </button>
              {providers.email_otp_enabled && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('otp')
                    setError('')
                    setInfoMsg('')
                  }}
                  className={`flex-1 rounded-lg py-2 font-medium transition ${
                    mode === 'otp' ? 'bg-[#d6336c] text-white shadow-sm' : 'text-[#6e4556] hover:text-[#3d1e2b]'
                  }`}
                >
                  {t('auth.tabOtp')}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode('register')
                  setError('')
                  setInfoMsg('')
                }}
                className={`flex-1 rounded-lg py-2 font-medium transition ${
                  mode === 'register' ? 'bg-[#d6336c] text-white shadow-sm' : 'text-[#6e4556] hover:text-[#3d1e2b]'
                }`}
              >
                {t('auth.tabRegister')}
              </button>
            </div>

            {mode === 'forgot' ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#3d1e2b]">{t('auth.forgotTitle')}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login')
                      setError('')
                      setInfoMsg('')
                      setLocalResetFile('')
                    }}
                    className="text-xs font-medium text-[#d6336c] hover:underline"
                  >
                    {t('auth.backToLoginLink')}
                  </button>
                </div>

                <div className="grid grid-cols-2 rounded-xl border border-[#c59b48]/30 bg-[#fffcf9] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotMethod('code')
                      setError('')
                      setInfoMsg('')
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition ${
                      forgotMethod === 'code'
                        ? 'bg-[#3d1e2b] text-white shadow-sm'
                        : 'text-[#6e4556] hover:text-[#3d1e2b]'
                    }`}
                  >
                    <Mail className="h-3.5 w-3.5" />
                    {t('auth.forgotMethodCode')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotMethod('recovery_key')
                      setError('')
                      setInfoMsg('')
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition ${
                      forgotMethod === 'recovery_key'
                        ? 'bg-[#3d1e2b] text-white shadow-sm'
                        : 'text-[#6e4556] hover:text-[#3d1e2b]'
                    }`}
                  >
                    <LifeBuoy className="h-3.5 w-3.5" />
                    {t('auth.forgotMethodRecoveryKey')}
                  </button>
                </div>

                {forgotMethod === 'recovery_key' ? (
                  <form onSubmit={handleResetWithRecoveryKey} className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                        {t('auth.emailLabel')}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t('auth.emailPlaceholder')}
                        className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                        {t('auth.forgotRecoveryKeyLabel')}
                      </label>
                      <input
                        type="text"
                        required
                        value={recoveryKey}
                        onChange={(e) => setRecoveryKey(e.target.value)}
                        placeholder={t('auth.forgotRecoveryKeyPlaceholder')}
                        className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                        {t('auth.newPasswordLabel')}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t('auth.passwordMinHint')}
                        className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] leading-relaxed text-[#7d5a68]">
                      {t('auth.forgotRecoveryKeyHint')}
                    </p>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 hover:brightness-105 transition disabled:opacity-50"
                    >
                      {submitting ? t('auth.processing') : t('auth.forgotRecoveryKeyBtn')}
                    </button>

                    {infoMsg && (
                      <div className="rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-800">
                        {infoMsg}
                      </div>
                    )}
                    {error && (
                      <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 whitespace-pre-line">
                        {error}
                      </div>
                    )}
                  </form>
                ) : providers.email_otp_enabled || providers.local_reset_available ? (
                  <form onSubmit={handleResetPassword} className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                        {t('auth.emailLabel')}
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder={t('auth.emailPlaceholder')}
                          className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleRequestForgotCode}
                          className="inline-flex items-center gap-1 rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-700 hover:bg-sky-100 whitespace-nowrap transition"
                        >
                          {providers.email_otp_enabled ? (
                            <Mail className="h-3.5 w-3.5" />
                          ) : (
                            <FileText className="h-3.5 w-3.5" />
                          )}
                          {resetSent
                            ? t('auth.resendOtp')
                            : providers.email_otp_enabled
                              ? t('auth.forgotSendCode')
                              : t('auth.forgotRequestLocalCode')}
                        </button>
                      </div>
                    </div>

                    {resetSent && localResetFile && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950 space-y-1.5">
                        <div className="font-medium">{t('auth.forgotLocalModeBanner')}</div>
                        <code className="block break-all rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#3d1e2b] select-all">
                          {localResetFile}
                        </code>
                        <p className="text-[11px] text-amber-900">{t('auth.forgotLocalHint')}</p>
                      </div>
                    )}

                    {resetSent && (
                      <>
                        <div>
                          <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                            {t('auth.otpLabel')}
                          </label>
                          <input
                            type="text"
                            required
                            value={otpCode}
                            onChange={(e) => setOtpCode(e.target.value)}
                            placeholder={t('auth.otpPlaceholder')}
                            className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none tracking-widest"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                            {t('auth.newPasswordLabel')}
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder={t('auth.passwordMinHint')}
                            className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 hover:brightness-105 transition disabled:opacity-50"
                        >
                          {submitting ? t('auth.processing') : t('auth.forgotResetBtn')}
                        </button>
                      </>
                    )}

                    {infoMsg && (
                      <div className="rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-800">
                        {infoMsg}
                      </div>
                    )}
                    {error && (
                      <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 whitespace-pre-line">
                        {error}
                      </div>
                    )}
                  </form>
                ) : (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 text-xs text-amber-950 space-y-2 leading-relaxed">
                    <div className="font-bold">{t('auth.forgotRemoteNoMailTitle')}</div>
                    <p>{t('auth.forgotRemoteNoMailDesc')}</p>
                    <ul className="space-y-1 text-[11px]">
                      <li>{t('auth.forgotNoSmtpOpt1')}</li>
                      <li>{t('auth.forgotNoSmtpOpt3')}</li>
                    </ul>
                  </div>
                )}
              </div>
            ) : mode === 'otp' ? (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#5e3646] mb-1.5">{t('auth.emailLabel')}</label>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('auth.emailPlaceholder')}
                      className="flex-1 rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleRequestOtp}
                      className="inline-flex items-center gap-1 rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-700 hover:bg-sky-100 whitespace-nowrap transition"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      {otpSent ? t('auth.resendOtp') : t('auth.sendOtp')}
                    </button>
                  </div>
                </div>

                {otpSent && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                        {t('auth.otpLabel')}
                      </label>
                      <input
                        type="text"
                        required
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder={t('auth.otpPlaceholder')}
                        className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none tracking-widest"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                        {t('auth.displayNameOptionalLabel')}
                      </label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={t('auth.displayNamePlaceholder')}
                        className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                      />
                    </div>
                  </>
                )}

                {infoMsg && (
                  <div className="rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-800">
                    {infoMsg}
                  </div>
                )}
                {error && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                    {error}
                  </div>
                )}

                {otpSent && (
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 hover:brightness-105 transition disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4" />
                    {submitting ? t('auth.verifying') : t('auth.verifyOtpLogin')}
                  </button>
                )}
              </form>
            ) : (
              <form onSubmit={handlePasswordOrRegister} className="space-y-4">
                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-[#5e3646] mb-1.5">
                      {t('auth.displayNameLabel')}
                    </label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={t('auth.displayNamePlaceholder')}
                      className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#5e3646] mb-1.5">{t('auth.emailSimpleLabel')}</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('auth.emailPlaceholder')}
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-[#5e3646]">{t('auth.passwordLabel')}</label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot')
                          setError('')
                          setInfoMsg('')
                        }}
                        className="text-[11px] font-medium text-[#d6336c] hover:underline"
                      >
                        {t('auth.forgotPasswordLink')}
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('auth.passwordMinHint')}
                    className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2.5 text-sm text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
                  />
                </div>

                {infoMsg && (
                  <div className="rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-800">
                    {infoMsg}
                  </div>
                )}
                {error && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 whitespace-pre-line">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-500/25 hover:brightness-105 transition disabled:opacity-50"
                >
                  {submitting ? t('auth.processing') : mode === 'login' ? t('auth.loginButton') : t('auth.registerButton')}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
