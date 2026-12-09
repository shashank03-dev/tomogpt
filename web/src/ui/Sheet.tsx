import { useEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useIsDesktop } from './common'

const EASE = [0.32, 0.72, 0, 1] as const

/**
 * Floating panel over the world. Desktop: a card docked to the right edge. Phone: a bottom sheet.
 * Not modal: the world stays visible and usable around it. Escape closes it.
 */
export default function Sheet({
  open,
  onClose,
  title,
  children,
  width = 420,
  side = 'left',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  width?: number
  /** Desktop only. Left in play (below the stats cluster; the talk dock sits bottom-right). Right is free for other uses. */
  side?: 'left' | 'right'
}) {
  const desktop = useIsDesktop()
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    returnTo.current = document.activeElement as HTMLElement | null
    const t = window.setTimeout(() => {
      const el = ref.current
      if (el && !el.contains(document.activeElement)) el.focus()
    }, 0)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('keydown', onKey)
      returnTo.current?.focus?.()
    }
  }, [open, onClose])

  const hidden = reduce ? { opacity: 0 } : desktop ? { opacity: 0, x: side === 'left' ? -24 : 24 } : { y: '100%' }
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          role="dialog"
          aria-label={title}
          tabIndex={-1}
          initial={hidden}
          animate={{ opacity: 1, x: 0, y: 0 }}
          exit={hidden}
          transition={{ duration: desktop ? 0.28 : 0.4, ease: EASE }}
          className={`hud-panel pointer-events-auto fixed z-30 flex flex-col outline-none ${
            desktop
              ? side === 'left'
                ? 'top-[140px] bottom-[96px] left-6 max-h-[760px]'
                : 'top-6 right-6 bottom-6'
              : 'inset-x-0 bottom-0 max-h-[82dvh] rounded-b-none'
          }`}
          style={desktop ? { width } : { paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <div className="flex items-center justify-between gap-3 border-b border-line py-2 pr-2 pl-5">
            <h2 className="font-display truncate text-[30px] leading-none text-white">{title}</h2>
            <button type="button" className="btn btn-quiet !min-h-11 !w-11 !px-0" onClick={onClose} aria-label={`Close ${title}`}>
              <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
