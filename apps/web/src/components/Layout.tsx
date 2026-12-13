import { Link, Outlet, useLocation } from 'react-router-dom'
import { BookOpen, Cpu, Download, Loader2, LogOut, Sparkles, Compass } from 'lucide-react'
import { useState } from 'react'
import { apiDownloadBlob } from '../api/client'
import { useAuthStore } from '../stores/authStore'
import { useDiscoveryStore } from '../stores/discoveryStore'
import { useI18nStore } from '../stores/i18nStore'
import { LocaleSwitcher } from './LocaleSwitcher'

export function Layout() {
  const { user, logout } = useAuthStore()
  const discoveryRunning = useDiscoveryStore((s) => s.jobStatus?.status === 'running')
  const resetDiscovery = useDiscoveryStore((s) => s.reset)
  const t = useI18nStore((s) => s.t)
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
      a.download = 'divergent-library-vault.zip'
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
              <span className="tracking-tight">{t('common.appName')}</span>
            </Link>

            <nav className="flex items-center gap-1.5">
              <Link to="/library" className={navLinkClass(location.pathname.startsWith('/library') || location.pathname.startsWith('/papers'))}>
                <BookOpen className="h-4 w-4" />
                {t('nav.library')}
              </Link>
              <Link to="/discovery" className={navLinkClass(location.pathname.startsWith('/discovery'))}>
                {discoveryRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {t('nav.discovery')}
                {discoveryRunning && (
                  <span className="ml-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200 border border-amber-400/35">
                    {t('nav.searching')}
                  </span>
                )}
              </Link>
              <Link to="/taste" className={navLinkClass(location.pathname.startsWith('/taste'))}>
                <Compass className="h-4 w-4" />
                {t('nav.taste')}
              </Link>
              <Link to="/onboarding" className={navLinkClass(location.pathname === '/onboarding')}>
                <Compass className="h-4 w-4" />
                {t('nav.interests')}
              </Link>
              <Link to="/settings/models" className={navLinkClass(location.pathname.startsWith('/settings'))}>
                <Cpu className="h-4 w-4" />
                {t('nav.aiSettings')}
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <LocaleSwitcher compact />

            <button
              onClick={handleExport}
              disabled={exporting}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white transition disabled:opacity-50"
              title={t('nav.exportTooltip')}
            >
              <Download className="h-3.5 w-3.5 text-indigo-400" />
              {exporting ? t('nav.exporting') : t('nav.exportMd')}
            </button>

            <div className="flex items-center gap-2 pl-2 border-l border-slate-800">
              <span className="text-xs text-slate-400 hidden md:inline">{user?.display_name}</span>
              <button
                onClick={handleLogout}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition"
                title={t('nav.logout')}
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
