import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Sparkles, Compass, Layers, Share2 } from 'lucide-react'
import { apiFetch } from '../../api/client'
import { useAuthStore } from '../../stores/authStore'

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const { setToken, fetchMe } = useAuthStore()
  const navigate = useNavigate()

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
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
      setError(err instanceof Error ? err.message : '操作失敗')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-8">
      <div className="grid w-full max-w-5xl grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Vision Showcase */}
        <div className="lg:col-span-7 space-y-6 pr-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300">
            <Sparkles className="h-3.5 w-3.5" />
            跨領域個人學術星雲與多代理研究工作台
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            把讀過的每一篇硬核論文，<br />
            <span className="bg-gradient-to-r from-indigo-400 via-violet-300 to-cyan-300 bg-clip-text text-transparent">
              點亮成會生長的跨界星圖
            </span>
          </h1>
          <p className="text-slate-300 leading-relaxed max-w-xl">
            不再把論文塞進冷冰冰的資料夾。用你熟悉的領域當作類比母語，15 秒抓出陌生論文的靈魂，並把知識資產完整保留在自己手中。
          </p>

          <div className="grid sm:grid-cols-3 gap-4 pt-2">
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-4">
              <Compass className="h-5 w-5 text-indigo-400 mb-2" />
              <div className="text-sm font-semibold text-slate-100">結構同構探索</div>
              <p className="mt-1 text-xs text-slate-400">打破表面關鍵字，媒合不同學科相通的解題招式。</p>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-4">
              <Layers className="h-5 w-5 text-violet-400 mb-2" />
              <div className="text-sm font-semibold text-slate-100">三段降維陪讀</div>
              <p className="mt-1 text-xs text-slate-400">宏觀故事、記憶錨點與微觀公式拆解無痛切換。</p>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-4">
              <Share2 className="h-5 w-5 text-cyan-400 mb-2" />
              <div className="text-sm font-semibold text-slate-100">知識主權可攜</div>
              <p className="mt-1 text-xs text-slate-400">雲端／本地彈性路由，筆記隨時匯出為 Markdown。</p>
            </div>
          </div>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 backdrop-blur-xl p-6 sm:p-8 shadow-2xl shadow-indigo-950/30">
            <div className="flex rounded-xl bg-slate-950/70 p-1 mb-6 border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMode('login')
                  setError('')
                }}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition ${
                  mode === 'login' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                登入帳號
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register')
                  setError('')
                }}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition ${
                  mode === 'register' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                建立新帳號
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    顯示名稱
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="例如：Alex"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">密碼</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="至少 6 個字元"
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
                {submitting ? '處理中...' : mode === 'login' ? '進入工作台' : '註冊並設定興趣座標'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  )
}
