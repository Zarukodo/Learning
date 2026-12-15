import { Link, Outlet, useLocation } from 'react-router-dom'
import { BookOpen, ChevronDown, Compass, Cpu, Download, Eye, EyeOff, FlaskConical, KeyRound, Loader2, LogOut, Network, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { apiDownloadBlob } from '../api/client'
import { useAuthStore } from '../stores/authStore'
import { useDiscoveryStore } from '../stores/discoveryStore'
import { useI18nStore } from '../stores/i18nStore'
import { useNebulaStore } from '../stores/nebulaStore'
import { useSpatialStore } from '../stores/spatialStore'
import { ChangePasswordModal } from './ChangePasswordModal'
import { LocaleSwitcher } from './LocaleSwitcher'

export function Layout() {
  const { user, logout } = useAuthStore()
  const discoveryRunning = useDiscoveryStore((s) => s.jobStatus?.status === 'running')
  const resetDiscovery = useDiscoveryStore((s) => s.reset)
  const { exploreMode, toggleExploreMode, setExploreMode, resetSpatial } = useSpatialStore()
  const t = useI18nStore((s) => s.t)
  const location = useLocation()
  const [exporting, setExporting] = useState(false)
  const [navVisible, setNavVisible] = useState(false)
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const hideTimerRef = useRef<number | null>(null)
  const headerRef = useRef<HTMLElement | null>(null)
  const prevPathRef = useRef<string | null>(null)

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }

  const showNav = () => {
    clearHideTimer()
    setNavVisible(true)
  }

  const scheduleHideNav = () => {
    clearHideTimer()
    hideTimerRef.current = window.setTimeout(() => {
      if (headerRef.current?.contains(document.activeElement)) return
      setNavVisible(false)
    }, 360)
  }

  useEffect(() => {
    const onOpenPwd = () => setPasswordModalOpen(true)
    window.addEventListener('auth:open-change-password', onOpenPwd)
    return () => window.removeEventListener('auth:open-change-password', onOpenPwd)
  }, [])

  // Reveal top navbar automatically when mouse moves to the top edge of viewport (suppressed during crosshair look)
  useEffect(() => {
    const onWindowMouseMove = (e: MouseEvent) => {
      const s = useSpatialStore.getState()
      if (s.exploreMode && s.mouseMode === 'look') return
      if (e.clientY <= 16) {
        showNav()
      }
    }
    window.addEventListener('mousemove', onWindowMouseMove, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onWindowMouseMove)
      clearHideTimer()
    }
  }, [])

  // Return to UI panel when user switches routes after initial launch (preserving direct-hall entry)
  useEffect(() => {
    const prev = prevPathRef.current
    prevPathRef.current = location.pathname
    if (prev === null || prev === '/' || prev === location.pathname) {
      return
    }
    setExploreMode(false)
  }, [location.pathname, setExploreMode])

  const handleLogout = () => {
    resetDiscovery()
    useNebulaStore.getState().resetGuides()
    resetSpatial()
    logout()
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const blob = await apiDownloadBlob('/api/v1/export/markdown')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'learning-library-vault.zip'
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  const navLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition ${
      active
        ? 'bg-gradient-to-r from-[#d6336c]/15 to-[#f472b6]/15 text-[#9d174d] ring-1 ring-[#c59b48]/45 shadow-sm'
        : 'text-[#5e3646] hover:bg-rose-100/60 hover:text-[#3d1e2b]'
    }`

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Edge Hover Trigger + Gilded Pull-Tab Indicator */}
      <div
        data-spatial-hud="true"
        onMouseEnter={showNav}
        className="fixed top-0 inset-x-0 z-40 h-5 flex justify-center pointer-events-auto"
      >
        <button
          type="button"
          onClick={showNav}
          aria-label={t('nav.navHandle')}
          className={`inline-flex items-center gap-1.5 rounded-b-xl border border-t-0 border-[#c59b48]/45 bg-[#fffcf9]/85 backdrop-blur-md px-3.5 py-0.5 text-[10px] font-medium text-[#7d5a68] shadow-sm transition-all duration-300 ${
            navVisible ? 'opacity-0 -translate-y-full pointer-events-none' : 'opacity-80 hover:opacity-100 hover:text-[#d6336c]'
          }`}
        >
          <Sparkles className="h-2.5 w-2.5 text-[#c59b48]" />
          <span>{t('nav.navHandle')}</span>
          <ChevronDown className="h-2.5 w-2.5" />
        </button>
      </div>

      {/* Auto-Hiding Top Navigation Bar */}
      <header
        ref={headerRef}
        data-spatial-hud="true"
        onMouseEnter={showNav}
        onMouseLeave={scheduleHideNav}
        onFocus={showNav}
        onBlur={scheduleHideNav}
        className={`fixed top-0 inset-x-0 z-50 border-b border-[#c59b48]/35 bg-[#fffcf9]/92 backdrop-blur-xl shadow-lg shadow-rose-900/10 transition-all duration-300 ${
          navVisible
            ? 'translate-y-0 opacity-100 pointer-events-auto'
            : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link to="/library" className="flex items-center gap-2.5 text-[#3d1e2b] font-semibold">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#d6336c] via-[#ec4899] to-[#d4af57] shadow-md shadow-rose-500/25 ring-1 ring-[#c59b48]/40">
                <Sparkles className="h-4 w-4 text-white" />
              </span>
              <span className="font-serif-display text-base tracking-tight text-[#4a1226]">
                {t('common.appName')}
              </span>
            </Link>

            <nav className="flex items-center gap-1.5">
              <Link to="/library" className={navLinkClass(location.pathname.startsWith('/library') || location.pathname.startsWith('/papers'))}>
                <BookOpen className="h-4 w-4" />
                {t('nav.library')}
              </Link>
              <Link to="/nebula" className={navLinkClass(location.pathname.startsWith('/nebula'))}>
                <Network className="h-4 w-4" />
                {t('nav.nebula')}
              </Link>
              <Link to="/collision" className={navLinkClass(location.pathname.startsWith('/collision'))}>
                <FlaskConical className="h-4 w-4" />
                {t('nav.collision')}
              </Link>
              <Link to="/discovery" className={navLinkClass(location.pathname.startsWith('/discovery'))}>
                {discoveryRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {t('nav.discovery')}
                {discoveryRunning && (
                  <span className="ml-0.5 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] text-sky-700 border border-sky-300">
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
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/35 bg-[#fffcf9]/90 px-3 py-1.5 text-xs font-medium text-[#4e2d3b] hover:border-[#d6336c]/45 hover:bg-rose-50/70 transition disabled:opacity-50 shadow-sm"
              title={t('nav.exportTooltip')}
            >
              <Download className="h-3.5 w-3.5 text-[#c59b48]" />
              {exporting ? t('nav.exporting') : t('nav.exportMd')}
            </button>

            <div className="flex items-center gap-2 pl-2 border-l border-[#c59b48]/30">
              <button
                type="button"
                onClick={() => setPasswordModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/30 bg-white/80 px-2.5 py-1 text-xs font-medium text-[#5e3646] hover:border-[#d6336c]/45 hover:bg-rose-50 hover:text-[#3d1e2b] transition"
                title={t('auth.changePasswordTitle')}
              >
                <KeyRound className="h-3 w-3 text-[#c59b48]" />
                <span className="hidden md:inline">{user?.display_name}</span>
                <span className="text-[10px] text-[#9d174d]">{t('auth.changePasswordBtn')}</span>
              </button>
              <button
                onClick={handleLogout}
                className="rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-100/70 hover:text-[#881337] transition"
                title={t('nav.logout')}
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Stage — smoothly fades out when user enters 3D Hall Roam Mode */}
      <main
        data-functional-ui={!exploreMode ? 'true' : undefined}
        className={`flex-1 pt-4 transition-all duration-300 ${
          exploreMode ? 'opacity-0 pointer-events-none scale-[0.985]' : 'opacity-100'
        }`}
      >
        <Outlet />
      </main>

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />

      {/* Minimal Floating Bottom-Right 3D Roam Toggle */}
      <div data-spatial-hud="true" className="fixed bottom-5 right-5 z-40">
        <button
          type="button"
          onClick={() => {
            const entering = !exploreMode
            toggleExploreMode()
            if (entering) {
              window.dispatchEvent(new Event('spatial:request-look-lock'))
            }
          }}
          className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-xl backdrop-blur-md transition ${
            exploreMode
              ? 'border-[#d6336c] bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white'
              : 'border-[#c59b48]/50 bg-[#fffcf9]/90 text-[#4e2d3b] hover:border-[#d6336c]/60 hover:bg-rose-50'
          }`}
        >
          {exploreMode ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5 text-[#c59b48]" />}
          <span>{exploreMode ? t('nav.spatialReturnUi') : t('nav.spatialExplore')}</span>
        </button>
      </div>
    </div>
  )
}
