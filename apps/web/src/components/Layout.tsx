import { Link, Outlet, useLocation } from 'react-router-dom'
import { BookOpen, Cpu, Download, Loader2, LogOut, Sparkles, Compass } from 'lucide-react'
import { useState } from 'react'
import { apiDownloadBlob } from '../api/client'
import { useAuthStore } from '../stores/authStore'
import { useDiscoveryStore } from '../stores/discoveryStore'

export function Layout() {
  const { user, logout } = useAuthStore()
  const discoveryRunning = useDiscoveryStore((s) => s.jobStatus?.status === 'running')
  const resetDiscovery = useDiscoveryStore((s) => s.reset)
  const location = useLocation()
  const [exporting, setExporting] = useState(false)

  const handleLogout = () => {
    resetDiscovery()
    logout()
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const blob = await apiDownloadBlob('/api/v1/export/markdown')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'academic-nebula-vault.zip'
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  const navLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      active
        ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/40'
        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
    }`

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link to="/library" className="flex items-center gap-2 text-slate-100 font-semibold">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/25">
                <Sparkles className="h-4 w-4 text-white" />
              </span>
              <span className="tracking-tight">LEARNING</span>
              <span className="hidden sm:inline-block rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300 border border-indigo-500/30">
                Phase 2
              </span>
            </Link>

            <nav className="flex items-center gap-1.5">
              <Link to="/library" className={navLinkClass(location.pathname.startsWith('/library') || location.pathname.startsWith('/papers'))}>
                <BookOpen className="h-4 w-4" />
                我的書庫
              </Link>
              <Link to="/discovery" className={navLinkClass(location.pathname.startsWith('/discovery'))}>
                {discoveryRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                每日探索
                {discoveryRunning && (
                  <span className="ml-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200 border border-amber-400/35">
                    搜尋中
                  </span>
                )}
              </Link>
              <Link to="/taste" className={navLinkClass(location.pathname.startsWith('/taste'))}>
                <Compass className="h-4 w-4" />
                品味畫像
              </Link>
              <Link to="/onboarding" className={navLinkClass(location.pathname === '/onboarding')}>
                <Compass className="h-4 w-4" />
                興趣與背景
              </Link>
              <Link to="/settings/models" className={navLinkClass(location.pathname.startsWith('/settings'))}>
                <Cpu className="h-4 w-4" />
                AI 設定
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleExport}
              disabled={exporting}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white transition disabled:opacity-50"
              title="將所有文章摘要與個人筆記匯出為Markdown，將知識帶出網站"
            >
              <Download className="h-3.5 w-3.5 text-indigo-400" />
              {exporting ? '打包中...' : '匯出 Markdown'}
            </button>

            <div className="flex items-center gap-2 pl-2 border-l border-slate-800">
              <span className="text-xs text-slate-400 hidden md:inline">{user?.display_name}</span>
              <button
                onClick={handleLogout}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition"
                title="登出"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  )
}
