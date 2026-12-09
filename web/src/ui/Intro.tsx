import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useProgress } from '@react-three/drei'
import { BRAND } from '../brand'

/**
 * Opening overlay that sits over the World while it shows the island diorama (World prop intro="waiting").
 * Shows real load progress, then a hand-lettered "click to start" pointing at the island. Click, tap, Enter or
 * Space calls onStart once; the overlay then fades itself out. Unmount it when the World reports onIntroDone.
 */
export interface IntroProps {
  /** Controls shown on the island before entering (hatch, talk). They take their own clicks. */
  children?: ReactNode
  /** Everything needed to play is loaded (World onAssetsReady fired and the pet is in). */
  ready: boolean
  /** User started. Set the World's intro to 'swoop' here. */
  onStart: () => void
  /** Optional 0..1 load progress. Defaults to three's loading manager progress (models, textures). */
  progress?: number
}

const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Amatic+SC:wght@700&display=swap'
const HAND = '"Amatic SC", "Chalkboard SE", "Comic Sans MS", cursive'

/** Make sure the hand-lettered font is on the page (the app's index.html already has it; the labs may not). */
function useHandFont() {
  useEffect(() => {
    if (typeof document === 'undefined') return
    const has = [...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => (l as HTMLLinkElement).href.includes('Amatic'))
    if (!has) {
      const l = document.createElement('link')
      l.rel = 'stylesheet'
      l.href = FONT_HREF
      document.head.appendChild(l)
    }
  }, [])
}

const CSS = `
.tp-intro { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; pointer-events: auto; transition: opacity 360ms ease; font-family: ${HAND}; color: #fff; }
.tp-intro[data-gone="true"] { opacity: 0; pointer-events: none; }
.tp-intro[data-gone="true"][data-rm="true"] { background: #1a0f2b; animation: tp-veil 420ms ease forwards; }
.tp-intro-hit { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; padding: 0; margin: 0; background: transparent; cursor: pointer; }
.tp-intro-hit:disabled { cursor: progress; }
.tp-intro-hit:focus-visible { outline: none; }
.tp-intro-note { position: absolute; left: 50%; top: 50%; transform: translate(clamp(110px, 14vw, 210px), -150px); pointer-events: none; display: grid; justify-items: center; gap: 6px; text-align: center; text-shadow: 0 2px 10px rgba(26,15,43,0.65); }
.tp-intro-small { font-size: clamp(20px, 2.1vw, 26px); line-height: 1; letter-spacing: 0.04em; max-width: 15ch; opacity: 0.92; transform: rotate(-4deg); }
.tp-intro-big { font-size: clamp(46px, 5.4vw, 70px); line-height: 0.86; letter-spacing: 0.04em; transform: rotate(-4deg); white-space: nowrap; animation: tp-bob 2.6s ease-in-out infinite; }
.tp-intro-arrow { position: absolute; left: -86px; top: 58px; width: 82px; height: 60px; overflow: visible; }
.tp-intro-sound { width: 30px; height: 26px; margin-top: 8px; opacity: 0.95; }
.tp-intro-bar { width: 150px; height: 8px; margin-top: 6px; border-radius: 999px; border: 2px solid #fff; overflow: hidden; }
.tp-intro-fill { height: 100%; background: #fff; transition: width 240ms ease; }
.tp-intro-pct { font: 600 12px/1 ui-monospace, "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; letter-spacing: 0.06em; text-transform: uppercase; opacity: 0.7; margin-top: 4px; }
.tp-intro-extra { font-family: var(--font-sans); color: var(--color-ink); position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 2; pointer-events: auto; width: min(480px, calc(100vw - 32px)); display: grid; justify-items: center; gap: 10px; }
.tp-intro[data-gone="true"] .tp-intro-extra { pointer-events: none; }
.tp-intro-brand { position: absolute; left: 24px; top: 18px; font-size: 30px; letter-spacing: 0.06em; pointer-events: none; opacity: 0.9; }
@media (max-width: 640px) {
  .tp-intro-note { transform: translate(-50%, calc(-50vh + 56px)); left: 50%; top: 50%; gap: 4px; }
  .tp-intro-small { font-size: 18px; }
  .tp-intro-big { font-size: 40px; }
  .tp-intro-arrow { position: static; order: 9; transform: rotate(-70deg); margin-top: 4px; }
}
@keyframes tp-veil { from { opacity: 1; } to { opacity: 0; } }
@keyframes tp-bob { 50% { transform: rotate(-4deg) translateY(-4px); } }
@media (prefers-reduced-motion: reduce) { .tp-intro-big { animation: none; } .tp-intro { transition-duration: 200ms; } }
`

export default function Intro({ ready, onStart, progress, children }: IntroProps) {
  useHandFont()
  const loader = useProgress()
  const [gone, setGone] = useState(false)
  const started = useRef(false)
  const hit = useRef<HTMLButtonElement>(null)
  const touch = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
  // reduced motion: the World cuts straight to the follow camera, so cover the cut with a night veil that fades
  const rm = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const raw = progress ?? (loader.total ? loader.progress / 100 : 0)
  const pct = ready ? 100 : Math.round(Math.min(Math.max(raw, 0), 1) * 95)

  const start = () => {
    if (!ready || started.current) return
    started.current = true
    setGone(true)
    onStart()
  }
  const startRef = useRef(start)
  startRef.current = start

  useEffect(() => {
    if (ready) hit.current?.focus({ preventScroll: true })
  }, [ready])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ' && e.code !== 'Space') return
      const t = e.target as HTMLElement | null
      if (t && t !== hit.current && t.closest('input, textarea, select, button, a, [contenteditable="true"]')) return
      e.preventDefault()
      startRef.current()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  return (
    <div className="tp-intro" data-gone={gone} data-rm={rm}>
      <style>{CSS}</style>
      <button
        ref={hit}
        type="button"
        className="tp-intro-hit"
        disabled={!ready}
        aria-label={ready ? `Start ${BRAND}: enter an open world to explore with your bot` : `Loading ${BRAND}, ${pct} percent`}
        onClick={start}
      />
      <div className="tp-intro-note" aria-hidden="true">
        <svg className="tp-intro-arrow" viewBox="0 0 82 60" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M78 8 C 58 4, 30 12, 10 40" />
          <path d="M6 24 L 9 42 L 25 38" />
        </svg>
        <div className="tp-intro-small">Enter an open world to explore with your bot</div>
        {ready ? (
          <div className="tp-intro-big">
            {touch ? 'TAP' : 'CLICK'} TO
            <br />
            START
          </div>
        ) : (
          <>
            <div className="tp-intro-big" style={{ animation: 'none' }}>
              WAKING UP
            </div>
            <div className="tp-intro-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <div className="tp-intro-fill" style={{ width: `${pct}%` }} />
            </div>
            <div className="tp-intro-pct">{pct}%</div>
          </>
        )}
        <svg className="tp-intro-sound" viewBox="0 0 30 26" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 9 L 9 9 L 16 3 L 16 23 L 9 17 L 3 17 Z" />
          <path d="M21 10 C 23 12, 23 14, 21 16" />
          <path d="M25 7 C 28.5 10.5, 28.5 15.5, 25 19" />
        </svg>
      </div>
      <div className="tp-intro-brand" aria-hidden="true">{BRAND}</div>
      {children && !gone && <div className="tp-intro-extra">{children}</div>}
    </div>
  )
}
