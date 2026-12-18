import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Compass,
  Eye,
  FolderKanban,
  Gauge,
  HelpCircle,
  Map,
  MousePointerClick,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'
import { useI18nStore } from '../stores/i18nStore'
import { useSpatialStore } from '../stores/spatialStore'

export function SpatialTutorialOrb() {
  const navigate = useNavigate()
  const { tutorialOpen, setTutorialOpen, setExploreMode, setMouseMode, qualityMode, toggleQualityMode } =
    useSpatialStore()
  const { t, locale } = useI18nStore()
  const isEn = locale === 'en'

  // Interactive mini-demo state inside modal
  const [demoPos, setDemoPos] = useState({ x: 50, y: 68 })
  const [demoMode, setDemoMode] = useState<'look' | 'interact'>('look')
  const [demoPicked, setDemoPicked] = useState(false)
  const [demoJumping, setDemoJumping] = useState(false)

  useEffect(() => {
    if (!tutorialOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTutorialOpen(false)
        return
      }
      if (e.code === 'Space') {
        e.preventDefault()
        setDemoJumping(true)
        window.setTimeout(() => setDemoJumping(false), 320)
        return
      }
      if (e.key === 'ArrowUp' || e.code === 'KeyW') {
        e.preventDefault()
        setDemoPos((p) => ({ ...p, y: Math.max(16, p.y - 8) }))
      } else if (e.key === 'ArrowDown' || e.code === 'KeyS') {
        e.preventDefault()
        setDemoPos((p) => ({ ...p, y: Math.min(86, p.y + 8) }))
      } else if (e.key === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault()
        setDemoPos((p) => ({ ...p, x: Math.max(22, p.x - 8) }))
      } else if (e.key === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault()
        setDemoPos((p) => ({ ...p, x: Math.min(78, p.x + 8) }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tutorialOpen, setTutorialOpen])

  const nudge = (dx: number, dy: number) => {
    setDemoPos((p) => ({
      x: Math.max(22, Math.min(78, p.x + dx)),
      y: Math.max(16, Math.min(86, p.y + dy)),
    }))
  }

  return (
    <>
      {/* Top-Right Warm Manor Amber-Gold Medallion Orb */}
      <button
        type="button"
        data-spatial-hud="true"
        onClick={() => setTutorialOpen(true)}
        aria-label={t('nav.tutorialTitle')}
        title={t('nav.tutorialTitle')}
        className="group fixed top-4 right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full focus:outline-none"
      >
        <span className="absolute inset-0 rounded-full bg-gradient-to-tr from-[#d4af57]/60 via-[#f59e0b]/55 to-[#fde68a]/65 blur-md opacity-85 group-hover:opacity-100 group-hover:scale-125 transition-all duration-300 animate-pulse" />
        <span className="absolute inset-0.5 rounded-full border-2 border-[#c89d42] shadow-[0_0_16px_rgba(200,157,66,0.5)] group-hover:rotate-45 transition-transform duration-700" />
        <span className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#fef3c7]/85 bg-[radial-gradient(circle_at_35%_30%,#fffbeb_0%,#f59e0b_52%,#78350f_100%)] shadow-[0_0_16px_rgba(245,158,11,0.55),inset_0_0_8px_rgba(255,245,214,0.65)] group-hover:scale-110 transition-transform">
          <Sparkles className="h-4 w-4 text-[#fffbeb] drop-shadow-[0_0_6px_rgba(255,230,150,0.9)]" />
        </span>
      </button>

      {/* Interactive Tutorial & Hall Map Demo Modal */}
      {tutorialOpen && (
        <div
          data-spatial-hud="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/40 px-4 backdrop-blur-sm"
          onClick={() => setTutorialOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#c59b48]/50 bg-[#fffcf9] p-6 sm:p-7 shadow-2xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#d6336c] to-[#f5d07a] text-white shadow">
                  <HelpCircle className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
                    {t('nav.tutorialTitle')}
                  </h2>
                  <p className="text-xs text-[#7d5a68]">
                    {isEn
                      ? 'Try WASD / Arrow keys & Spacebar Jump right inside this interactive preview.'
                      : '可直接在此彈窗內按 WASD／方向鍵走動與空白鍵跳躍試玩。'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTutorialOpen(false)}
                className="rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Interactive Controls & Mini Floorplan Demo */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              {/* Left: Mini Interactive Library Map */}
              <div className="md:col-span-7 rounded-2xl border border-[#c59b48]/35 bg-gradient-to-b from-[#fff8fa] to-[#fceef3] p-4 space-y-3">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#5b1831]">
                  <span>{isEn ? 'Interactive Hall Floorplan' : '大廳互動平面示意圖'}</span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 border border-[#c59b48]/35 text-[#9d174d]">
                    {demoMode === 'look'
                      ? isEn
                        ? 'Mode: View Look (Crosshair Aim & Click)'
                        : '狀態：視角控制（準星對準可點擊）'
                      : isEn
                      ? 'Mode: Cursor Click (Exit View Look)'
                      : '狀態：退出視角控制（自由游標）'}
                  </span>
                </div>

                <div className="relative h-60 rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] overflow-hidden select-none">
                  {/* Left Wall Bookshelf: Top = Reading/Active, Bottom = Completed */}
                  <div className="absolute left-2 top-3 bottom-3 w-12 flex flex-col gap-1.5">
                    <div className="flex-1 rounded-lg border border-rose-300 bg-rose-50/90 p-1 flex flex-col items-center justify-center text-center">
                      <span className="text-[9px] font-bold text-[#be185d] leading-tight">
                        {isEn ? 'Left Shelf\nStudying' : '藏書櫃\n待研讀'}
                      </span>
                      {demoPicked && (
                        <span className="mt-1 h-2 w-5 rounded-sm bg-[#d6336c] animate-bounce" />
                      )}
                    </div>
                    <div className="h-20 rounded-lg border border-sky-300 bg-sky-50/90 p-1 flex items-center justify-center text-center">
                      <span className="text-[9px] font-bold text-sky-800 leading-tight">
                        {isEn ? 'Left Shelf\nFinished' : '藏書櫃\n已讀完'}
                      </span>
                    </div>
                  </div>

                  {/* Right Wall Bookshelf: Shared Exploration Pool */}
                  <button
                    type="button"
                    onClick={() => setDemoPicked(true)}
                    className="absolute right-2 top-3 bottom-3 w-12 rounded-lg border border-[#c59b48]/60 bg-[#fffaf0] hover:bg-amber-100/70 p-1 flex flex-col items-center justify-center text-center transition"
                    title={isEn ? 'Click to test taking a book' : '點擊測試拿取右側書本'}
                  >
                    <span className="text-[9px] font-bold text-[#9a6b1b] leading-tight">
                      {isEn ? 'Right\nPool' : '共同\n探索池'}
                    </span>
                    <span className="mt-1 text-[8px] text-[#7d5a68]">
                      {demoPicked ? (isEn ? 'Picked!' : '已拿取') : isEn ? 'Click' : '點我拿書'}
                    </span>
                  </button>

                  {/* Hearth & Flanking Manor Landmarks (Clear Center Aisle) */}
                  <div className="absolute left-1/2 top-2 -translate-x-1/2 rounded-lg border border-amber-500/45 bg-amber-50/90 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900">
                    🔥 {isEn ? 'Hearth' : '壁爐'}
                  </div>
                  <div className="absolute left-1/2 top-11 -translate-x-1/2 rounded-full border border-[#c59b48]/50 bg-[#fffaf0] px-2.5 py-0.5 text-[10px] font-semibold text-[#9a6b1b]">
                    🗺️ {isEn ? 'Taste Map' : '品味地圖'}
                  </div>
                  <div className="absolute right-16 top-[27%] rounded-lg border border-[#c59b48]/40 bg-white px-2 py-1 text-[10px] font-medium text-[#4e2d3b]">
                    🧭 {isEn ? 'Compass' : '品味羅盤'}
                  </div>
                  <div className="absolute left-16 top-[54%] -translate-y-1/2 rounded-lg border border-[#c59b48]/45 bg-[#fceef3] px-2 py-1 text-[10px] font-semibold text-[#5b1831]">
                    🪑 {isEn ? 'Desk' : '書桌'}
                  </div>
                  <div className="absolute right-16 top-[54%] -translate-y-1/2 rounded-lg border border-[#c59b48]/55 bg-[#fbf6ec] px-2 py-1 text-[10px] font-semibold text-[#6b3f1c]">
                    🎩 {isEn ? 'Sorting Hat' : '藏書分類帽'}
                  </div>
                  <div className="absolute left-16 bottom-4 rounded-lg border border-[#c59b48]/40 bg-white px-2 py-1 text-[10px] font-medium text-[#4e2d3b]">
                    ⚙️ {isEn ? 'Workbench' : '工作臺'}
                  </div>
                  <div className="absolute right-16 bottom-4 rounded-lg border border-rose-300 bg-[#fff8fa] px-2 py-1 text-[10px] font-semibold text-[#9d174d]">
                    🪟 {isEn ? 'Organize' : '整理知識'}
                  </div>
                  <div className="absolute left-1/2 top-[62%] -translate-x-1/2 rounded-full border border-[#c59b48]/50 bg-[#fffaf0] px-2 py-0.5 text-[9px] font-medium text-[#6b3f1c]">
                    🤖 {isEn ? 'Librarian (Roaming)' : '管理員（中庭漫步）'}
                  </div>

                  {/* Walkable & Jumpable Player Dot */}
                  <div
                    style={{ left: `${demoPos.x}%`, top: `${demoPos.y}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-150 ${
                      demoJumping ? '-translate-y-4 scale-125' : ''
                    }`}
                  >
                    <div className="h-5 w-5 rounded-full bg-gradient-to-br from-[#d6336c] to-[#f5d07a] ring-4 ring-rose-300/50 shadow flex items-center justify-center">
                      <span className="h-1.5 w-1.5 rounded-full bg-white" />
                    </div>
                  </div>
                </div>

                {/* Clickable D-Pad + ESC Look Toggle Demo */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => nudge(-8, 0)}
                      className="rounded-lg border border-[#c59b48]/40 bg-white p-1.5 text-[#4e2d3b] hover:bg-rose-50"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => nudge(0, -8)}
                        className="rounded-lg border border-[#c59b48]/40 bg-white p-1.5 text-[#4e2d3b] hover:bg-rose-50"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => nudge(0, 8)}
                        className="rounded-lg border border-[#c59b48]/40 bg-white p-1.5 text-[#4e2d3b] hover:bg-rose-50"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => nudge(8, 0)}
                      className="rounded-lg border border-[#c59b48]/40 bg-white p-1.5 text-[#4e2d3b] hover:bg-rose-50"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <span className="ml-1.5 text-[11px] text-[#7d5a68]">
                      {isEn ? 'WASD / Arrows: Walk · Space: Jump' : 'WASD／方向鍵：走動 · 空白鍵：跳躍'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDemoMode((m) => (m === 'look' ? 'interact' : 'look'))}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                      demoMode === 'look'
                        ? 'border-sky-300 bg-sky-50 text-sky-800'
                        : 'border-rose-300 bg-[#fceef3] text-[#9d174d]'
                    }`}
                  >
                    {demoMode === 'look' ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <MousePointerClick className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {demoMode === 'look'
                        ? isEn
                          ? 'TAB: Toggle Look · ESC: Show Cursor'
                          : 'TAB：切換視角 ／ ESC：退出顯示鼠標'
                        : isEn
                        ? 'TAB: Enter View Look'
                        : 'TAB：進入視角控制'}
                    </span>
                  </button>
                </div>

                {/* Detailed TAB, ESC, Jump & Shift-Hold Ladder Explanation */}
                <div className="rounded-xl border border-sky-200/80 bg-white/90 p-3 text-[11px] leading-relaxed text-[#4e2d3b] space-y-1">
                  <div className="font-semibold text-sky-800">
                    {isEn
                      ? 'Controls Guide (TAB Look · ESC Show Cursor · Space Jump · Shift Climb)'
                      : '操控說明（TAB 視角控制 · ESC 顯示鼠標 · 空白鍵跳躍 · Shift 爬梯）'}
                  </div>
                  <p>
                    {isEn
                      ? '• TAB (Toggle View Look) / ESC (Exit & Show Cursor): Press TAB to toggle the fixed center crosshair for 360° camera control without accidentally clicking books; press ESC anytime to exit look mode and show the cursor.'
                      : '• TAB（切換視角控制）／ ESC（退出顯示鼠標）：按 TAB 可隨時切換固定準心 360° 轉動視角，瞄準工作臺或書本即可左鍵點擊；按 ESC 僅用於退出操作並顯示自由鼠標。'}
                  </p>
                  <p>
                    {isEn
                      ? '• Shift (Sprint / Climb) & Space (Jump / Vault): Hold Shift to sprint; hold Shift near a ladder to climb. Press Space near 2F/3F railings to jump straight over to lower floors! Approach and click the south Entrance Doors to leave or log out.'
                      : '• Shift（奔跑／爬梯）與空白鍵（跳躍翻欄）：移動時按住 Shift 可快速奔跑，近梯時切換為攀爬；在 2、3 樓欄杆旁按空白鍵可直接跳躍翻越落至下層。走近南側大門並點擊可選擇離開或登出。'}
                  </p>
                  <p>
                    {isEn
                      ? '• E / Right-Click (Pick Up & Move Books) & Q (Return): Aim at any book and press E or Right-Click to pick it up; aim at another bookcase or the Reading Desk and press E to place it (Q puts it back).'
                      : '• E／滑鼠右鍵（拿取與移動書本）與 Q（放回原位）：對準任一書櫃或展示桌上的書按 E 或右鍵即可拿起；對準其他書櫃或書桌按 E 放置（按 Q 放回原位）。'}
                  </p>
                  <p>
                    {isEn
                      ? '• Book & Scene Object Weapons + Destruction: Aim at ANY furniture, lamp, scroll, globe, desk, or book and press E / Right-Click to pick it up! Left-Click / F swings it like a brick (breaking objects & library walls/glass/balustrades/bookcases!); Hold Right-Click / G throws it at full size! Press F / Right-Click on the Librarian to punch him, and press R (or click Restore All) anytime to rebuild everything!'
                      : '• 萬物皆可拿取破壞與一鍵復原：對準館內任何桌椅、檯燈、地球儀、白板、書架書本按 E／右鍵即可整個搬起來！左鍵／F 可當成武器揮砸（可破壞物件以及玻璃穹頂、月洞窗、壁爐、欄杆、書櫃等場景建築！）；按住右鍵蓄力／G 可原尺寸丟出！按 R 或點擊左下角「一鍵復原全部」可瞬間恢復原狀。'}
                  </p>
                </div>
              </div>

              {/* Right: Feature Guide */}
              <div className="md:col-span-5 space-y-2.5 text-xs">
                <div className="rounded-xl border border-[#c59b48]/30 bg-white p-3 space-y-1">
                  <div className="font-semibold text-[#3d1e2b] flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-[#d6336c]" />
                    {isEn ? 'Left Shelf (Auto-Classified)' : '左側「藏書櫃」（依分類自動擺放）'}
                  </div>
                  <p className="text-[11px] text-[#6e4556] leading-relaxed">
                    {isEn
                      ? 'Walk into the left 3-story bookstack wing (6 double-sided rows per floor, 180 sections) sorted by your rules; climb ladders with Shift.'
                      : '走入左側 3 層縱深藏書書庫（每層 6 排雙面書櫃，共 180 個書櫃區塊），藏書依分類規則自動擺放並於每格書櫃頂部標示牌匾；靠近木梯按住 Shift 可往返 1～3 樓。'}
                  </p>
                </div>

                <div className="rounded-xl border border-[#c59b48]/30 bg-white p-3 space-y-1">
                  <div className="font-semibold text-[#3d1e2b] flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-[#c59b48]" />
                    {isEn ? 'Right Shared Exploration Shelf' : '右側「共同探索池書櫃」'}
                  </div>
                  <p className="text-[11px] text-[#6e4556] leading-relaxed">
                    {isEn
                      ? 'Explore the right 3-story 6-row double-sided shared pool wing (180 bays). Click any volume to preview and add to your left wing.'
                      : '右側同樣擴建為每層 6 排雙面書櫃（共 180 個區塊），收納共同探索池文章；點擊任意書籍即可檢視摘要並放進左側藏書。'}
                  </p>
                </div>

                <div className="rounded-xl border border-[#c59b48]/30 bg-white p-3 space-y-1.5">
                  <div className="font-semibold text-[#3d1e2b]">
                    {isEn ? 'Interactive Hall Stations' : '大廳互動設施與助手'}
                  </div>
                  <ul className="space-y-1 text-[11px] text-[#5e3646]">
                    <li className="flex items-center gap-1.5">
                      <BookOpen className="h-3 w-3 text-[#be185d]" />
                      <strong>{t('nav.stationDeskTitle')}</strong>：{t('nav.stationDeskSub')}
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Sparkles className="h-3 w-3 text-[#d6336c]" />
                      <strong>{t('nav.stationOrganizeTitle')}</strong>：{t('nav.stationOrganizeSub')}
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Wrench className="h-3 w-3 text-[#c59b48]" />
                      <strong>{t('nav.stationWorkbenchTitle')}</strong>：{t('nav.stationWorkbenchSub')}
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Compass className="h-3 w-3 text-sky-600" />
                      <strong>{t('nav.stationCompassTitle')}</strong>：{t('nav.stationCompassSub')}
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Map className="h-3 w-3 text-[#c59b48]" />
                      <strong>{t('nav.stationMapTitle')}</strong>：{t('nav.stationMapSub')}
                    </li>
                    <li className="flex items-center gap-1.5">
                      <FolderKanban className="h-3 w-3 text-[#8c5628]" />
                      <strong>{t('nav.stationTaxonomyTitle')}</strong>：{t('nav.stationTaxonomySub')}
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Sparkles className="h-3 w-3 text-[#6b252b]" />
                      <strong>{t('nav.stationLibrarianTitle')}</strong>：{t('nav.stationLibrarianSub')}
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#c59b48]/25">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleQualityMode}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                    qualityMode === 'high'
                      ? 'border-[#c59b48]/50 bg-[#fffaf0] text-[#7c5318] hover:bg-amber-50'
                      : 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100'
                  }`}
                  title={
                    isEn
                      ? 'Switch between Cinematic SSAO+Bloom and Integrated-GPU Performance mode'
                      : '在「電影光影（SSAO+Bloom）」與「流暢省電模式（低畫質）」間一鍵切換'
                  }
                >
                  <Gauge className="h-3.5 w-3.5" />
                  <span>
                    {qualityMode === 'high'
                      ? isEn
                        ? 'Graphics: Cinematic (SSAO + Bloom)'
                        : '畫質：電影光影（SSAO＋Bloom）'
                      : isEn
                      ? 'Graphics: Performance (Low)'
                      : '畫質：流暢省電（低配內顯）'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTutorialOpen(false)
                    setExploreMode(false)
                    navigate('/settings/general')
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/40 bg-white px-3 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 transition"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#d6336c]" />
                  <span>{isEn ? 'Display & Font Settings' : '字體與 Gamma 設定'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTutorialOpen(false)}
                  className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
                >
                  {t('nav.tutorialClose')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTutorialOpen(false)
                    setExploreMode(true)
                    setMouseMode('look')
                    window.dispatchEvent(new Event('spatial:request-look-lock'))
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {t('nav.tutorialEnterRoam')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
