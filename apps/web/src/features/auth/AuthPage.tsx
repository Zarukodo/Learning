import { FormEvent, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Sparkles, Compass, Layers, Share2, Mail, KeyRound } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { LocaleSwitcher } from '../../components/LocaleSwitcher'
import { useAuthStore } from '../../stores/authStore'
import { useI18nStore } from '../../stores/i18nStore'

interface AuthProviders {
  password_enabled: boolean
  google_enabled: boolean
  email_otp_enabled: boolean
}

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'otp' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [providers, setProviders] = useState<AuthProviders>({
    password_enabled: true,
    google_enabled: false,
    email_otp_enabled: false,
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
    if (oauthErr) {
      setError(t('auth.googleIncomplete', { error: oauthErr }))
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

  const handleGoogleLogin = () => {
    if (!providers.google_enabled) {
      setError(t('auth.googleOauthMissing'))
      return
    }
    window.location.href = '/api/v1/auth/google/login'
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 sm:p-8">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-8">
        <LocaleSwitcher />
      </div>
      <div className="grid w-full max-w-5xl grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Vision Showcase */}
        <div className="lg:col-span-7 space-y-6 pr-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300">
            <Sparkles className="h-3.5 w-3.5" />
            {t('auth.badge')}
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            {t('auth.heroTitleLine1')}<br />
            <span className="bg-gradient-to-r from-indigo-400 via-violet-300 to-cyan-300 bg-clip-text text-transparent">
              {t('auth.heroTitleHighlight')}
            </span>
          </h1>
          <p className="text-slate-300 leading-relaxed max-w-xl">
            {t('auth.heroDesc')}<br />
          </p>

          <div className="grid sm:grid-cols-3 gap-4 pt-2">
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-4">
              <Compass className="h-5 w-5 text-indigo-400 mb-2" />
              <div className="text-sm font-semibold text-slate-100">{t('auth.feature1Title')}</div>
              <p className="mt-1 text-xs text-slate-400">{t('auth.feature1Desc')}</p>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-4">
              <Layers className="h-5 w-5 text-violet-400 mb-2" />
              <div className="text-sm font-semibold text-slate-100">{t('auth.feature2Title')}</div>
              <p className="mt-1 text-xs text-slate-400">{t('auth.feature2Desc')}</p>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-4">
              <Share2 className="h-5 w-5 text-cyan-400 mb-2" />
              <div className="text-sm font-semibold text-slate-100">{t('auth.feature3Title')}</div>
              <p className="mt-1 text-xs text-slate-400">{t('auth.feature3Desc')}</p>
            </div>
          </div>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 backdrop-blur-xl p-6 sm:p-8 shadow-2xl shadow-indigo-950/30 space-y-5">
            {providers.google_enabled && (
              <>
                {/* Google OAuth Button (shown only when configured on server) */}
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl border border-slate-700 bg-white/95 px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-white transition"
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
                  <div className="flex-grow border-t border-slate-800" />
                  <span className="mx-3 shrink text-[11px] text-slate-500">{t('auth.orEmail')}</span>
                  <div className="flex-grow border-t border-slate-800" />
                </div>
              </>
            )}

            <div className="flex rounded-xl bg-slate-950/70 p-1 border border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode('login')
                  setError('')
                  setInfoMsg('')
                }}
                className={`flex-1 rounded-lg py-2 font-medium transition ${
                  mode === 'login' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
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
                    mode === 'otp' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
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
                  mode === 'register' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t('auth.tabRegister')}
              </button>
            </div>

            {mode === 'otp' ? (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">{t('auth.emailLabel')}</label>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('auth.emailPlaceholder')}
                      className="flex-1 rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleRequestOtp}
                      className="inline-flex items-center gap-1 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 whitespace-nowrap"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      {otpSent ? t('auth.resendOtp') : t('auth.sendOtp')}
                    </button>
                  </div>
                </div>

                {otpSent && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        {t('auth.otpLabel')}
                      </label>
                      <input
                        type="text"
                        required
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder={t('auth.otpPlaceholder')}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none tracking-widest"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        {t('auth.displayNameOptionalLabel')}
                      </label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={t('auth.displayNamePlaceholder')}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                  </>
                )}

                {infoMsg && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
                    {infoMsg}
                  </div>
                )}
                {error && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                    {error}
                  </div>
                )}

                {otpSent && (
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-500 hover:to-violet-500 transition disabled:opacity-50"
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
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      {t('auth.displayNameLabel')}
                    </label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={t('auth.displayNamePlaceholder')}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">{t('auth.emailSimpleLabel')}</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('auth.emailPlaceholder')}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">{t('auth.passwordLabel')}</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('auth.passwordMinHint')}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                {error && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-500 hover:to-violet-500 transition disabled:opacity-50"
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
