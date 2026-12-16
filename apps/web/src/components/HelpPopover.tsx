import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HelpCircle } from 'lucide-react'

interface HelpPopoverProps {
  title?: string
  description?: string
  bullets?: string[]
  content?: ReactNode
  panelWidth?: number
  children?: ReactNode
  className?: string
}

interface PopoverCoords {
  top: number
  left: number
  width: number
  placement: 'bottom' | 'top'
}

export function HelpPopover({
  title = '',
  description = '',
  bullets,
  content,
  panelWidth: preferredWidth = 320,
  children,
  className = '',
}: HelpPopoverProps) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<PopoverCoords | null>(null)
  const triggerRef = useRef<HTMLSpanElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const scheduleClose = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false)
    }, 130)
  }, [clearCloseTimer])

  const openNow = useCallback(() => {
    clearCloseTimer()
    setOpen(true)
  }, [clearCloseTimer])

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return
    const rect = triggerRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const panelWidth = Math.min(preferredWidth, vw - 24)
    const measuredHeight = panelRef.current?.offsetHeight || 150

    const spaceBelow = vh - rect.bottom - 12
    const spaceAbove = rect.top - 12
    const placement: 'bottom' | 'top' =
      spaceBelow >= measuredHeight || spaceBelow >= spaceAbove ? 'bottom' : 'top'

    const rawTop =
      placement === 'bottom'
        ? rect.bottom + 8
        : Math.max(12, rect.top - measuredHeight - 8)
    const maxTop = Math.max(12, vh - measuredHeight - 12)
    const top = Math.min(maxTop, Math.max(12, rawTop))

    const rawLeft = rect.left + rect.width / 2 - panelWidth / 2
    const left = Math.min(vw - panelWidth - 12, Math.max(12, rawLeft))

    setCoords({ top, left, width: panelWidth, placement })
  }, [preferredWidth])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
    const raf = window.requestAnimationFrame(updatePosition)
    return () => window.cancelAnimationFrame(raf)
  }, [open, updatePosition, title, description, bullets, content])

  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return
      }
      setOpen(false)
    }
    const handleReposition = () => updatePosition()

    window.addEventListener('keydown', handleKey)
    window.addEventListener('mousedown', handleOutside)
    window.addEventListener('scroll', handleReposition, true)
    window.addEventListener('resize', handleReposition)
    return () => {
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('scroll', handleReposition, true)
      window.removeEventListener('resize', handleReposition)
    }
  }, [open, updatePosition])

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer])

  return (
    <span
      ref={triggerRef}
      onMouseEnter={openNow}
      onMouseLeave={scheduleClose}
      onFocus={openNow}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null
        if (next && (triggerRef.current?.contains(next) || panelRef.current?.contains(next))) return
        scheduleClose()
      }}
      className={`inline-flex items-center align-middle ${className}`}
    >
      {children ? (
        children
      ) : (
        <button
          type="button"
          aria-label={title}
          aria-expanded={open}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            clearCloseTimer()
            setOpen((prev) => !prev)
          }}
          onFocus={openNow}
          onBlur={scheduleClose}
          className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[#9e7c89] hover:bg-rose-100/70 hover:text-[#be185d] focus:outline-none focus:ring-2 focus:ring-[#d6336c]/40 transition"
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      )}

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="tooltip"
            onMouseEnter={openNow}
            onMouseLeave={scheduleClose}
            style={
              coords
                ? {
                    position: 'fixed',
                    top: `${coords.top}px`,
                    left: `${coords.left}px`,
                    width: `${coords.width}px`,
                    zIndex: 95,
                  }
                : {
                    position: 'fixed',
                    top: '-9999px',
                    left: '-9999px',
                    width: `${preferredWidth}px`,
                    zIndex: 95,
                  }
            }
            className="rounded-2xl border border-[#c59b48]/55 bg-[#fffcf9] p-3.5 shadow-2xl text-left pointer-events-auto"
          >
            {content ? (
              content
            ) : (
              <>
                <div className="text-xs font-bold text-[#3d1e2b] leading-snug">{title}</div>
                {description && (
                  <p className="mt-1 text-[11px] text-[#5e3646] leading-relaxed">{description}</p>
                )}
                {bullets && bullets.length > 0 && (
                  <ul className="mt-2 space-y-1 border-t border-[#c59b48]/20 pt-1.5 text-[10.5px] text-[#6e4556] list-disc pl-4">
                    {bullets.map((b, i) => (
                      <li key={i} className="leading-snug">
                        {b}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>,
          document.body,
        )}
    </span>
  )
}
