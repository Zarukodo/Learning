import { Globe } from 'lucide-react'
import { useI18nStore } from '../stores/i18nStore'

interface LocaleSwitcherProps {
  compact?: boolean
}

export function LocaleSwitcher({ compact = false }: LocaleSwitcherProps) {
  const { locale, availableLocales, setLocale, t } = useI18nStore()

  return (
    <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-xs text-slate-200">
      <Globe className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
      <select
        aria-label={t('nav.languageLabel')}
        value={locale}
        onChange={(e) => setLocale(e.target.value, true)}
        className="bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer pr-1"
      >
        {availableLocales.map((item) => (
          <option key={item.code} value={item.code} className="bg-slate-900 text-slate-100">
            {compact ? item.nativeName : item.label}
          </option>
        ))}
      </select>
    </div>
  )
}
