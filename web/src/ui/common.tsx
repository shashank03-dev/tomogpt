import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Category, Slot, Stage } from '@shared/types'
import { BRAND } from '../brand'

export function Logo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg
        width={size === 'lg' ? 30 : 24}
        height={size === 'lg' ? 30 : 24}
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="3" y="6" width="18" height="14" rx="4" fill="#ff7a1a" />
        <rect x="11" y="1.5" width="2" height="5" rx="1" fill="#ff7a1a" />
        <circle cx="12" cy="2" r="1.6" fill="#3be2ff" />
        <circle cx="8.5" cy="12.5" r="2" fill="#0f0e0c" />
        <circle cx="15.5" cy="12.5" r="2" fill="#0f0e0c" />
        <rect x="8" y="16.2" width="8" height="1.6" rx="0.8" fill="#0f0e0c" />
      </svg>
      <span
        className={`font-display leading-none whitespace-nowrap ${size === 'lg' ? 'text-[32px]' : 'text-[26px]'}`}
      >
        {BRAND}
      </span>
    </span>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5 text-muted" role="status">
      <span className="spinner" aria-hidden="true" />
      {label && <span className="text-[13px]">{label}</span>}
    </span>
  )
}

export function ErrorBox({
  title,
  message,
  onRetry,
}: {
  title: string
  message: string
  onRetry?: () => void
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <div>
        <p className="font-display flex items-center gap-2 text-[30px] leading-none">
          <span className="size-2 shrink-0 rounded-full bg-danger" aria-hidden="true" />
          {title}
        </p>
        <p className="mt-1.5 text-[14px] text-muted">{message}</p>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-ghost" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

export function SectionHead({ id, label, right }: { id?: string; label: string; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id={id} className="eyebrow">
        {label}
      </h2>
      {right}
    </div>
  )
}

/** Tween a number toward its target (for stat readouts). Skips the tween under reduced motion. */
export function useAnimatedNumber(target: number, ms = 700) {
  const [value, setValue] = useState(target)
  const fromRef = useRef(target)
  const valueRef = useRef(target)
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      valueRef.current = target
      setValue(target)
      return
    }
    fromRef.current = valueRef.current
    const start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms)
      const eased = 1 - Math.pow(1 - t, 3)
      const v = fromRef.current + (target - fromRef.current) * eased
      valueRef.current = v
      setValue(v)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return value
}

export const STAGE_LABEL: Record<Stage, string> = {
  egg: 'Scrap egg',
  bitling: 'Bitling',
  bot: 'Bot',
  mech: 'Mech',
}

export const SLOT_LABEL: Record<Slot, string> = {
  belly: 'Belly',
  antenna: 'Antenna',
  wings: 'Wings',
  eyes: 'Eyes',
  scarf: 'Scarf',
  shield: 'Shield',
  visor: 'Visor',
  badge: 'Badge',
}

const CATEGORY_NOUN: Record<Category, [string, string]> = {
  food: ['snack', 'snacks'],
  metal: ['metal thing', 'metal things'],
  paper: ['paper scrap', 'paper scraps'],
  electronics: ['gadget', 'gadgets'],
  cloth: ['bit of cloth', 'bits of cloth'],
  plastic: ['plastic thing', 'plastic things'],
  glass: ['glass thing', 'glass things'],
  other: ['odd thing', 'odd things'],
}

export function categoryCount(category: Category, count: number) {
  const [one, many] = CATEGORY_NOUN[category] ?? ['thing', 'things']
  return `${count} ${count === 1 ? one : many}`
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' })
export function relTime(iso: string, now = Date.now()) {
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const s = Math.round((t - now) / 1000)
  const abs = Math.abs(s)
  if (abs < 45) return 'just now'
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour')
  return rtf.format(Math.round(s / 86400), 'day')
}

export function Swatch({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-[4px] ring-1 ring-white/20 ring-inset"
      style={{ width: size, height: size, background: color }}
    />
  )
}

/** True at 768px and wider. The HUD is laid out for desktop first. */
export function useIsDesktop() {
  const query = '(min-width: 768px)'
  const [desktop, setDesktop] = useState(() => window.matchMedia?.(query).matches ?? true)
  useEffect(() => {
    const mq = window.matchMedia?.(query)
    if (!mq) return
    const on = () => setDesktop(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return desktop
}
