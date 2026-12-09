import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

export interface ToastInput {
  title: string
  detail?: string
  color?: string
  tone?: 'meal' | 'yuck' | 'error' | 'info'
}
interface Toast extends ToastInput {
  id: number
}

const ToastCtx = createContext<(t: ToastInput) => void>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const idRef = useRef(0)
  const reduce = useReducedMotion()

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), [])
  const push = useCallback(
    (t: ToastInput) => {
      const id = ++idRef.current
      setToasts((ts) => [...ts.slice(-2), { ...t, id }])
      window.setTimeout(() => dismiss(id), t.tone === 'error' ? 6000 : 4500)
    },
    [dismiss],
  )
  const value = useMemo(() => push, [push])

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-50 flex flex-col items-center gap-2 px-4 md:top-[100px] md:right-6 md:left-auto md:w-[380px] md:items-end md:px-0"
        style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}
        aria-live="polite"
        role="status"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout={!reduce}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
              className="panel pointer-events-auto flex w-full max-w-[380px] items-center gap-3 !rounded-[20px] px-3.5 py-3"
            >
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-full ring-2 ring-black/15 ring-inset"
                style={{
                  background:
                    t.tone === 'error' ? 'var(--color-warn)' : (t.color ?? 'var(--color-amber)'),
                }}
              >
                <span className="text-[14px] font-extrabold text-on-accent">
                  {t.tone === 'yuck' ? 'X' : t.tone === 'error' ? '!' : t.tone === 'meal' ? '+' : 'i'}
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-extrabold">{t.title}</p>
                {t.detail && <p className="truncate text-[13px] text-muted">{t.detail}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="grid size-9 shrink-0 place-items-center rounded-lg text-muted"
                aria-label="Dismiss"
              >
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  )
}
