import { useEffect, useState } from 'react'
import {
  Check,
  Copy,
  DatabaseBackup,
  FolderArchive,
  HardDriveDownload,
  Laptop,
  RefreshCw,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react'
import { useI18nStore } from '../stores/i18nStore'

interface DataBackupGuideModalProps {
  open: boolean
  onClose: () => void
}

const MIGRATE_CMD =
  '.\\scripts\\migrate_dev_data.ps1 --target "D:\\Apps\\LearningLibrary-win64"'

export function DataBackupGuideModal({ open, onClose }: DataBackupGuideModalProps) {
  const { t } = useI18nStore()
  const [copiedCmd, setCopiedCmd] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(MIGRATE_CMD)
      setCopiedCmd(true)
      window.setTimeout(() => setCopiedCmd(false), 1800)
    } catch {
      // Ignore clipboard failure in non-HTTPS contexts
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/40 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-3xl border border-[#c59b48]/45 bg-[#fffcf9] p-6 sm:p-7 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#d6336c] to-[#f5d07a] text-white shadow-md shrink-0">
              <DatabaseBackup className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#3d1e2b]">
                {t('backup.modalTitle')}
              </h2>
              <p className="text-xs text-[#6e4556] mt-0.5">
                {t('backup.modalSubtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-xl p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b] transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Reassurance Banner */}
        <div className="rounded-2xl border border-emerald-300/70 bg-emerald-50/75 p-4 flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs leading-relaxed text-emerald-950">
            <p className="font-semibold">{t('backup.reassureTitle')}</p>
            <p className="text-emerald-900/90">{t('backup.reassureDesc')}</p>
          </div>
        </div>

        {/* Step-by-Step User Migration / Recovery Guide */}
        <div className="rounded-2xl border border-[#c59b48]/35 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 font-serif-display text-sm font-bold text-[#3d1e2b]">
            <FolderArchive className="h-4 w-4 text-[#c59b48]" />
            <span>{t('backup.portableTitle')}</span>
          </div>

          <ol className="space-y-3 text-xs text-[#4e2d3b] leading-relaxed">
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#fceef3] text-[11px] font-bold text-[#be185d] border border-rose-200">
                1
              </span>
              <div>
                <span className="font-semibold text-[#3d1e2b]">{t('backup.step1Title')}：</span>
                <span>{t('backup.step1Desc')}</span>
              </div>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#fceef3] text-[11px] font-bold text-[#be185d] border border-rose-200">
                2
              </span>
              <div className="space-y-1.5">
                <div>
                  <span className="font-semibold text-[#3d1e2b]">{t('backup.step2Title')}：</span>
                  <span>{t('backup.step2Desc')}</span>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <span className="rounded-lg border border-[#c59b48]/40 bg-[#fffaf0] px-2.5 py-1 font-mono text-[#754f11]">
                    data/
                  </span>
                  <span className="text-[#7d5a68] self-center">{t('backup.dataFolderNote')}</span>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <span className="rounded-lg border border-[#c59b48]/40 bg-[#fffaf0] px-2.5 py-1 font-mono text-[#754f11]">
                    .env
                  </span>
                  <span className="text-[#7d5a68] self-center">{t('backup.envFileNote')}</span>
                </div>
              </div>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#fceef3] text-[11px] font-bold text-[#be185d] border border-rose-200">
                3
              </span>
              <div>
                <span className="font-semibold text-[#3d1e2b]">{t('backup.step3Title')}：</span>
                <span>{t('backup.step3Desc')}</span>
              </div>
            </li>
          </ol>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-[11px]">
            <div className="rounded-xl border border-[#c59b48]/25 bg-[#fffcf9] p-3 flex items-start gap-2">
              <Laptop className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
              <div className="text-[#5e3646] leading-relaxed">
                <span className="font-semibold text-[#3d1e2b] block">{t('backup.sceneDeviceTitle')}</span>
                {t('backup.sceneDeviceDesc')}
              </div>
            </div>
            <div className="rounded-xl border border-[#c59b48]/25 bg-[#fffcf9] p-3 flex items-start gap-2">
              <RefreshCw className="h-4 w-4 text-[#d6336c] shrink-0 mt-0.5" />
              <div className="text-[#5e3646] leading-relaxed">
                <span className="font-semibold text-[#3d1e2b] block">{t('backup.sceneRepairTitle')}</span>
                {t('backup.sceneRepairDesc')}
              </div>
            </div>
          </div>
        </div>

        {/* Advanced Dev-to-Portable Migration Script */}
        <div className="rounded-2xl border border-[#c59b48]/30 bg-[#fffaf0]/80 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#754f11]">
              <Terminal className="h-4 w-4 text-[#c59b48]" />
              <span>{t('backup.scriptTitle')}</span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg border border-[#c59b48]/45 bg-white px-2.5 py-1 text-[11px] font-medium text-[#754f11] hover:bg-amber-50 transition"
            >
              {copiedCmd ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600" />
                  <span>{t('mcp.copiedBtn')}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>{t('mcp.copyBtn')}</span>
                </>
              )}
            </button>
          </div>
          <p className="text-[11px] leading-relaxed text-[#5e3646]">
            {t('backup.scriptDesc')}
          </p>
          <pre className="rounded-xl border border-[#c59b48]/30 bg-white px-3 py-2 text-[11px] font-mono text-[#3d1e2b] overflow-x-auto">
            {MIGRATE_CMD}
          </pre>
        </div>

        {/* Difference vs Markdown Export */}
        <div className="flex items-start gap-2 text-[11px] text-[#7d5a68] px-1">
          <HardDriveDownload className="h-4 w-4 text-[#9e7c89] shrink-0 mt-0.5" />
          <p className="leading-relaxed">{t('backup.diffExportNote')}</p>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 transition"
          >
            {t('backup.gotItBtn')}
          </button>
        </div>
      </div>
    </div>
  )
}
