import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Layout } from './components/Layout'
import { AuthPage } from './features/auth/AuthPage'
import { DiscoveryPage } from './features/discovery/DiscoveryPage'
import { TastePage } from './features/discovery/TastePage'
import { LibraryPage } from './features/library/LibraryPage'
import { OnboardingPage } from './features/onboarding/OnboardingPage'
import { ReaderPage } from './features/reader/ReaderPage'
import { ModelSettingsPage } from './features/settings/ModelSettingsPage'
import { useAuthStore } from './stores/authStore'

function AuthCallbackPage() {
  const [params] = useSearchParams()
  const { setToken, fetchMe } = useAuthStore()
  const navigate = useNavigate()

  useEffect(() => {
    const token = params.get('token')
    const onboarded = params.get('onboarding_completed') === 'true'
    if (!token) {
      navigate('/auth?error=missing_token', { replace: true })
      return
    }
    setToken(token)
    fetchMe().then(() => {
      navigate(onboarded ? '/library' : '/onboarding', { replace: true })
    })
  }, [params, setToken, fetchMe, navigate])

  return (
    <div className="min-h-screen flex items-center justify-center text-sm text-slate-300">
      正在完成 Google 帳號驗證...
    </div>
  )
}

function ProtectedApp() {
  const { token, user, loading, fetchMe } = useAuthStore()
  const location = useLocation()

  useEffect(() => {
    if (token && !user) {
      fetchMe()
    }
  }, [token, user, fetchMe])

  if (!token) {
    return <Navigate to="/auth" replace />
  }
  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-400">
        正在喚醒個人學術星雲...
      </div>
    )
  }
  if (
    !user.onboarding_completed &&
    location.pathname !== '/onboarding' &&
    !location.pathname.startsWith('/settings')
  ) {
    return <Navigate to="/onboarding" replace />
  }

  return <Layout />
}

export default function App() {
  const { token, user } = useAuthStore()

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route
          path="/auth"
          element={
            token ? (
              <Navigate to={user && !user.onboarding_completed ? '/onboarding' : '/library'} replace />
            ) : (
              <AuthPage />
            )
          }
        />

        <Route element={<ProtectedApp />}>
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/discovery" element={<DiscoveryPage />} />
          <Route path="/taste" element={<TastePage />} />
          <Route path="/papers/:id" element={<ReaderPage />} />
          <Route path="/settings/models" element={<ModelSettingsPage />} />
          <Route
            path="*"
            element={
              <Navigate
                to={user && !user.onboarding_completed ? '/onboarding' : '/library'}
                replace
              />
            }
          />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
