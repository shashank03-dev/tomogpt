// Dev-only lab for the 3D pet: open /pet-lab.html with the web dev server running.
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CATEGORIES, SLOT_FOR } from '@shared/types'
import type { Category, Emote, Expression, Part, PetView, Stage } from '@shared/types'
import PetStage from './PetStage'

const STAGES: Stage[] = ['egg', 'bitling', 'bot', 'mech']
const EXPRS: Expression[] = ['happy', 'neutral', 'sad', 'hungry', 'tired']
const EMOTES: Emote[] = ['eat', 'yuck', 'dance', 'spin', 'jump', 'charge', 'play', 'hatch']
const PALETTE = ['#c0c0c0', '#d23b2f', '#2f7bd2', '#f2c230', '#3fae5a', '#7a3fd2', '#111111', '#f4f1ea', '#ff7a1a', '#7a4a2a']

const randColor = () => PALETTE[Math.floor(Math.random() * PALETTE.length)]

function basePet(): PetView {
  return {
    id: 1, name: 'Bolt', owner: 'lab', species: 'sprocket', about: null, stage: 'bot', expression: 'neutral',
    stats: { belly: 70, battery: 70, mood: 70 },
    parts: [], personality: { archetype: 'Tinkerer', line: 'Lab pet.' },
    meals: { total: 0, recent: [] }, hatchedAt: null, ageHours: 1,
  }
}

const btn: React.CSSProperties = {
  background: '#1d1b18', color: '#eee', border: '1px solid #3a3530', borderRadius: 6, padding: '5px 9px', font: '12px ui-monospace, monospace', cursor: 'pointer',
}
const on: React.CSSProperties = { ...btn, background: '#ff7a1a', color: '#120d08', border: '1px solid #ff7a1a' }

function Lab() {
  const [pet, setPet] = useState<PetView | null>(basePet())
  const [emote, setEmote] = useState<{ kind: Emote; at: number; color?: string } | null>(null)
  const [listening, setListening] = useState(false)
  const [talking, setTalking] = useState(false)
  const [pokes, setPokes] = useState(0)
  const [dusk, setDusk] = useState(false)
  const [jump, setJump] = useState<number | undefined>(undefined)
  const [speed, setSpeed] = useState(0)
  const [yaw, setYaw] = useState(0)
  const levelRef = useRef(0)

  useEffect(() => {
    if (!talking) {
      levelRef.current = 0
      return
    }
    let raf = 0
    const tick = () => {
      const t = performance.now() / 1000
      levelRef.current = Math.max(0, Math.sin(t * 11) * 0.5 + Math.sin(t * 4.3) * 0.4 + 0.2)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [talking])

  const upd = (f: (p: PetView) => PetView) => setPet((p) => f(p ?? basePet()))
  const feed = (cat: Category, color = randColor()) =>
    upd((p) => {
      const slot = SLOT_FOR[cat]
      const ex = p.parts.find((x) => x.slot === slot)
      const parts: Part[] = ex
        ? p.parts.map((x) => (x.slot === slot ? { ...x, color, count: x.count + 1 } : x))
        : [...p.parts, { slot, category: cat, color, count: 1, lastItem: 'thing' }]
      return { ...p, parts }
    })

  // allow scripted control from Playwright
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).lab = {
      setPet: (p: PetView | null) => setPet(p),
      patch: (o: Partial<PetView>) => upd((p) => ({ ...p, ...o })),
      feed,
      emote: (kind: Emote, color?: string) => setEmote({ kind, at: Date.now(), color }),
      all: () => upd((p) => ({ ...p, parts: CATEGORIES.map((c, i) => ({ slot: SLOT_FOR[c], category: c, color: PALETTE[(i + 1) % PALETTE.length], count: 3, lastItem: 'x' })) })),
      listen: setListening,
      talk: setTalking,
      dusk: setDusk,
      jump: () => setJump(performance.now() / 1000),
      walk: setSpeed,
      yaw: setYaw,
    }
  })

  const p = pet
  return (
    <div style={{ color: '#2b1d14', font: '13px ui-sans-serif, system-ui', padding: 12, display: 'flex', flexWrap: 'wrap', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 420 }}>
        <Row label="stage">
          {STAGES.map((s) => <button key={s} style={p?.stage === s ? on : btn} onClick={() => upd((x) => ({ ...x, stage: s }))}>{s}</button>)}
          <button style={p === null ? on : btn} onClick={() => setPet(null)}>null</button>
        </Row>
        <Row label="expr">
          {EXPRS.map((s) => <button key={s} style={p?.expression === s ? on : btn} onClick={() => upd((x) => ({ ...x, expression: s }))}>{s}</button>)}
        </Row>
        <Row label="stats">
          {(['belly', 'battery', 'mood'] as const).map((k) => (
            <label key={k} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {k}
              <input type="range" min={0} max={100} value={p?.stats[k] ?? 0} onChange={(e) => upd((x) => ({ ...x, stats: { ...x.stats, [k]: +e.target.value } }))} style={{ width: 80 }} />
            </label>
          ))}
        </Row>
        <Row label="feed">
          {CATEGORIES.map((c) => <button key={c} style={btn} onClick={() => feed(c)}>{c}→{SLOT_FOR[c]} {p?.parts.find((x) => x.category === c)?.count ?? ''}</button>)}
          <button style={btn} onClick={() => upd((x) => ({ ...x, parts: [] }))}>clear</button>
        </Row>
        <Row label="emote">
          {EMOTES.map((e) => <button key={e} style={btn} onClick={() => setEmote({ kind: e, at: Date.now(), color: randColor() })}>{e}</button>)}
        </Row>
        <Row label="voice">
          <button style={listening ? on : btn} onClick={() => setListening((v) => !v)}>listening</button>
          <button style={talking ? on : btn} onClick={() => setTalking((v) => !v)}>talking</button>
          <span>pokes: {pokes}</span>
        </Row>
        <Row label="world">
          <button style={btn} onClick={() => setJump(performance.now() / 1000)}>jump (space)</button>
          <button style={dusk ? on : btn} onClick={() => setDusk((v) => !v)}>dusk light</button>
        </Row>
        <Row label="move">
          {[0, 1.2, 3].map((v) => <button key={v} style={speed === v ? on : btn} onClick={() => setSpeed(v)}>{v === 0 ? 'stand' : v < 2 ? 'walk' : 'run'}</button>)}
          {[['front', 0], ['3/4', 0.7], ['side', 1.57], ['back', 3.14]].map(([n, v]) => <button key={n} style={yaw === v ? on : btn} onClick={() => setYaw(v as number)}>{n}</button>)}
        </Row>
      </div>
      <div id="stages" style={{ flex: '1 1 600px', minWidth: 300, display: 'flex', gap: 8 }}>
        <div data-species="r4x" style={{ flex: 1, minWidth: 0, height: 'min(80vh, 640px)', border: '1px solid #2a2622', borderRadius: 12, position: 'relative', background: dusk ? 'linear-gradient(#3b2a5c, #c9776a)' : undefined }}>
          <span style={{ position: 'absolute', top: 8, left: 10, font: '11px ui-monospace, monospace', textTransform: 'uppercase', letterSpacing: '0.06em', zIndex: 1 }}>R4X</span>
          <PetStage pet={pet} emote={emote} levelRef={levelRef} listening={listening} speed={speed} yaw={yaw} jump={jump} dusk={dusk} onPoke={() => setPokes((n) => n + 1)} />
        </div>
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
      <b style={{ width: 48, color: '#ff7a1a', font: '11px ui-monospace, monospace', textTransform: 'uppercase' }}>{label}</b>
      {children}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Lab />
  </StrictMode>,
)
