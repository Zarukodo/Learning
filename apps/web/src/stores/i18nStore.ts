import { create } from 'zustand'
import { apiFetch } from '../api/client'

export interface LocaleMeta {
  code: string
  label: string
  nativeName: string
}

interface ManifestJson {
  defaultLocale: string
  locales: LocaleMeta[]
}

const STORAGE_KEY = 'ui_locale'
const FALLBACK_LOCALES: LocaleMeta[] = [
  { code: 'zh-TW', label: '繁體中文', nativeName: '繁體中文' },
  { code: 'en', label: 'English', nativeName: 'English' },
]

function resolveKey(dict: Record<string, unknown> | undefined, key: string): unknown {
  if (!dict) return undefined
  const parts = key.split('.')
  let cur: unknown = dict
  for (const part of parts) {
    if (cur && typeof cur === 'object' && !Array.isArray(cur) && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part]
    } else {
      return undefined
    }
  }
  return cur
}

function formatTemplate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`))
}

interface I18nState {
  locale: string
  availableLocales: LocaleMeta[]
  dictionaries: Record<string, Record<string, unknown>>
  initialized: boolean
  loadingLocale: string | null
  initI18n: () => Promise<void>
  setLocale: (code: string, syncBackend?: boolean) => Promise<void>
  syncWithProfile: (profileLanguage?: string) => Promise<void>
  t: (key: string, vars?: Record<string, string | number>) => string
  tArray: (key: string) => string[]
}

async function fetchLocaleJson(code: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`/locales/${encodeURIComponent(code)}.json`, { cache: 'no-cache' })
    if (!res.ok) return null
    return (await res.json()) as Record<string, unknown>
  } catch {
    return null
  }
}

export const useI18nStore = create<I18nState>((set, get) => ({
  locale: (typeof window !== 'undefined' && localStorage.getItem(STORAGE_KEY)) || 'zh-TW',
  availableLocales: FALLBACK_LOCALES,
  dictionaries: {},
  initialized: false,
  loadingLocale: null,

  initI18n: async () => {
    let locales = FALLBACK_LOCALES
    let defaultLocale = 'zh-TW'
    try {
      const mRes = await fetch('/locales/manifest.json', { cache: 'no-cache' })
      if (mRes.ok) {
        const manifest = (await mRes.json()) as ManifestJson
        if (Array.isArray(manifest.locales) && manifest.locales.length > 0) {
          locales = manifest.locales
        }
        if (manifest.defaultLocale) {
          defaultLocale = manifest.defaultLocale
        }
      }
    } catch {
      // keep fallback manifest
    }

    const stored = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    const validCodes = new Set(locales.map((l) => l.code))
    const activeCode = stored && validCodes.has(stored) ? stored : defaultLocale

    const dicts: Record<string, Record<string, unknown>> = { ...get().dictionaries }
    if (!dicts[defaultLocale]) {
      const d = await fetchLocaleJson(defaultLocale)
      if (d) dicts[defaultLocale] = d
    }
    if (activeCode !== defaultLocale && !dicts[activeCode]) {
      const d = await fetchLocaleJson(activeCode)
      if (d) dicts[activeCode] = d
    }

    if (typeof document !== 'undefined') {
      document.documentElement.lang = activeCode
    }

    set({
      availableLocales: locales,
      locale: activeCode,
      dictionaries: dicts,
      initialized: true,
    })
  },

  setLocale: async (code: string, syncBackend = true) => {
    const { availableLocales, dictionaries } = get()
    const valid = availableLocales.some((l) => l.code === code)
    if (!valid) return

    let nextDicts = dictionaries
    if (!dictionaries[code]) {
      set({ loadingLocale: code })
      const loaded = await fetchLocaleJson(code)
      if (loaded) {
        nextDicts = { ...get().dictionaries, [code]: loaded }
      }
    }

    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, code)
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = code
    }

    set({
      locale: code,
      dictionaries: nextDicts,
      loadingLocale: null,
    })

    if (syncBackend && typeof window !== 'undefined' && localStorage.getItem('token')) {
      try {
        await apiFetch('/api/v1/profile/language', {
          method: 'PUT',
          body: JSON.stringify({ language: code }),
        })
      } catch {
        // non-blocking sync
      }
    }
  },

  syncWithProfile: async (profileLanguage?: string) => {
    const { availableLocales, locale, setLocale } = get()
    const stored = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (!stored && profileLanguage && availableLocales.some((l) => l.code === profileLanguage)) {
      await setLocale(profileLanguage, false)
      return
    }
    if (stored && profileLanguage && stored !== profileLanguage && typeof window !== 'undefined' && localStorage.getItem('token')) {
      try {
        await apiFetch('/api/v1/profile/language', {
          method: 'PUT',
          body: JSON.stringify({ language: locale }),
        })
      } catch {
        // ignore
      }
    }
  },

  t: (key: string, vars?: Record<string, string | number>) => {
    const { locale, dictionaries } = get()
    const raw =
      resolveKey(dictionaries[locale], key) ??
      resolveKey(dictionaries['zh-TW'], key)
    if (typeof raw === 'string') {
      return formatTemplate(raw, vars)
    }
    return key
  },

  tArray: (key: string) => {
    const { locale, dictionaries } = get()
    const raw =
      resolveKey(dictionaries[locale], key) ??
      resolveKey(dictionaries['zh-TW'], key)
    if (Array.isArray(raw)) {
      return raw.filter((item): item is string => typeof item === 'string')
    }
    return []
  },
}))
