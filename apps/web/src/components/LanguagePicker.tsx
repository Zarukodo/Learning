import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Coins, Globe, HelpCircle, Search } from 'lucide-react'
import { useI18nStore } from '../stores/i18nStore'

export interface LanguageOption {
  value: string
  label: string
  keywords: string
}

export const WORLD_LANGUAGES: LanguageOption[] = [
  { value: '繁體中文', label: '繁體中文', keywords: 'traditional chinese zh-tw 台灣 繁中' },
  { value: '簡體中文', label: '簡體中文', keywords: 'simplified chinese zh-cn 大陸 簡中' },
  { value: 'English', label: 'English (英文)', keywords: 'english en 英文 英語' },
  { value: '日本語', label: '日本語 (日文)', keywords: 'japanese ja jp 日文 日語' },
  { value: '한국어', label: '한국어 (韓文)', keywords: 'korean ko kr 韓文 韓語' },
  { value: 'Français', label: 'Français (法文)', keywords: 'french fr 法文 法語' },
  { value: 'Deutsch', label: 'Deutsch (德文)', keywords: 'german de 德文 德語' },
  { value: 'Español', label: 'Español (西班牙文)', keywords: 'spanish es 西班牙文 西語' },
  { value: 'Português', label: 'Português (葡萄牙文)', keywords: 'portuguese pt 葡萄牙文 葡語' },
  { value: 'Italiano', label: 'Italiano (義大利文)', keywords: 'italian it 義大利文 義語' },
  { value: 'Русский', label: 'Русский (俄文)', keywords: 'russian ru 俄文 俄語' },
  { value: 'العربية', label: 'العربية (阿拉伯文)', keywords: 'arabic ar 阿拉伯文' },
  { value: 'हिन्दी', label: 'हिन्दी (印地文)', keywords: 'hindi hi 印地文 印度' },
  { value: 'ไทย', label: 'ไทย (泰文)', keywords: 'thai th 泰文 泰語' },
  { value: 'Tiếng Việt', label: 'Tiếng Việt (越南文)', keywords: 'vietnamese vi 越南文' },
  { value: 'Bahasa Indonesia', label: 'Bahasa Indonesia (印尼文)', keywords: 'indonesian id 印尼文' },
  { value: 'Bahasa Melayu', label: 'Bahasa Melayu (馬來文)', keywords: 'malay ms 馬來文' },
  { value: 'Filipino', label: 'Filipino (菲律賓文)', keywords: 'filipino tagalog tl 菲律賓文' },
  { value: 'Nederlands', label: 'Nederlands (荷蘭文)', keywords: 'dutch nl 荷蘭文' },
  { value: 'Polski', label: 'Polski (波蘭文)', keywords: 'polish pl 波蘭文' },
  { value: 'Türkçe', label: 'Türkçe (土耳其文)', keywords: 'turkish tr 土耳其文' },
  { value: 'Українська', label: 'Українська (烏克蘭文)', keywords: 'ukrainian uk 烏克蘭文' },
  { value: 'Ελληνικά', label: 'Ελληνικά (希臘文)', keywords: 'greek el 希臘文' },
  { value: 'עברית', label: 'עברית (希伯來文)', keywords: 'hebrew he iw 希伯來文' },
  { value: 'Svenska', label: 'Svenska (瑞典文)', keywords: 'swedish sv 瑞典文' },
  { value: 'Norsk', label: 'Norsk (挪威文)', keywords: 'norwegian no 挪威文' },
  { value: 'Dansk', label: 'Dansk (丹麥文)', keywords: 'danish da 丹麥文' },
  { value: 'Suomi', label: 'Suomi (芬蘭文)', keywords: 'finnish fi 芬蘭文' },
  { value: 'Čeština', label: 'Čeština (捷克文)', keywords: 'czech cs 捷克文' },
  { value: 'Magyar', label: 'Magyar (匈牙利文)', keywords: 'hungarian hu 匈牙利文' },
  { value: 'Română', label: 'Română (羅馬尼亞文)', keywords: 'romanian ro 羅馬尼亞文' },
  { value: 'فارسی', label: 'فارسی (波斯文)', keywords: 'persian farsi fa 波斯文' },
  { value: 'বাংলা', label: 'বাংলা (孟加拉文)', keywords: 'bengali bn 孟加拉文' },
  { value: 'தமிழ்', label: 'தமிழ் (坦米爾文)', keywords: 'tamil ta 坦米爾文' },
  { value: 'తెలుగు', label: 'తెలుగు (泰盧固文)', keywords: 'telugu te 泰盧固文' },
  { value: 'मराठी', label: 'मराठी (馬拉地文)', keywords: 'marathi mr 馬拉地文' },
  { value: 'اردو', label: 'اردو (烏爾都文)', keywords: 'urdu ur 烏爾都文' },
  { value: 'Kiswahili', label: 'Kiswahili (史瓦希里文)', keywords: 'swahili sw 史瓦希里文' },
  { value: 'Català', label: 'Català (加泰隆尼亞文)', keywords: 'catalan ca 加泰隆尼亞文' },
  { value: 'Hrvatski', label: 'Hrvatski (克羅埃西亞文)', keywords: 'croatian hr 克羅埃西亞文' },
  { value: 'Српски', label: 'Српски (塞爾維亞文)', keywords: 'serbian sr 塞爾維亞文' },
  { value: 'Slovenčina', label: 'Slovenčina (斯洛伐克文)', keywords: 'slovak sk 斯洛伐克文' },
  { value: 'Български', label: 'Български (保加利亞文)', keywords: 'bulgarian bg 保加利亞文' },
  { value: 'Lietuvių', label: 'Lietuvių (立陶宛文)', keywords: 'lithuanian lt 立陶宛文' },
  { value: 'Latviešu', label: 'Latviešu (拉脫維亞文)', keywords: 'latvian lv 拉脫維亞文' },
  { value: 'Eesti', label: 'Eesti (愛沙尼亞文)', keywords: 'estonian et 愛沙尼亞文' },
  { value: 'Íslenska', label: 'Íslenska (冰島文)', keywords: 'icelandic is 冰島文' },
  { value: 'Afrikaans', label: 'Afrikaans (南非荷蘭文)', keywords: 'afrikaans af 南非荷蘭文' },
  { value: 'ខ្មែរ', label: 'ខ្មែរ (高棉文/柬埔寨)', keywords: 'khmer km 高棉文 柬埔寨' },
  { value: 'မြန်မာ', label: 'မြန်မာ (緬甸文)', keywords: 'burmese my 緬甸文' },
  { value: 'ລາວ', label: 'ລາວ (寮文)', keywords: 'lao lo 寮文' },
  { value: 'नेपाली', label: 'नेपाली (尼泊爾文)', keywords: 'nepali ne 尼泊爾文' },
  { value: 'Монгол', label: 'Монгол (蒙古文)', keywords: 'mongolian mn 蒙古文' },
  { value: 'Latina', label: 'Latina (拉丁文)', keywords: 'latin la 拉丁文' },
]

interface LanguagePickerProps {
  value: string
  onChange: (lang: string) => void
  showCostHint?: boolean
}

export function LanguagePicker({ value, onChange, showCostHint = true }: LanguagePickerProps) {
  const t = useI18nStore((s) => s.t)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const wrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return WORLD_LANGUAGES
    return WORLD_LANGUAGES.filter(
      (l) =>
        l.label.toLowerCase().includes(q) ||
        l.value.toLowerCase().includes(q) ||
        l.keywords.toLowerCase().includes(q),
    )
  }, [search])

  const selectedLabel =
    WORLD_LANGUAGES.find((l) => l.value === value)?.label || value

  return (
    <div className="inline-flex items-center gap-1.5">
      <div ref={wrapRef} className="relative inline-block">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-500/50 hover:text-white transition"
          title={t('reader.langPickerTooltip')}
        >
          <Globe className="h-3.5 w-3.5 text-cyan-400" />
          <span className="max-w-[120px] truncate">{selectedLabel}</span>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </button>

        {open && (
          <div className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-xl border border-slate-700 bg-slate-950/98 shadow-2xl backdrop-blur-xl overflow-hidden">
            <div className="p-2 border-b border-slate-800 flex items-center gap-2">
              <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && search.trim()) {
                    e.preventDefault()
                    const exact = filtered[0]
                    onChange(exact ? exact.value : search.trim())
                    setOpen(false)
                    setSearch('')
                  }
                }}
                placeholder={t('reader.langPickerSearchPlaceholder')}
                className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
              />
            </div>

            <div className="max-h-64 overflow-y-auto p-1 space-y-0.5">
              {filtered.map((lang) => {
                const active = lang.value === value
                return (
                  <button
                    key={lang.value}
                    type="button"
                    onClick={() => {
                      onChange(lang.value)
                      setOpen(false)
                      setSearch('')
                    }}
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      active
                        ? 'bg-cyan-600/25 text-cyan-200'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    }`}
                  >
                    <span>{lang.label}</span>
                    {active && <Check className="h-3.5 w-3.5 text-cyan-400" />}
                  </button>
                )
              })}

              {search.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(search.trim())
                    setOpen(false)
                    setSearch('')
                  }}
                  className="w-full rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-left text-xs text-cyan-300 hover:bg-cyan-500/20"
                >
                  {t('reader.langPickerUseCustom', { lang: search.trim() })}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {showCostHint && (
        <div className="group relative inline-flex items-center">
          <button
            type="button"
            aria-label={t('reader.langPickerCostAria')}
            className="rounded-full p-1 text-amber-300/80 hover:bg-amber-500/15 hover:text-amber-200 transition cursor-help"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>

          <div className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-all duration-200 absolute left-0 top-full mt-2 z-50 w-72 rounded-xl border border-amber-500/35 bg-slate-950/98 p-3.5 shadow-2xl backdrop-blur-xl space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <Coins className="h-3.5 w-3.5 shrink-0" />
              <span>{t('reader.langPickerCostTitle')}</span>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-300">
              {t('reader.langPickerCostDesc')}
            </p>
            <p className="text-[10px] leading-relaxed text-slate-400">
              💡 {t('reader.langPickerCostTip')}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
