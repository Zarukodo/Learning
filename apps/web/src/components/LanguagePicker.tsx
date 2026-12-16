import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Globe, Search } from 'lucide-react'
import { HelpPopover } from './HelpPopover'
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
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const updateMenuPos = useCallback(() => {
    if (!wrapRef.current) return
    const rect = wrapRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(288, vw - 24)
    const menuHeight = menuRef.current?.offsetHeight || 310
    const spaceBelow = vh - rect.bottom - 12
    const spaceAbove = rect.top - 12
    const rawTop =
      spaceBelow >= menuHeight || spaceBelow >= spaceAbove
        ? rect.bottom + 6
        : Math.max(12, rect.top - menuHeight - 6)
    const top = Math.min(Math.max(12, vh - menuHeight - 12), Math.max(12, rawTop))
    const left = Math.min(vw - width - 12, Math.max(12, rect.left))
    setMenuPos({ top, left, width })
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updateMenuPos()
    const raf = window.requestAnimationFrame(updateMenuPos)
    return () => window.cancelAnimationFrame(raf)
  }, [open, updateMenuPos])

  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return
      }
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onReposition = () => updateMenuPos()
    document.addEventListener('mousedown', onDocClick)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onReposition, true)
    window.addEventListener('resize', onReposition)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onReposition, true)
      window.removeEventListener('resize', onReposition)
    }
  }, [open, updateMenuPos])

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
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] px-2.5 py-1 text-xs text-[#3d1e2b] hover:border-sky-400 hover:bg-sky-50/40 transition shadow-sm"
          title={t('reader.langPickerTooltip')}
        >
          <Globe className="h-3.5 w-3.5 text-sky-600" />
          <span className="max-w-[120px] truncate">{selectedLabel}</span>
          <ChevronDown className="h-3 w-3 text-[#7d5a68]" />
        </button>

        {open &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={menuRef}
              style={
                menuPos
                  ? {
                      position: 'fixed',
                      top: `${menuPos.top}px`,
                      left: `${menuPos.left}px`,
                      width: `${menuPos.width}px`,
                      zIndex: 90,
                    }
                  : {
                      position: 'fixed',
                      top: '-9999px',
                      left: '-9999px',
                      width: '288px',
                      zIndex: 90,
                    }
              }
              className="rounded-xl border border-[#c59b48]/40 bg-[#fffcf9] shadow-2xl overflow-hidden"
            >
              <div className="p-2 border-b border-rose-100 flex items-center gap-2 bg-[#fff8fa]">
                <Search className="h-3.5 w-3.5 text-[#7d5a68] shrink-0" />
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
                  className="w-full bg-transparent text-xs text-[#3d1e2b] placeholder-[#9e7c89] focus:outline-none"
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
                          ? 'bg-sky-100/80 text-sky-800 font-medium'
                          : 'text-[#4e2d3b] hover:bg-rose-50 hover:text-rose-800'
                      }`}
                    >
                      <span>{lang.label}</span>
                      {active && <Check className="h-3.5 w-3.5 text-sky-600" />}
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
                    className="w-full rounded-lg border border-dashed border-sky-400/60 bg-sky-50 px-2.5 py-1.5 text-left text-xs text-sky-700 hover:bg-sky-100"
                  >
                    {t('reader.langPickerUseCustom', { lang: search.trim() })}
                  </button>
                )}
              </div>
            </div>,
            document.body,
          )}
      </div>

      {showCostHint && (
        <HelpPopover
          title={t('reader.langPickerCostTitle')}
          description={t('reader.langPickerCostDesc')}
          bullets={[t('reader.langPickerCostTip')]}
        />
      )}
    </div>
  )
}
