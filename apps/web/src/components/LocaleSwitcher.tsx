import { Globe } from 'lucide-react'
import { useI18nStore } from '../stores/i18nStore'

interface LocaleSwitcherProps {
  compact?: boolean
}

export function LocaleSwitcher({ compact = false }: LocaleSwitcherProps) {
  const { locale, availableLocales, setLocale, t } = useI18nStore()

  return (
    <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/35 bg-[#fffcf9]/90 px-2.5 py-1 text-xs text-[#3d1e2b] shadow-sm">
      <Globe className="h-3.5 w-3.5 text-sky-600 shrink-0" />
      <select
        aria-label={t('nav.languageLabel')}
        value={locale}
        onChange={(e) => setLocale(e.target.value, true)}
        className="bg-transparent text-xs text-[#3d1e2b] focus:outline-none cursor-pointer pr-1"
      >
        {availableLocales.map((item) => (
          <option key={item.code} value={item.code} className="bg-[#fffcf9] text-[#3d1e2b]">
            {compact ? item.nativeName : item.label}
          </option>
        ))}
      </select>
    </div>
  )
}
