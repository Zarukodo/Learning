import { create } from 'zustand'

export type LineHeightMode = 'normal' | 'relaxed' | 'spacious'
export type DisplayPresetId = 'default' | 'eyecare' | 'night' | 'clarity'

export interface DisplaySettings {
  fontScale: number
  lineHeightMode: LineHeightMode
  gamma: number
  brightness: number
  contrast: number
  warmth: number
  saturation: number
  fov: number
  reduceMotion: boolean
  soundEffectsEnabled: boolean
}

export const DISPLAY_SETTINGS_STORAGE_KEY = 'learning_library_display_settings'

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  fontScale: 1.0,
  lineHeightMode: 'normal',
  gamma: 1.0,
  brightness: 1.0,
  contrast: 1.0,
  warmth: 0,
  saturation: 1.0,
  fov: 48,
  reduceMotion: false,
  soundEffectsEnabled: true,
}

export const DISPLAY_PRESETS: Record<DisplayPresetId, Partial<DisplaySettings>> = {
  default: { ...DEFAULT_DISPLAY_SETTINGS },
  eyecare: {
    fontScale: 1.05,
    lineHeightMode: 'relaxed',
    gamma: 1.0,
    brightness: 0.94,
    contrast: 0.96,
    warmth: 0.3,
    saturation: 0.92,
  },
  night: {
    fontScale: 1.05,
    lineHeightMode: 'relaxed',
    gamma: 0.85,
    brightness: 0.82,
    contrast: 0.95,
    warmth: 0.38,
    saturation: 0.88,
  },
  clarity: {
    fontScale: 1.15,
    lineHeightMode: 'relaxed',
    gamma: 1.1,
    brightness: 1.04,
    contrast: 1.12,
    warmth: 0,
    saturation: 1.05,
  },
}

const LINE_HEIGHT_MAP: Record<LineHeightMode, number> = {
  normal: 1.7,
  relaxed: 1.92,
  spacious: 2.15,
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function sanitizeSettings(raw: Partial<DisplaySettings> | null | undefined): DisplaySettings {
  const src = raw ?? {}
  const lh: LineHeightMode =
    src.lineHeightMode === 'relaxed' || src.lineHeightMode === 'spacious'
      ? src.lineHeightMode
      : 'normal'
  return {
    fontScale: clamp(src.fontScale ?? DEFAULT_DISPLAY_SETTINGS.fontScale, 0.85, 1.35, 1.0),
    lineHeightMode: lh,
    gamma: clamp(src.gamma ?? DEFAULT_DISPLAY_SETTINGS.gamma, 0.6, 1.8, 1.0),
    brightness: clamp(src.brightness ?? DEFAULT_DISPLAY_SETTINGS.brightness, 0.65, 1.35, 1.0),
    contrast: clamp(src.contrast ?? DEFAULT_DISPLAY_SETTINGS.contrast, 0.75, 1.3, 1.0),
    warmth: clamp(src.warmth ?? DEFAULT_DISPLAY_SETTINGS.warmth, 0, 0.6, 0),
    saturation: clamp(src.saturation ?? DEFAULT_DISPLAY_SETTINGS.saturation, 0.6, 1.3, 1.0),
    fov: clamp(src.fov ?? DEFAULT_DISPLAY_SETTINGS.fov, 42, 70, 48),
    reduceMotion:
      typeof src.reduceMotion === 'boolean'
        ? src.reduceMotion
        : DEFAULT_DISPLAY_SETTINGS.reduceMotion,
    soundEffectsEnabled:
      typeof src.soundEffectsEnabled === 'boolean'
        ? src.soundEffectsEnabled
        : DEFAULT_DISPLAY_SETTINGS.soundEffectsEnabled,
  }
}

function loadStoredDisplaySettings(): DisplaySettings {
  try {
    const raw = localStorage.getItem(DISPLAY_SETTINGS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_DISPLAY_SETTINGS }
    return sanitizeSettings(JSON.parse(raw) as Partial<DisplaySettings>)
  } catch {
    return { ...DEFAULT_DISPLAY_SETTINGS }
  }
}

function persistDisplaySettings(s: DisplaySettings): void {
  try {
    localStorage.setItem(DISPLAY_SETTINGS_STORAGE_KEY, JSON.stringify(s))
  } catch {
    // Ignore storage errors
  }
}

export function applyDocumentDisplaySettings(s: DisplaySettings): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.style.fontSize = `${Math.round(s.fontScale * 1600) / 100}px`
  root.style.setProperty('--ui-font-scale', String(s.fontScale))
  root.style.setProperty('--ui-reading-line-height', String(LINE_HEIGHT_MAP[s.lineHeightMode]))
}

interface DisplaySettingsState extends DisplaySettings {
  updateSettings: (patch: Partial<DisplaySettings>) => void
  applyPreset: (presetId: DisplayPresetId) => void
  resetDefaults: () => void
}

const initialSettings = loadStoredDisplaySettings()
applyDocumentDisplaySettings(initialSettings)

export const useDisplaySettingsStore = create<DisplaySettingsState>((set, get) => ({
  ...initialSettings,

  updateSettings: (patch) => {
    const current: DisplaySettings = {
      fontScale: get().fontScale,
      lineHeightMode: get().lineHeightMode,
      gamma: get().gamma,
      brightness: get().brightness,
      contrast: get().contrast,
      warmth: get().warmth,
      saturation: get().saturation,
      fov: get().fov,
      reduceMotion: get().reduceMotion,
      soundEffectsEnabled: get().soundEffectsEnabled,
    }
    const next = sanitizeSettings({ ...current, ...patch })
    persistDisplaySettings(next)
    applyDocumentDisplaySettings(next)
    set(next)
  },

  applyPreset: (presetId) => {
    const preset = DISPLAY_PRESETS[presetId]
    get().updateSettings(preset)
  },

  resetDefaults: () => {
    const next = { ...DEFAULT_DISPLAY_SETTINGS }
    persistDisplaySettings(next)
    applyDocumentDisplaySettings(next)
    set(next)
  },
}))
