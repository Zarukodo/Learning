import {
  Eye,
  Gauge,
  Monitor,
  Moon,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  DISPLAY_PRESETS,
  DisplayPresetId,
  LineHeightMode,
  useDisplaySettingsStore,
} from '../../stores/displaySettingsStore'
import { useI18nStore } from '../../stores/i18nStore'
import { useSpatialStore } from '../../stores/spatialStore'

const FONT_QUICK_STEPS = [0.9, 1.0, 1.1, 1.25] as const
const GAMMA_CAL_SHADES = Array.from({ length: 10 }, (_, i) => {
  const v = Math.round((i / 9) * 255)
  return `rgb(${v}, ${v}, ${v})`
})

export function GeneralSettingsPanel() {
  const { t } = useI18nStore()
  const {
    fontScale,
    lineHeightMode,
    gamma,
    brightness,
    contrast,
    warmth,
    saturation,
    fov,
    reduceMotion,
    soundEffectsEnabled,
    updateSettings,
    applyPreset,
    resetDefaults,
  } = useDisplaySettingsStore()
  const { qualityMode, setQualityMode } = useSpatialStore()

  const isPresetActive = (id: DisplayPresetId) => {
    const p = DISPLAY_PRESETS[id]
    return (
      Math.abs((p.fontScale ?? 1) - fontScale) < 0.01 &&
      (p.lineHeightMode ?? 'normal') === lineHeightMode &&
      Math.abs((p.gamma ?? 1) - gamma) < 0.01 &&
      Math.abs((p.brightness ?? 1) - brightness) < 0.01 &&
      Math.abs((p.contrast ?? 1) - contrast) < 0.01 &&
      Math.abs((p.warmth ?? 0) - warmth) < 0.01 &&
      Math.abs((p.saturation ?? 1) - saturation) < 0.01
    )
  }

  const presetItems: Array<{ id: DisplayPresetId; icon: typeof Sparkles }> = [
    { id: 'default', icon: Monitor },
    { id: 'eyecare', icon: Eye },
    { id: 'night', icon: Moon },
    { id: 'clarity', icon: Sun },
  ]

  const lineHeightModes: LineHeightMode[] = ['normal', 'relaxed', 'spacious']

  return (
    <div className="space-y-6">
      {/* 1. One-Click Comfort Presets */}
      <section className="salon-surface rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
              <Sparkles className="h-4 w-4 text-[#c59b48]" />
              <span>{t('settings.general.presetsTitle')}</span>
            </h2>
            <p className="text-xs text-[#7d5a68]">{t('settings.general.presetsDesc')}</p>
          </div>
          <button
            type="button"
            onClick={resetDefaults}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/45 bg-white px-3.5 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50 transition"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#c59b48]" />
            <span>{t('settings.general.resetBtn')}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {presetItems.map(({ id, icon: Icon }) => {
            const active = isPresetActive(id)
            return (
              <button
                key={id}
                type="button"
                onClick={() => applyPreset(id)}
                className={`rounded-2xl border p-3.5 text-left transition ${
                  active
                    ? 'border-[#d6336c] bg-[#fceef3]/75 ring-1 ring-[#d6336c]/35 shadow-sm'
                    : 'border-[#c59b48]/30 bg-white/90 hover:border-[#c59b48]/65 hover:bg-[#fffaf0]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#3d1e2b]">
                    <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#d6336c]' : 'text-[#c59b48]'}`} />
                    {t(`settings.general.preset_${id}_title`)}
                  </span>
                  {active && (
                    <span className="rounded-full bg-[#d6336c] px-2 py-0.5 text-[10px] font-semibold text-white">
                      {t('settings.general.activeBadge')}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#7d5a68]">
                  {t(`settings.general.preset_${id}_desc`)}
                </p>
              </button>
            )
          })}
        </div>
      </section>

      {/* 2. Typography & Reading Comfort */}
      <section className="salon-surface rounded-3xl p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
            <Type className="h-4 w-4 text-[#d6336c]" />
            <span>{t('settings.general.typographyTitle')}</span>
          </h2>
          <p className="text-xs text-[#7d5a68]">{t('settings.general.typographyDesc')}</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 space-y-5">
            {/* Font Size Scale */}
            <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="general-font-scale" className="text-xs font-semibold text-[#3d1e2b]">
                  {t('settings.general.fontSizeLabel')}
                </label>
                <span className="rounded-lg bg-[#fceef3] px-2.5 py-0.5 text-xs font-mono font-bold text-[#9d174d] tabular-nums">
                  {Math.round(fontScale * 100)}% ({(fontScale * 16).toFixed(1)}px)
                </span>
              </div>
              <input
                id="general-font-scale"
                type="range"
                min={0.85}
                max={1.35}
                step={0.05}
                value={fontScale}
                onChange={(e) => updateSettings({ fontScale: parseFloat(e.target.value) })}
                className="w-full accent-[#d6336c] cursor-pointer"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {FONT_QUICK_STEPS.map((step) => {
                    const active = Math.abs(fontScale - step) < 0.01
                    return (
                      <button
                        key={step}
                        type="button"
                        onClick={() => updateSettings({ fontScale: step })}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          active
                            ? 'border-[#d6336c] bg-[#d6336c] text-white'
                            : 'border-[#c59b48]/35 bg-white text-[#5e3646] hover:bg-rose-50'
                        }`}
                      >
                        {Math.round(step * 100)}%
                      </button>
                    )
                  })}
                </div>
                <span className="text-[11px] text-[#7d5a68]">{t('settings.general.fontSizeRangeHint')}</span>
              </div>
            </div>

            {/* Line Height Mode */}
            <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#3d1e2b]">
                  {t('settings.general.lineHeightLabel')}
                </span>
                <span className="text-[11px] text-[#7d5a68]">{t('settings.general.lineHeightHint')}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {lineHeightModes.map((mode) => {
                  const active = lineHeightMode === mode
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => updateSettings({ lineHeightMode: mode })}
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                        active
                          ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] font-semibold'
                          : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
                      }`}
                    >
                      {t(`settings.general.lineHeight_${mode}`)}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Live Reading Preview */}
          <div className="lg:col-span-5 rounded-2xl border border-[#c59b48]/35 bg-[#fffaf0]/90 p-5 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#9a6b1b]">
              <span>{t('settings.general.previewBadge')}</span>
              <span>{t(`settings.general.lineHeight_${lineHeightMode}`)}</span>
            </div>
            <h3 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
              {t('settings.general.previewHeading')}
            </h3>
            <p className="text-sm text-[#4e2d3b] leading-[var(--ui-reading-line-height,1.7)]">
              {t('settings.general.previewBody')}
            </p>
            <div className="rounded-xl border border-rose-200 bg-[#fceef3]/80 px-3 py-2 text-xs text-[#5b1831] leading-[var(--ui-reading-line-height,1.7)]">
              {t('settings.general.previewHighlight')}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Screen Gamma & Visual Comfort */}
      <section className="salon-surface rounded-3xl p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
            <SlidersHorizontal className="h-4 w-4 text-[#c59b48]" />
            <span>{t('settings.general.visualTitle')}</span>
          </h2>
          <p className="text-xs text-[#7d5a68]">{t('settings.general.visualDesc')}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Gamma + Grayscale Calibration Strip */}
          <div className="md:col-span-2 rounded-2xl border border-[#c59b48]/30 bg-white/90 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <label htmlFor="general-gamma" className="text-xs font-semibold text-[#3d1e2b]">
                  {t('settings.general.gammaLabel')}
                </label>
                <p className="text-[11px] text-[#7d5a68]">{t('settings.general.gammaDesc')}</p>
              </div>
              <span className="rounded-lg bg-amber-50 border border-[#c59b48]/35 px-2.5 py-0.5 text-xs font-mono font-bold text-[#8f6318] tabular-nums">
                γ {gamma.toFixed(2)}
              </span>
            </div>
            <input
              id="general-gamma"
              type="range"
              min={0.6}
              max={1.8}
              step={0.05}
              value={gamma}
              onChange={(e) => updateSettings({ gamma: parseFloat(e.target.value) })}
              className="w-full accent-[#c59b48] cursor-pointer"
            />
            <div className="space-y-1">
              <div className="grid grid-cols-10 overflow-hidden rounded-xl border border-[#c59b48]/35 h-6">
                {GAMMA_CAL_SHADES.map((bg, idx) => (
                  <div key={idx} style={{ backgroundColor: bg }} />
                ))}
              </div>
              <p className="text-[10px] text-[#7d5a68]">{t('settings.general.gammaStripHint')}</p>
            </div>
          </div>

          {/* Brightness */}
          <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <label htmlFor="general-brightness" className="text-xs font-semibold text-[#3d1e2b]">
                {t('settings.general.brightnessLabel')}
              </label>
              <span className="text-xs font-mono font-semibold text-[#5e3646] tabular-nums">
                {Math.round(brightness * 100)}%
              </span>
            </div>
            <input
              id="general-brightness"
              type="range"
              min={0.65}
              max={1.35}
              step={0.02}
              value={brightness}
              onChange={(e) => updateSettings({ brightness: parseFloat(e.target.value) })}
              className="w-full accent-[#d6336c] cursor-pointer"
            />
          </div>

          {/* Contrast */}
          <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <label htmlFor="general-contrast" className="text-xs font-semibold text-[#3d1e2b]">
                {t('settings.general.contrastLabel')}
              </label>
              <span className="text-xs font-mono font-semibold text-[#5e3646] tabular-nums">
                {Math.round(contrast * 100)}%
              </span>
            </div>
            <input
              id="general-contrast"
              type="range"
              min={0.75}
              max={1.3}
              step={0.02}
              value={contrast}
              onChange={(e) => updateSettings({ contrast: parseFloat(e.target.value) })}
              className="w-full accent-[#d6336c] cursor-pointer"
            />
          </div>

          {/* Blue-light Warmth */}
          <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <label htmlFor="general-warmth" className="text-xs font-semibold text-[#3d1e2b]">
                {t('settings.general.warmthLabel')}
              </label>
              <span className="text-xs font-mono font-semibold text-[#8f6318] tabular-nums">
                {Math.round(warmth * 100)}%
              </span>
            </div>
            <input
              id="general-warmth"
              type="range"
              min={0}
              max={0.6}
              step={0.03}
              value={warmth}
              onChange={(e) => updateSettings({ warmth: parseFloat(e.target.value) })}
              className="w-full accent-[#c59b48] cursor-pointer"
            />
          </div>

          {/* Saturation */}
          <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <label htmlFor="general-saturation" className="text-xs font-semibold text-[#3d1e2b]">
                {t('settings.general.saturationLabel')}
              </label>
              <span className="text-xs font-mono font-semibold text-[#5e3646] tabular-nums">
                {Math.round(saturation * 100)}%
              </span>
            </div>
            <input
              id="general-saturation"
              type="range"
              min={0.6}
              max={1.3}
              step={0.02}
              value={saturation}
              onChange={(e) => updateSettings({ saturation: parseFloat(e.target.value) })}
              className="w-full accent-[#d6336c] cursor-pointer"
            />
          </div>
        </div>
      </section>

      {/* 4. 3D Hall Comfort & Interactive Audio */}
      <section className="salon-surface rounded-3xl p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 font-serif-display text-base font-bold text-[#3d1e2b]">
            <Gauge className="h-4 w-4 text-sky-600" />
            <span>{t('settings.general.spatialTitle')}</span>
          </h2>
          <p className="text-xs text-[#7d5a68]">{t('settings.general.spatialDesc')}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 3D Quality Mode */}
          <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-2.5">
            <div className="text-xs font-semibold text-[#3d1e2b]">
              {t('settings.general.qualityLabel')}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setQualityMode('high')}
                className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  qualityMode === 'high'
                    ? 'border-[#c59b48] bg-[#fffaf0] text-[#7c5318] font-semibold'
                    : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
                }`}
              >
                {t('settings.general.qualityHigh')}
              </button>
              <button
                type="button"
                onClick={() => setQualityMode('low')}
                className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  qualityMode === 'low'
                    ? 'border-sky-400 bg-sky-50 text-sky-800 font-semibold'
                    : 'border-[#c59b48]/30 bg-white text-[#5e3646] hover:bg-rose-50'
                }`}
              >
                {t('settings.general.qualityLow')}
              </button>
            </div>
          </div>

          {/* 3D FOV */}
          <div className="rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <label htmlFor="general-fov" className="text-xs font-semibold text-[#3d1e2b]">
                {t('settings.general.fovLabel')}
              </label>
              <span className="text-xs font-mono font-semibold text-sky-700 tabular-nums">
                {Math.round(fov)}°
              </span>
            </div>
            <input
              id="general-fov"
              type="range"
              min={42}
              max={70}
              step={1}
              value={fov}
              onChange={(e) => updateSettings({ fov: parseFloat(e.target.value) })}
              className="w-full accent-sky-600 cursor-pointer"
            />
            <p className="text-[11px] text-[#7d5a68]">{t('settings.general.fovHint')}</p>
          </div>

          {/* Reduce Camera Motion */}
          <label className="flex items-center justify-between gap-3 rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-[#3d1e2b]">
                {t('settings.general.reduceMotionLabel')}
              </div>
              <div className="text-[11px] text-[#7d5a68]">{t('settings.general.reduceMotionDesc')}</div>
            </div>
            <input
              type="checkbox"
              checked={reduceMotion}
              onChange={(e) => updateSettings({ reduceMotion: e.target.checked })}
              className="h-4 w-4 accent-[#d6336c] rounded cursor-pointer shrink-0"
            />
          </label>

          {/* Interactive Sound Effects */}
          <label className="flex items-center justify-between gap-3 rounded-2xl border border-[#c59b48]/25 bg-white/85 p-4 cursor-pointer">
            <div className="flex items-start gap-2.5">
              {soundEffectsEnabled ? (
                <Volume2 className="h-4 w-4 text-[#d6336c] mt-0.5 shrink-0" />
              ) : (
                <VolumeX className="h-4 w-4 text-[#7d5a68] mt-0.5 shrink-0" />
              )}
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-[#3d1e2b]">
                  {t('settings.general.sfxLabel')}
                </div>
                <div className="text-[11px] text-[#7d5a68]">{t('settings.general.sfxDesc')}</div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={soundEffectsEnabled}
              onChange={(e) => updateSettings({ soundEffectsEnabled: e.target.checked })}
              className="h-4 w-4 accent-[#d6336c] rounded cursor-pointer shrink-0"
            />
          </label>
        </div>
      </section>
    </div>
  )
}
