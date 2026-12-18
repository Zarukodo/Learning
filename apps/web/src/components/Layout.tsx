import { Link, Outlet, useLocation } from 'react-router-dom'
import {
  BookOpen,
  ChevronDown,
  Compass,
  Cpu,
  DatabaseBackup,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Loader2,
  LogOut,
  Network,
  PlugZap,
  Presentation,
  SlidersHorizontal,
  Sparkles,
  UserCircle2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { apiDownloadBlob } from '../api/client'
import { useAuthStore } from '../stores/authStore'
import { useDiscoveryStore } from '../stores/discoveryStore'
import { useI18nStore } from '../stores/i18nStore'
import { useNebulaStore } from '../stores/nebulaStore'
import { useSpatialStore } from '../stores/spatialStore'
import { ChangePasswordModal } from './ChangePasswordModal'
import { DataBackupGuideModal } from './DataBackupGuideModal'
import { LocaleSwitcher } from './LocaleSwitcher'

type NavMenuId = 'graph' | 'explore' | 'settings' | 'account' | null

export function Layout() {
  const { user, logout } = useAuthStore()
  const discoveryRunning = useDiscoveryStore((s) => s.jobStatus?.status === 'running')
  const resetDiscovery = useDiscoveryStore((s) => s.reset)
  const { exploreMode, toggleExploreMode, setExploreMode, resetSpatial } = useSpatialStore()
  const t = useI18nStore((s) => s.t)
  const location = useLocation()
  const [exporting, setExporting] = useState(false)
  const [navVisible, setNavVisible] = useState(false)
  const [openMenu, setOpenMenu] = useState<NavMenuId>(null)
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const [backupGuideOpen, setBackupGuideOpen] = useState(false)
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
      setOpenMenu(null)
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
    setOpenMenu(null)
    const prev = prevPathRef.current
    prevPathRef.current = location.pathname
    if (prev === null || prev === '/' || prev === location.pathname) {
      return
    }
    setExploreMode(false)
    useSpatialStore.getState().setLibrarianOpen(false)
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
    `inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-medium transition ${
      active
        ? 'bg-gradient-to-r from-[#d6336c]/15 to-[#f472b6]/15 text-[#9d174d] ring-1 ring-[#c59b48]/45 shadow-sm'
        : 'text-[#4e2d3b] hover:bg-rose-100/60 hover:text-[#3d1e2b]'
    }`

  const dropdownItemClass = (active: boolean) =>
    `flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium transition ${
      active
        ? 'bg-[#fceef3] text-[#9d174d] font-semibold'
        : 'text-[#4e2d3b] hover:bg-rose-50 hover:text-[#3d1e2b]'
    }`

  const isLibraryActive =
    location.pathname.startsWith('/library') || location.pathname.startsWith('/papers')
  const isOrganizeActive = location.pathname.startsWith('/organize')
  const isGraphActive =
    location.pathname.startsWith('/nebula') || location.pathname.startsWith('/collision')
  const isExploreActive =
    location.pathname.startsWith('/discovery') ||
    location.pathname.startsWith('/taste') ||
    location.pathname === '/onboarding'
  const isSettingsActive =
    location.pathname.startsWith('/settings') || location.pathname.startsWith('/integrations')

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
          className={`inline-flex items-center gap-1.5 rounded-b-xl border border-t-0 border-[#c59b48]/45 bg-[#fffcf9]/90 backdrop-blur-md px-3.5 py-0.5 text-[10px] font-medium text-[#7d5a68] shadow-sm transition-all duration-300 ${
            navVisible ? 'opacity-0 -translate-y-full pointer-events-none' : 'opacity-85 hover:opacity-100 hover:text-[#d6336c]'
          }`}
        >
          <Sparkles className="h-2.5 w-2.5 text-[#c59b48]" />
          <span>{t('nav.navHandle')}</span>
          <ChevronDown className="h-2.5 w-2.5" />
        </button>
      </div>

      {/* Auto-Hiding Top Navigation Bar (Compact 4-Group Architecture) */}
      <header
        ref={headerRef}
        data-spatial-hud="true"
        onMouseEnter={showNav}
        onMouseLeave={scheduleHideNav}
        onFocus={showNav}
        onBlur={scheduleHideNav}
        className={`fixed top-0 inset-x-0 z-50 border-b border-[#c59b48]/35 bg-[#fffcf9]/95 backdrop-blur-xl shadow-lg shadow-rose-900/10 transition-all duration-300 ${
          navVisible
            ? 'translate-y-0 opacity-100 pointer-events-auto'
            : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 pl-4 sm:pl-6 pr-20">
          <div className="flex items-center gap-5 min-w-0">
            <Link to="/library" className="flex items-center gap-2.5 text-[#3d1e2b] font-semibold shrink-0">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#d6336c] via-[#ec4899] to-[#d4af57] shadow-md shadow-rose-500/25 ring-1 ring-[#c59b48]/40">
                <Sparkles className="h-4 w-4 text-white" />
              </span>
              <span className="font-serif-display text-base tracking-tight text-[#4a1226] whitespace-nowrap">
                {t('common.appName')}
              </span>
            </Link>

            <nav className="flex items-center gap-1.5">
              {/* 1. My Library */}
              <Link to="/library" className={navLinkClass(isLibraryActive)}>
                <BookOpen className="h-4 w-4 shrink-0" />
                <span>{t('nav.library')}</span>
              </Link>

              {/* 1b. Organize Knowledge (Glass Whiteboard) */}
              <Link to="/organize" className={navLinkClass(isOrganizeActive)}>
                <Presentation className="h-4 w-4 shrink-0" />
                <span>{t('nav.organize')}</span>
              </Link>

              {/* 2. Knowledge Map & Synthesis Lab */}
              <div
                className="relative"
                onMouseEnter={() => setOpenMenu('graph')}
                onMouseLeave={() => setOpenMenu((m) => (m === 'graph' ? null : m))}
              >
                <div className="flex items-center">
                  <Link to="/nebula" className={navLinkClass(isGraphActive)}>
                    <Network className="h-4 w-4 shrink-0" />
                    <span>{t('nav.groupGraph')}</span>
                    <ChevronDown className="h-3.5 w-3.5 opacity-65" />
                  </Link>
                </div>
                {openMenu === 'graph' && (
                  <div className="absolute left-0 top-full pt-1.5 z-50">
                    <div className="w-48 rounded-2xl border border-[#c59b48]/40 bg-[#fffcf9] p-1.5 shadow-2xl space-y-0.5">
                      <Link to="/nebula" className={dropdownItemClass(location.pathname.startsWith('/nebula'))}>
                        <Network className="h-3.5 w-3.5 text-[#d6336c]" />
                        <span>{t('nav.nebula')}</span>
                      </Link>
                      <Link to="/collision" className={dropdownItemClass(location.pathname.startsWith('/collision'))}>
                        <FlaskConical className="h-3.5 w-3.5 text-[#c59b48]" />
                        <span>{t('nav.collision')}</span>
                      </Link>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Discovery, Taste & Background */}
              <div
                className="relative"
                onMouseEnter={() => setOpenMenu('explore')}
                onMouseLeave={() => setOpenMenu((m) => (m === 'explore' ? null : m))}
              >
                <Link to="/discovery" className={navLinkClass(isExploreActive)}>
                  {discoveryRunning ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-600" />
                  ) : (
                    <Compass className="h-4 w-4 shrink-0" />
                  )}
                  <span>{t('nav.groupExplore')}</span>
                  {discoveryRunning && (
                    <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] text-sky-700 border border-sky-300">
                      {t('nav.searching')}
                    </span>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 opacity-65" />
                </Link>
                {openMenu === 'explore' && (
                  <div className="absolute left-0 top-full pt-1.5 z-50">
                    <div className="w-52 rounded-2xl border border-[#c59b48]/40 bg-[#fffcf9] p-1.5 shadow-2xl space-y-0.5">
                      <Link to="/discovery" className={dropdownItemClass(location.pathname.startsWith('/discovery'))}>
                        <Sparkles className="h-3.5 w-3.5 text-[#c59b48]" />
                        <span>{t('nav.discovery')}</span>
                      </Link>
                      <Link to="/taste" className={dropdownItemClass(location.pathname.startsWith('/taste'))}>
                        <Compass className="h-3.5 w-3.5 text-[#d6336c]" />
                        <span>{t('nav.taste')}</span>
                      </Link>
                      <Link to="/onboarding" className={dropdownItemClass(location.pathname === '/onboarding')}>
                        <BookOpen className="h-3.5 w-3.5 text-sky-600" />
                        <span>{t('nav.interests')}</span>
                      </Link>
                    </div>
                  </div>
                )}
              </div>

              {/* 4. Settings (General, AI & MCP) */}
              <div
                className="relative"
                onMouseEnter={() => setOpenMenu('settings')}
                onMouseLeave={() => setOpenMenu((m) => (m === 'settings' ? null : m))}
              >
                <Link to="/settings/general" className={navLinkClass(isSettingsActive)}>
                  <SlidersHorizontal className="h-4 w-4 shrink-0" />
                  <span>{t('nav.settingsMenu')}</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-65" />
                </Link>
                {openMenu === 'settings' && (
                  <div className="absolute left-0 top-full pt-1.5 z-50">
                    <div className="w-56 rounded-2xl border border-[#c59b48]/40 bg-[#fffcf9] p-1.5 shadow-2xl space-y-0.5">
                      <Link
                        to="/settings/general"
                        className={dropdownItemClass(location.pathname.startsWith('/settings/general'))}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5 text-[#d6336c]" />
                        <span>{t('nav.settingsGeneral')}</span>
                      </Link>
                      <Link
                        to="/settings/models"
                        className={dropdownItemClass(location.pathname.startsWith('/settings/models'))}
                      >
                        <Cpu className="h-3.5 w-3.5 text-[#c59b48]" />
                        <span>{t('nav.settingsApi')}</span>
                      </Link>
                      <Link
                        to="/integrations/mcp"
                        className={dropdownItemClass(location.pathname.startsWith('/integrations'))}
                      >
                        <PlugZap className="h-3.5 w-3.5 text-[#d6336c]" />
                        <span>{t('nav.settingsMcp')}</span>
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <LocaleSwitcher compact />

            {/* Account & Vault Export Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setOpenMenu('account')}
              onMouseLeave={() => setOpenMenu((m) => (m === 'account' ? null : m))}
            >
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'account' ? null : 'account'))}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#c59b48]/35 bg-white/90 px-3 py-1.5 text-xs font-medium text-[#3d1e2b] hover:border-[#d6336c]/45 hover:bg-rose-50 transition shadow-sm"
              >
                <UserCircle2 className="h-3.5 w-3.5 text-[#c59b48]" />
                <span className="max-w-[110px] truncate">{user?.display_name || t('nav.accountMenu')}</span>
                <ChevronDown className="h-3 w-3 opacity-65" />
              </button>

              {openMenu === 'account' && (
                <div className="absolute right-0 top-full pt-1.5 z-50">
                  <div className="w-56 rounded-2xl border border-[#c59b48]/40 bg-[#fffcf9] p-1.5 shadow-2xl space-y-0.5">
                    <button
                      type="button"
                      onClick={handleExport}
                      disabled={exporting}
                      title={t('nav.exportTooltip')}
                      className="w-full flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 hover:text-[#3d1e2b] disabled:opacity-50 transition text-left"
                    >
                      <Download className="h-3.5 w-3.5 text-[#c59b48]" />
                      <span>{exporting ? t('nav.exporting') : t('nav.exportMd')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null)
                        setPasswordModalOpen(true)
                      }}
                      className="w-full flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 hover:text-[#3d1e2b] transition text-left"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-[#9d174d]" />
                      <span>{t('auth.changePasswordTitle')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null)
                        setBackupGuideOpen(true)
                      }}
                      className="w-full flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 hover:text-[#3d1e2b] transition text-left"
                    >
                      <DatabaseBackup className="h-3.5 w-3.5 text-emerald-700" />
                      <span>{t('nav.backupGuide')}</span>
                    </button>
                    <div className="my-1 border-t border-[#c59b48]/20" />
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 transition text-left"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>{t('nav.logout')}</span>
                    </button>
                  </div>
                </div>
              )}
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
      <DataBackupGuideModal open={backupGuideOpen} onClose={() => setBackupGuideOpen(false)} />

      {/* Minimal Floating Bottom-Right 3D Roam Toggle */}
      <div data-spatial-hud="true" className="fixed bottom-5 right-5 z-40">
        <button
          type="button"
          onClick={() => {
            const entering = !exploreMode
            useSpatialStore.getState().setLibrarianOpen(false)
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
