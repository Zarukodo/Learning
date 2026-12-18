import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowRight, BookmarkPlus, BookOpen, Check, Hand, Loader2, Power, RotateCcw, X } from 'lucide-react'
import { Layout } from './components/Layout'
import { DisplayComfortOverlay } from './components/DisplayComfortOverlay'
import { ShelfTaxonomyWorkbench } from './components/ShelfTaxonomyWorkbench'
import { SpatialTutorialOrb } from './components/SpatialTutorialOrb'
import { LibrarySceneMode, ThreeLibraryHall } from './components/ThreeLibraryHall'
import { AuthPage } from './features/auth/AuthPage'
import { CollisionPage } from './features/collision/CollisionPage'
import { DiscoveryPage } from './features/discovery/DiscoveryPage'
import { TastePage } from './features/discovery/TastePage'
import { LibraryPage } from './features/library/LibraryPage'
import { NebulaPage } from './features/nebula/NebulaPage'
import { OnboardingPage } from './features/onboarding/OnboardingPage'
import { LibrarianDrawer } from './features/organize/LibrarianDrawer'
import { OrganizePage } from './features/organize/OrganizePage'
import { ReaderPage } from './features/reader/ReaderPage'
import { ModelSettingsPage } from './features/settings/ModelSettingsPage'
import { useAuthStore } from './stores/authStore'
import { useDiscoveryStore } from './stores/discoveryStore'
import { useI18nStore } from './stores/i18nStore'
import { setDirectHallPreference, useSpatialStore } from './stores/spatialStore'
import { pickClassicalBookStyle } from './utils/bookInstancing'
import { useNebulaStore } from './stores/nebulaStore'

function resolveSceneMode(pathname: string): LibrarySceneMode {
  if (pathname.startsWith('/auth')) return 'auth'
  if (pathname === '/onboarding') return 'onboarding'
  if (pathname.startsWith('/papers')) return 'reader'
  if (pathname.startsWith('/organize')) return 'organize'
  if (pathname.startsWith('/discovery')) return 'discovery'
  if (pathname.startsWith('/nebula')) return 'nebula'
  if (pathname.startsWith('/collision')) return 'collision'
  if (pathname.startsWith('/taste')) return 'taste'
  if (pathname.startsWith('/settings') || pathname.startsWith('/integrations')) return 'settings'
  return 'library'
}

function SpatialBackdrop() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { token, user, logout } = useAuthStore()
  const {
    exploreMode,
    mouseMode,
    pointerLocked,
    tutorialOpen,
    taxonomyOpen,
    librarianOpen,
    exitDoorStep,
    nearLadderPrompt,
    hoveredTarget,
    inspectedCatalogItem,
    savingCatalogId,
    saveToast,
    heldBook,
    pendingBookDrop,
    movingBook,
    throwCharge,
    librarianReaction,
    chaosCount,
    setExploreMode,
    setLastPaperId,
    setInspectedCatalogItem,
    setTaxonomyOpen,
    setLibrarianOpen,
    setExitDoorStep,
    setSaveToast,
    setHeldBook,
    setPendingBookDrop,
    confirmPendingBookDrop,
    refreshShelves,
    refreshShelvesIfStale,
    saveCatalogBookToLibrary,
    resetSpatial,
  } = useSpatialStore()
  const { t, locale } = useI18nStore()
  const isEn = locale === 'en'
  const mode = resolveSceneMode(pathname)
  const [appShutdownState, setAppShutdownState] = useState<null | 'closing' | 'closed'>(null)

  const executeAppShutdown = async (shouldLogout: boolean) => {
    setExitDoorStep(null)
    if (shouldLogout) {
      setDirectHallPreference(false)
      useDiscoveryStore.getState().reset()
      useNebulaStore.getState().resetGuides()
      resetSpatial()
      logout()
    } else {
      // Keep stored auth token intact and skip login/intro straight into the 3D hall next launch
      setDirectHallPreference(true)
    }

    setAppShutdownState('closing')
    try {
      await fetch('/api/v1/system/shutdown', {
        method: 'POST',
        keepalive: true,
      })
    } catch {
      // Ignore if running without desktop launcher backend
    }

    window.setTimeout(() => {
      window.close()
    }, 150)

    window.setTimeout(() => {
      setAppShutdownState('closed')
    }, 700)
  }

  useEffect(() => {
    if (!exitDoorStep) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExitDoorStep(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [exitDoorStep, setExitDoorStep])

  useEffect(() => {
    if (!pendingBookDrop) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !movingBook) {
        setPendingBookDrop(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pendingBookDrop, movingBook, setPendingBookDrop])

  useEffect(() => {
    const match = pathname.match(/^\/papers\/([^/]+)/)
    if (match?.[1]) {
      setLastPaperId(match[1])
    }
  }, [pathname, setLastPaperId])

  useEffect(() => {
    if (token && user) {
      void refreshShelves()
    }
  }, [token, user, refreshShelves])

  // Keep 3D shelves synchronized when entering 3D roam, switching routes, or returning window focus
  useEffect(() => {
    if (!token || !user) return
    if (exploreMode) {
      void refreshShelves()
    } else {
      void refreshShelvesIfStale(3000)
    }
  }, [token, user, exploreMode, pathname, refreshShelves, refreshShelvesIfStale])

  useEffect(() => {
    if (!token || !user) return
    const handleSync = () => {
      if (document.visibilityState === 'visible') {
        void refreshShelvesIfStale(3000)
      }
    }
    window.addEventListener('focus', handleSync)
    document.addEventListener('visibilitychange', handleSync)
    return () => {
      window.removeEventListener('focus', handleSync)
      document.removeEventListener('visibilitychange', handleSync)
    }
  }, [token, user, refreshShelvesIfStale])

  // Periodic lightweight DB sync while standing inside 3D Roam Mode (no LLM tokens used)
  useEffect(() => {
    if (!token || !user || !exploreMode) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshShelvesIfStale(8000)
      }
    }, 10000)
    return () => window.clearInterval(timer)
  }, [token, user, exploreMode, refreshShelvesIfStale])

  return (
    <>
      <ThreeLibraryHall
        mode={mode}
        calmOverlay={mode === 'reader' && !exploreMode}
        onSelectStation={(route) => navigate(route)}
        onOpenPaper={(paperId) => navigate(`/papers/${paperId}`)}
        onInspectCatalogItem={(item) => setInspectedCatalogItem(item)}
        onOpenTaxonomy={() => setTaxonomyOpen(true)}
        onOpenLibrarian={() => setLibrarianOpen(true)}
        onOpenExitDoor={() => setExitDoorStep('leave')}
      />

      {/* Center Crosshair Reticle in FPS View Look Mode — lights up gold when aiming at an interactive object */}
      {exploreMode && mouseMode === 'look' && (
        <div
          aria-hidden="true"
          data-spatial-crosshair="true"
          className="pointer-events-none fixed inset-0 z-30 flex flex-col items-center justify-center"
        >
          <div className="relative flex items-center justify-center">
            {/* Horizontal & Vertical Crosshair Hairlines */}
            <span
              className={`absolute h-[1.5px] w-6 transition-colors duration-150 ${
                hoveredTarget ? 'bg-amber-300/90' : 'bg-white/75'
              }`}
            />
            <span
              className={`absolute h-6 w-[1.5px] transition-colors duration-150 ${
                hoveredTarget ? 'bg-amber-300/90' : 'bg-white/75'
              }`}
            />
            <div
              className={`relative rounded-full border border-white transition-all duration-150 ${
                hoveredTarget
                  ? 'h-3.5 w-3.5 bg-[#f59e0b] shadow-lg shadow-amber-400/80 ring-4 ring-amber-300/55 scale-110'
                  : 'h-2 w-2 bg-[#d6336c]/90 shadow-md ring-2 ring-[#c59b48]/70'
              }`}
            />
          </div>
          {!pointerLocked && (
            <div className="mt-5 rounded-full bg-[#24160e]/60 px-3 py-1 text-[10px] font-medium text-[#fbf6ec]/90 backdrop-blur-sm border border-[#c8a252]/35">
              按 TAB 鎖定固定準心 · ESC 退出顯示鼠標
            </div>
          )}
          {throwCharge > 0.02 && (
            <div className="mt-4 w-44 rounded-full border border-[#c8a252]/70 bg-[#24160e]/75 p-1 backdrop-blur-md shadow-xl">
              <div className="mb-0.5 flex items-center justify-between px-1.5 text-[10px] font-semibold text-amber-200">
                <span>{t('nav.throwChargeLabel')}</span>
                <span>{Math.round(throwCharge * 100)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#f59e0b] via-[#fbbf24] to-[#ec4899] transition-all duration-75"
                  style={{ width: `${Math.round(throwCharge * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Throw Charge Indicator in Free-Cursor Interact Mode */}
      {exploreMode && mouseMode !== 'look' && throwCharge > 0.02 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed bottom-36 left-1/2 -translate-x-1/2 z-30 w-48 rounded-full border border-[#c8a252]/75 bg-[#24160e]/80 p-1.5 backdrop-blur-md shadow-xl"
        >
          <div className="mb-0.5 flex items-center justify-between px-1.5 text-[10px] font-semibold text-amber-200">
            <span>{t('nav.throwChargeLabel')}</span>
            <span>{Math.round(throwCharge * 100)}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#f59e0b] via-[#fbbf24] to-[#ec4899] transition-all duration-75"
              style={{ width: `${Math.round(throwCharge * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Top-Right Glowing Tutorial Orb (auto-opens on first use after login/launch) */}
      {token && user && <SpatialTutorialOrb />}

      {/* Custom Bookshelf Classification Workbench */}
      <ShelfTaxonomyWorkbench />

      {/* Standby AI Librarian Drawer (always mounted outside <main> so it works on all routes & in 3D Hall) */}
      <LibrarianDrawer
        open={librarianOpen}
        onClose={() => setLibrarianOpen(false)}
        onPinnedToBoard={() => window.dispatchEvent(new Event('boards:refresh'))}
      />

      {/* Projected 3D Hover Tooltip (Stations / Scene Objects / Books / Drop Targets) — suppressed on Librarian while reaction bubble is showing */}
      {hoveredTarget &&
        !(
          librarianReaction &&
          hoveredTarget.kind === 'station' &&
          hoveredTarget.route === '__LIBRARIAN__'
        ) &&
        exploreMode &&
        !tutorialOpen &&
        !taxonomyOpen &&
        !librarianOpen &&
        !inspectedCatalogItem &&
        !exitDoorStep &&
        !pendingBookDrop && (
          <div
            style={{
              left: Math.min(window.innerWidth - 150, Math.max(150, hoveredTarget.x)),
              top: Math.max(72, hoveredTarget.y),
            }}
            className="pointer-events-none fixed z-30 -translate-x-1/2 -translate-y-full max-w-[290px] rounded-2xl border border-[#c59b48]/60 bg-[#fffcf9]/95 px-3.5 py-2 shadow-2xl backdrop-blur-md text-center"
          >
            {hoveredTarget.kind === 'station' ? (
              heldBook && hoveredTarget.route === '__LATEST_PAPER__' ? (
                <>
                  <div className="font-serif-display text-xs font-bold text-[#9d174d]">
                    {t('nav.deskPlaceTitle')}
                  </div>
                  <div className="text-[11px] text-[#5e3646] mt-0.5">{t('nav.deskPlaceSub')}</div>
                </>
              ) : heldBook && hoveredTarget.route === '__LIBRARIAN__' ? (
                <>
                  <div className="font-serif-display text-xs font-bold text-[#be185d]">
                    {t('nav.librarianWeaponTitle')}
                  </div>
                  <div className="text-[11px] text-[#5e3646] mt-0.5">{t('nav.librarianWeaponHint')}</div>
                </>
              ) : (
                <>
                  <div className="font-serif-display text-xs font-bold text-[#3d1e2b]">
                    {t(hoveredTarget.titleKey)}
                  </div>
                  <div className="text-[11px] text-[#7d5a68] mt-0.5">{t(hoveredTarget.subtitleKey)}</div>
                  {hoveredTarget.route === '__LIBRARIAN__' ? (
                    <div className="text-[10px] font-medium text-[#be185d] mt-0.5">
                      {t('nav.librarianPunchHint')}
                    </div>
                  ) : hoveredTarget.route !== '__EXIT_DOOR__' ? (
                    <div className="text-[10px] font-medium text-[#9a6b1b] mt-0.5">
                      {t('nav.stationPickupHint')}
                    </div>
                  ) : null}
                </>
              )
            ) : hoveredTarget.kind === 'scene_object' ? (
              <>
                <div className="flex items-center justify-center gap-1.5 text-[10px] font-semibold text-[#9a6b1b]">
                  <span>
                    {hoveredTarget.weight === 'light'
                      ? t('nav.weightLight')
                      : hoveredTarget.weight === 'medium'
                      ? t('nav.weightMedium')
                      : t('nav.weightHeavy')}
                  </span>
                  {hoveredTarget.hp < hoveredTarget.maxHp && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.2 text-rose-700">
                      HP {Math.max(0, Math.ceil(hoveredTarget.hp))}/{hoveredTarget.maxHp}
                    </span>
                  )}
                </div>
                <div className="font-serif-display text-xs font-bold text-[#3d1e2b] line-clamp-2 mt-0.5">
                  {hoveredTarget.title}
                </div>
                <div className="text-[10px] font-medium text-[#be185d] mt-0.5">
                  {t('nav.sceneObjectHint')}
                </div>
              </>
            ) : hoveredTarget.kind === 'loose_book' ? (
              <>
                <div className="text-[10px] font-semibold text-[#9a6b1b]">
                  {hoveredTarget.source === 'prop' ? t('nav.holdingFromHall') : t('nav.poolOriginTag')}
                </div>
                <div className="font-serif-display text-xs font-bold text-[#3d1e2b] line-clamp-2 mt-0.5">
                  {hoveredTarget.title}
                </div>
                <div className="text-[10px] font-medium text-[#be185d] mt-0.5">
                  {t('nav.looseBookPickupHint')}
                </div>
              </>
            ) : hoveredTarget.kind === 'shelf_drop' ? (
              <>
                <div className="text-[10px] font-semibold text-amber-800">
                  {hoveredTarget.side === 'left'
                    ? t('nav.dropLeftShelfLabel', {
                        category: hoveredTarget.categoryName || 'Collection',
                        bay: hoveredTarget.bayCode,
                      })
                    : t('nav.dropRightShelfLabel', { bay: hoveredTarget.bayCode })}
                </div>
                <div className="text-[10px] text-[#7d5a68] mt-0.5">
                  {hoveredTarget.side === 'left'
                    ? heldBook?.kind === 'catalog_book'
                      ? t('nav.dropPoolToLeftHint')
                      : heldBook?.kind === 'user_book' &&
                        heldBook.sourceCategoryId === hoveredTarget.categoryId
                      ? t('nav.dropSameCategoryHint')
                      : t('nav.dropLeftToLeftHint')
                    : heldBook?.kind === 'user_book'
                    ? t('nav.dropLeftToPoolHint')
                    : t('nav.dropSamePoolHint')}
                </div>
              </>
            ) : hoveredTarget.kind === 'user_book' ? (
              <>
                <div className="text-[10px] font-semibold text-[#be185d]">
                  {hoveredTarget.categoryName ||
                    (hoveredTarget.section === 'completed'
                      ? t('library.stageTransformed')
                      : hoveredTarget.paper.lifecycle_stage === 'star'
                      ? t('library.stageStar')
                      : t('library.stageStardust'))}{' '}
                  · {hoveredTarget.paper.primary_discipline}
                </div>
                <div className="font-serif-display text-xs font-bold text-[#3d1e2b] line-clamp-2 mt-0.5">
                  {hoveredTarget.paper.title}
                </div>
                <div className="text-[10px] text-[#7d5a68] mt-0.5">{t('nav.bookClickOpen')}</div>
                <div className="text-[10px] font-medium text-[#9a6b1b] mt-0.5">{t('nav.bookPickupHint')}</div>
              </>
            ) : (
              <>
                <div className="text-[10px] font-semibold text-sky-700">
                  {hoveredTarget.item.catalog_paper.primary_discipline}
                  {hoveredTarget.item.saved_paper_id ? ` · ${t('nav.bookAlreadySaved')}` : ''}
                </div>
                <div className="font-serif-display text-xs font-bold text-[#3d1e2b] line-clamp-2 mt-0.5">
                  {hoveredTarget.item.catalog_paper.title}
                </div>
                <div className="text-[10px] text-[#7d5a68] mt-0.5">{t('nav.bookClickInspect')}</div>
                <div className="text-[10px] font-medium text-[#9a6b1b] mt-0.5">{t('nav.bookPickupHint')}</div>
              </>
            )}
          </div>
        )}

      {/* Projected Comic Speech Bubble & Hit-Word when interacting / fighting with AI Librarian (strictly on top at z-40) */}
      {exploreMode &&
        librarianReaction &&
        !tutorialOpen &&
        !taxonomyOpen &&
        !librarianOpen &&
        !inspectedCatalogItem &&
        !exitDoorStep &&
        !pendingBookDrop && (
          <div
            aria-hidden="true"
            style={{
              left: Math.min(window.innerWidth - 165, Math.max(165, librarianReaction.screenX)),
              top: Math.max(86, Math.min(window.innerHeight - 120, librarianReaction.screenY)),
            }}
            className="pointer-events-none fixed z-40 -translate-x-1/2 -translate-y-full flex flex-col items-center gap-1"
          >
            <div className="flex items-center gap-1.5">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-black tracking-wide shadow-lg border ${
                  librarianReaction.mood === 'ko'
                    ? 'bg-rose-600 text-white border-amber-300 animate-bounce'
                    : librarianReaction.mood === 'recovered'
                    ? 'bg-emerald-600 text-white border-emerald-200'
                    : 'bg-gradient-to-r from-amber-400 to-rose-500 text-white border-white/80'
                }`}
              >
                {librarianReaction.hitWord}
              </span>
              {librarianReaction.combo > 1 && (
                <span className="rounded-full bg-[#24160e]/85 px-2 py-0.5 text-[10px] font-bold text-amber-300 border border-[#c8a252]/60 shadow">
                  {librarianReaction.combo}x
                </span>
              )}
            </div>
            <div className="max-w-[270px] rounded-2xl border-2 border-[#c59b48]/80 bg-[#fffcf9] px-3.5 py-2 text-center text-xs font-bold text-[#3d1e2b] shadow-2xl">
              {librarianReaction.text}
            </div>
          </div>
        )}

      {/* Held-Book HUD Bar while carrying a book in 3D Hall */}
      {exploreMode && heldBook && !pendingBookDrop && !tutorialOpen && !taxonomyOpen && !librarianOpen && !inspectedCatalogItem && !exitDoorStep && (
        <div
          data-spatial-hud="true"
          className="fixed bottom-16 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-3 rounded-2xl border border-[#c8a252]/75 bg-[#fffcf9]/95 px-4 py-2.5 shadow-2xl backdrop-blur-md max-w-[92vw]"
        >
          <span
            className="flex h-7 w-5 shrink-0 rounded-sm border border-[#c8a252]/60 shadow-inner"
            style={{ backgroundColor: heldBook.coverHex }}
          />
          <div className="min-w-0 max-w-[360px]">
            <div className="text-[10px] font-semibold text-[#9a6b1b]">
              {heldBook.kind === 'user_book'
                ? t('nav.holdingFromShelf', { category: heldBook.sourceCategoryName })
                : heldBook.kind === 'prop_book'
                ? t('nav.holdingFromHall')
                : heldBook.kind === 'scene_object'
                ? t('nav.holdingSceneObject')
                : t('nav.holdingFromPool')}
            </div>
            <div className="truncate text-xs font-bold text-[#3d1e2b]">
              {heldBook.kind === 'user_book'
                ? heldBook.paper.title
                : heldBook.kind === 'prop_book' || heldBook.kind === 'scene_object'
                ? heldBook.title
                : heldBook.item.catalog_paper.title}
            </div>
            <div className="text-[10px] text-[#7d5a68]">
              {heldBook.kind === 'scene_object' || heldBook.kind === 'prop_book'
                ? t('nav.holdingObjectGuide')
                : t('nav.holdingGuide')}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setHeldBook(null)}
            className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/40 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#4e2d3b] hover:bg-rose-50 transition shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            {t('nav.returnToOriginBtn')}
          </button>
        </div>
      )}

      {/* Bottom-Center Hold-Shift Ladder Prompt */}
      {exploreMode && nearLadderPrompt && !tutorialOpen && !inspectedCatalogItem && !taxonomyOpen && !exitDoorStep && (
        <div
          data-spatial-hud="true"
          className={`pointer-events-none fixed ${
            heldBook ? 'bottom-32' : 'bottom-16'
          } left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 rounded-full border border-[#c8a252]/70 bg-[#fbf6ec]/95 px-4 py-2 text-xs font-semibold text-[#4a2d1b] shadow-xl backdrop-blur-md`}
        >
          <span>🪜</span>
          <span>
            {nearLadderPrompt === 'up' ? t('nav.ladderClimbUp') : t('nav.ladderClimbDown')}
          </span>
        </div>
      )}

      {/* Save Toast in 3D Hall */}
      {saveToast && (
        <div
          data-spatial-hud="true"
          className={`fixed ${
            heldBook ? 'bottom-32' : 'bottom-16'
          } left-1/2 -translate-x-1/2 z-40 inline-flex items-center gap-2 rounded-full border border-sky-300 bg-[#fffcf9]/95 px-4 py-2 text-xs font-medium text-sky-900 shadow-xl`}
        >
          <Check className="h-3.5 w-3.5 text-sky-600" />
          <span>{saveToast}</span>
        </div>
      )}

      {/* One-Click Restore All Button (Bottom-Left in 3D Roam Mode) */}
      {exploreMode && !tutorialOpen && !taxonomyOpen && !librarianOpen && !exitDoorStep && !pendingBookDrop && (
        <div data-spatial-hud="true" className="fixed bottom-5 left-5 z-40">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('spatial:restore-all'))}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-xl backdrop-blur-md transition ${
              chaosCount > 0
                ? 'border-[#d6336c]/60 bg-[#fffcf9]/95 text-[#9d174d] hover:bg-rose-50'
                : 'border-[#c59b48]/50 bg-[#fffcf9]/90 text-[#4e2d3b] hover:border-[#d6336c]/50 hover:bg-rose-50'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#c59b48]" />
            <span>{t('nav.restoreAllBtn')}</span>
            {chaosCount > 0 && (
              <span className="rounded-full bg-[#d6336c] px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                {chaosCount}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Grand Entrance Door Two-Step Confirmation Modal ("是否要離開？" -> "是否登出？") */}
      {exitDoorStep && (
        <div
          data-spatial-hud="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#23140b]/45 px-4 backdrop-blur-sm"
          onClick={() => setExitDoorStep(null)}
        >
          <div
            className="relative w-full max-w-md rounded-3xl border border-[#c8a252]/65 bg-[#fffcf9] p-6 shadow-2xl space-y-5 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setExitDoorStep(null)}
              aria-label={t('common.close')}
              className="absolute top-3.5 right-3.5 rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="space-y-2 pt-1">
              <h3 className="font-serif-display text-xl font-bold text-[#3d1e2b]">
                {exitDoorStep === 'leave'
                  ? isEn
                    ? 'Leave LearningLibrary?'
                    : '是否要離開？'
                  : isEn
                  ? 'Log out before closing?'
                  : '是否登出？'}
              </h3>
              <p className="text-xs text-[#7d5a68] leading-relaxed">
                {exitDoorStep === 'leave'
                  ? isEn
                    ? 'Choosing Yes will close the entire application and terminate background processes.'
                    : '選擇「是」將關閉整個應用程式與背景處理程序。'
                  : isEn
                  ? 'Choose No to stay signed in and close — next launch opens directly into the 3D hall. Choose Yes to log out and close.'
                  : '選擇「否」將保留登入狀態並關閉程式，下次開啟會直接進入 3D 大廳跳過初始頁面；選擇「是」則會登出帳號並關閉程式。'}
              </p>
            </div>

            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (exitDoorStep === 'logout') {
                    void executeAppShutdown(false)
                  } else {
                    setExitDoorStep(null)
                  }
                }}
                className="flex-1 rounded-xl border border-[#c8a252]/45 bg-white px-4 py-2.5 text-xs font-semibold text-[#4e2d3b] hover:bg-rose-50 transition"
              >
                {exitDoorStep === 'logout'
                  ? isEn
                    ? 'No (Stay Signed In)'
                    : '否（直接離開）'
                  : isEn
                  ? 'No'
                  : '否'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (exitDoorStep === 'leave') {
                    setExitDoorStep('logout')
                  } else {
                    void executeAppShutdown(true)
                  }
                }}
                className="flex-1 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2.5 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 transition"
              >
                {exitDoorStep === 'logout'
                  ? isEn
                    ? 'Yes (Log Out & Exit)'
                    : '是（登出並離開）'
                  : isEn
                  ? 'Yes'
                  : '是'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Clean Shutdown Overlay */}
      {appShutdownState && (
        <div
          data-spatial-hud="true"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1e120a]/92 px-4 backdrop-blur-md"
        >
          <div className="w-full max-w-md rounded-3xl border border-[#c8a252]/60 bg-[#fffcf9] p-7 shadow-2xl text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6b252b] to-[#c8a252] text-white shadow-md">
              {appShutdownState === 'closing' ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Power className="h-5 w-5" />
              )}
            </div>
            <h3 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
              {appShutdownState === 'closing'
                ? isEn
                  ? 'Shutting down application & background tasks...'
                  : '正在安全關閉應用程式與背景程序…'
                : isEn
                ? 'Application and background tasks have closed'
                : '應用程式與背景程序已安全關閉'}
            </h3>
            <p className="text-xs text-[#7d5a68] leading-relaxed">
              {appShutdownState === 'closing'
                ? isEn
                  ? 'Saving your state and stopping the local server.'
                  : '正在停止本機伺服器與排程任務並關閉視窗。'
                : isEn
                ? 'All background processes have stopped cleanly. You may close this browser tab now.'
                : '所有背景處理程序皆已結束，若瀏覽器分頁尚未自動關閉，您可直接關閉此分頁。'}
            </p>
          </div>
        </div>
      )}

      {/* Right Exploration Shelf Book Inspection Modal */}
      {inspectedCatalogItem && (
        <div
          data-spatial-hud="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/35 px-4 backdrop-blur-sm"
          onClick={() => setInspectedCatalogItem(null)}
        >
          <div
            className="w-full max-w-lg rounded-3xl border border-[#c59b48]/50 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 font-medium text-sky-800">
                    {inspectedCatalogItem.catalog_paper.primary_discipline}
                  </span>
                  <span className="text-[#7d5a68]">
                    {inspectedCatalogItem.catalog_paper.venue ||
                      inspectedCatalogItem.catalog_paper.source_type}
                    {inspectedCatalogItem.catalog_paper.published_year
                      ? ` · ${inspectedCatalogItem.catalog_paper.published_year}`
                      : ''}
                  </span>
                </div>
                <h3 className="font-serif-display text-lg font-bold text-[#3d1e2b] leading-snug">
                  {inspectedCatalogItem.catalog_paper.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedCatalogItem(null)}
                className="rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {inspectedCatalogItem.catalog_paper.core_tension && (
              <div className="rounded-2xl border border-rose-200 bg-[#fceef3]/75 p-3.5 text-xs text-[#5b1831] leading-relaxed">
                {inspectedCatalogItem.catalog_paper.core_tension}
              </div>
            )}

            <p className="text-xs text-[#5e3646] leading-relaxed line-clamp-5">
              {inspectedCatalogItem.catalog_paper.abstract_analogy ||
                inspectedCatalogItem.catalog_paper.abstract}
            </p>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#c59b48]/25">
              <button
                type="button"
                onClick={() => setInspectedCatalogItem(null)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
              >
                {t('common.close')}
              </button>

              <button
                type="button"
                onClick={() => {
                  const item = inspectedCatalogItem
                  const role = item.saved_paper_id ? 'pool_saved' : 'pool_new'
                  const coverHex = pickClassicalBookStyle(item.catalog_paper.id, role).coverHex
                  setInspectedCatalogItem(null)
                  setHeldBook({ kind: 'catalog_book', item, coverHex })
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3.5 py-2 text-xs font-semibold text-[#8f6318] hover:bg-amber-100/70 transition"
              >
                <Hand className="h-3.5 w-3.5" />
                {t('nav.pickUpBookBtn')}
              </button>

              {inspectedCatalogItem.saved_paper_id ? (
                <button
                  type="button"
                  onClick={() => {
                    const pid = inspectedCatalogItem.saved_paper_id!
                    setInspectedCatalogItem(null)
                    setExploreMode(false)
                    navigate(`/papers/${pid}`)
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 shadow-sm"
                >
                  {t('nav.openInDesk')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={savingCatalogId === inspectedCatalogItem.catalog_paper.id}
                  onClick={async () => {
                    const cp = inspectedCatalogItem.catalog_paper
                    await saveCatalogBookToLibrary(cp.id)
                    setSaveToast(t('nav.takenToast', { title: cp.title }))
                    window.setTimeout(() => setSaveToast(''), 3500)
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 disabled:opacity-50"
                >
                  {savingCatalogId === inspectedCatalogItem.catalog_paper.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  )}
                  {savingCatalogId === inspectedCatalogItem.catalog_paper.id
                    ? t('nav.takingToLibrary')
                    : t('nav.takeToLibrary')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Secondary Confirmation Modal for Manual 3D Book Placement */}
      {pendingBookDrop && (
        <div
          data-spatial-hud="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#23140b]/45 px-4 backdrop-blur-sm"
          onClick={() => !movingBook && setPendingBookDrop(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-[#c8a252]/65 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-xl shrink-0 ${
                    pendingBookDrop.target === 'right_shelf'
                      ? 'bg-rose-100 text-[#be185d]'
                      : 'bg-amber-100 text-[#9a6b1b]'
                  }`}
                >
                  {pendingBookDrop.target === 'right_shelf' ? (
                    <AlertTriangle className="h-4.5 w-4.5" />
                  ) : (
                    <BookOpen className="h-4.5 w-4.5" />
                  )}
                </span>
                <div>
                  <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                    {t('nav.confirmDropTitle')}
                  </h3>
                  <p className="text-[11px] text-[#7d5a68]">
                    {pendingBookDrop.target === 'desk'
                      ? t('nav.confirmDropTargetDesk')
                      : pendingBookDrop.target === 'left_shelf'
                      ? t('nav.confirmDropTargetLeft', {
                          category: pendingBookDrop.targetCategoryName,
                          bay: pendingBookDrop.bayCode,
                        })
                      : t('nav.confirmDropTargetRight', { bay: pendingBookDrop.bayCode })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={movingBook}
                onClick={() => setPendingBookDrop(null)}
                className="rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b] disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-2xl border border-[#c59b48]/30 bg-white p-3.5 space-y-2">
              <div className="text-xs font-bold text-[#3d1e2b] line-clamp-2">
                {pendingBookDrop.book.kind === 'user_book'
                  ? pendingBookDrop.book.paper.title
                  : pendingBookDrop.book.item.catalog_paper.title}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[#5e3646]">
                  {pendingBookDrop.book.kind === 'user_book'
                    ? pendingBookDrop.book.sourceCategoryName
                    : t('nav.poolOriginTag')}
                </span>
                <ArrowRight className="h-3 w-3 text-[#c59b48]" />
                <span className="rounded-md border border-[#c59b48]/45 bg-[#fffaf0] px-2 py-0.5 font-semibold text-[#8f6318]">
                  {pendingBookDrop.target === 'desk'
                    ? t('nav.deskTargetTag')
                    : pendingBookDrop.target === 'left_shelf'
                    ? pendingBookDrop.targetCategoryName
                    : t('nav.poolOriginTag')}
                </span>
              </div>
            </div>

            {pendingBookDrop.target === 'right_shelf' ? (
              <div className="rounded-2xl border border-rose-300 bg-rose-50/90 p-3.5 text-xs text-rose-900 leading-relaxed space-y-1">
                <div className="font-semibold text-[#be185d]">{t('nav.dropWarningClearTitle')}</div>
                <p>{t('nav.dropWarningClearDesc')}</p>
              </div>
            ) : pendingBookDrop.target === 'left_shelf' && pendingBookDrop.book.kind === 'catalog_book' ? (
              <div className="rounded-2xl border border-sky-200 bg-sky-50/80 p-3.5 text-xs text-sky-950 leading-relaxed">
                {t('nav.dropPoolToLeftDetail', { category: pendingBookDrop.targetCategoryName })}
              </div>
            ) : pendingBookDrop.target === 'desk' ? (
              <div className="rounded-2xl border border-sky-200 bg-sky-50/80 p-3.5 text-xs text-sky-950 leading-relaxed">
                {t('nav.dropPoolToDeskDetail')}
              </div>
            ) : (
              <div className="rounded-2xl border border-amber-200 bg-[#fffaf0] p-3.5 text-xs text-[#5e3646] leading-relaxed">
                {t('nav.dropLeftToLeftDetail', {
                  from:
                    pendingBookDrop.book.kind === 'user_book'
                      ? pendingBookDrop.book.sourceCategoryName
                      : '',
                  to: pendingBookDrop.targetCategoryName,
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={movingBook}
                onClick={() => {
                  setPendingBookDrop(null)
                  setHeldBook(null)
                }}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs font-medium text-[#7d5a68] hover:bg-rose-50 disabled:opacity-50"
              >
                {t('nav.returnToOriginBtn')}
              </button>
              <button
                type="button"
                disabled={movingBook}
                onClick={() => setPendingBookDrop(null)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 disabled:opacity-50"
              >
                {t('nav.keepHoldingBtn')}
              </button>
              <button
                type="button"
                disabled={movingBook}
                onClick={() => void confirmPendingBookDrop()}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-md transition disabled:opacity-50 ${
                  pendingBookDrop.target === 'right_shelf'
                    ? 'bg-[#be185d] hover:bg-[#9d174d]'
                    : 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] hover:brightness-105'
                }`}
              >
                {movingBook && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('nav.confirmDropBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function AuthCallbackPage() {
  const [params] = useSearchParams()
  const { setToken, fetchMe } = useAuthStore()
  const t = useI18nStore((s) => s.t)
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
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="salon-surface rounded-2xl px-6 py-4 text-sm text-[#5e3646]">
        {t('nav.googleAuthCallback')}
      </div>
    </div>
  )
}

function ProtectedApp() {
  const { token, user, loading, fetchMe } = useAuthStore()
  const { t, syncWithProfile } = useI18nStore()
  const location = useLocation()

  useEffect(() => {
    if (token && !user) {
      fetchMe()
    }
  }, [token, user, fetchMe])

  useEffect(() => {
    const profileLang = (user?.reading_preferences as { language?: string } | undefined)?.language
    if (user && profileLang) {
      void syncWithProfile(profileLang)
    }
  }, [user, syncWithProfile])

  if (!token) {
    return <Navigate to="/auth" replace />
  }
  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="salon-surface rounded-2xl px-6 py-4 text-sm text-[#5e3646]">
          {t('nav.wakingUp')}
        </div>
      </div>
    )
  }
  if (
    !user.onboarding_completed &&
    location.pathname !== '/onboarding' &&
    !location.pathname.startsWith('/settings') &&
    !location.pathname.startsWith('/integrations')
  ) {
    return <Navigate to="/onboarding" replace />
  }

  return <Layout />
}

export default function App() {
  const { token, user } = useAuthStore()
  const initialized = useI18nStore((s) => s.initialized)

  if (!initialized) {
    return <div className="min-h-screen bg-[#fff8fa]" />
  }

  return (
      <BrowserRouter>
        <DisplayComfortOverlay />
        <SpatialBackdrop />
      <div className="relative z-10 min-h-screen">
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
            <Route path="/organize" element={<OrganizePage />} />
            <Route path="/nebula" element={<NebulaPage />} />
            <Route path="/collision" element={<CollisionPage />} />
            <Route path="/discovery" element={<DiscoveryPage />} />
            <Route path="/taste" element={<TastePage />} />
            <Route path="/papers/:id" element={<ReaderPage />} />
            <Route path="/settings/general" element={<ModelSettingsPage />} />
            <Route path="/settings/models" element={<ModelSettingsPage />} />
            <Route path="/integrations/mcp" element={<ModelSettingsPage />} />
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
      </div>
    </BrowserRouter>
  )
}
