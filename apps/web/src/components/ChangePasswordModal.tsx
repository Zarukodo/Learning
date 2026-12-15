import { FormEvent, useEffect, useState } from 'react'
import { Check, KeyRound, ShieldCheck, X } from 'lucide-react'
import { apiFetch } from '../api/client'
import { useAuthStore } from '../stores/authStore'
import { useI18nStore } from '../stores/i18nStore'

interface ChangePasswordModalProps {
  open: boolean
  onClose: () => void
}

export function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const { user, fetchMe } = useAuthStore()
  const { t } = useI18nStore()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')

  const hasPassword = user?.has_password !== false

  useEffect(() => {
    if (!open) return
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setError('')
    setSuccessMsg('')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccessMsg('')

    if (newPassword.length < 6) {
      setError(t('auth.passwordTooShort'))
      return
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.passwordMismatch'))
      return
    }

    setSubmitting(true)
    try {
      const res = await apiFetch<{ updated: boolean; message: string }>('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: hasPassword ? currentPassword : '',
          new_password: newPassword,
        }),
      })
      await fetchMe()
      setSuccessMsg(res.message || t('auth.changePasswordSuccess'))
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.actionFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      data-spatial-hud="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/40 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl border border-[#c59b48]/55 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#d6336c] to-[#ec4899] text-white shadow-sm">
              <KeyRound className="h-4 w-4" />
            </span>
            <div>
              <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                {hasPassword ? t('auth.changePasswordTitle') : t('auth.setPasswordTitle')}
              </h3>
              <p className="text-[11px] text-[#7d5a68]">{user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-lg p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[10px]">
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-[#fceef3] px-2.5 py-0.5 font-medium text-[#9d174d]">
            <ShieldCheck className="h-3 w-3" />
            {hasPassword ? t('auth.badgeHasPassword') : t('auth.badgeNoPassword')}
          </span>
          {user?.google_linked && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 font-medium text-sky-800">
              Google OAuth Linked
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {hasPassword && (
            <div>
              <label className="block text-xs font-medium text-[#5e3646] mb-1">
                {t('auth.currentPasswordLabel')}
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-sm text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#5e3646] mb-1">
              {t('auth.newPasswordLabel')}
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t('auth.passwordMinHint')}
              className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-sm text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5e3646] mb-1">
              {t('auth.confirmPasswordLabel')}
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={t('auth.confirmPasswordPlaceholder')}
              className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3.5 py-2 text-sm text-[#3d1e2b] focus:border-[#d6336c] focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-900 flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-sky-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
            >
              {t('common.close')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:opacity-50"
            >
              {submitting ? t('common.saving') : t('auth.savePasswordBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
