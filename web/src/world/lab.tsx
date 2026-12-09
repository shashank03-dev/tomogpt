// Dev-only lab for the 3D world: open /world-lab.html with the web dev server running.
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Emote, LeaderboardRow, PetView } from '@shared/types'
import Intro from '../ui/Intro'
import World from './World'
import type { FeastEvent, ZoneId } from './types'

const EMOTES: Emote[] = ['eat', 'yuck', 'dance', 'spin', 'jump', 'charge', 'play', 'hatch']
const FEASTS: Omit<FeastEvent, 'at'>[] = [
  { item: 'Banana bun', category: 'food', color: '#f2c230', verdict: 'yum' },
  { item: 'Rusty bolt', category: 'metal', color: '#b8b8c8', verdict: 'yum' },
  { item: 'Old receipt', category: 'paper', color: '#f4f1ea', verdict: 'yuck' },
  { item: 'TV remote', category: 'electronics', color: '#3b3b4f', verdict: 'yum' },
  { item: 'Red sock', category: 'cloth', color: '#d23b2f', verdict: 'yuck' },
  { item: 'Soda bottle', category: 'plastic', color: '#2f9bd2', verdict: 'yum' },
  { item: 'Jam jar', category: 'glass', color: '#8fd3c8', verdict: 'yum' },
  { item: 'Shiny thing', category: 'other', color: 'not-a-color', verdict: 'yum' },
]
const ZONE_IDS: ZoneId[] = ['snack', 'charge', 'play', 'live', 'leaderboard']

function pet(stage: PetView['stage']): PetView {
  return {
    id: 1, name: 'Bolt', owner: 'lab', species: (new URLSearchParams(location.search).get('species') as PetView['species']) ?? 'sprocket', stage, expression: 'happy',
    stats: { belly: 70, battery: 70, mood: 70 },
    parts: [
      { slot: 'antenna', category: 'metal', color: '#c0c0c0', count: 2, lastItem: 'spoon' },
      { slot: 'scarf', category: 'cloth', color: '#d23b2f', count: 1, lastItem: 'sock' },
      { slot: 'eyes', category: 'electronics', color: '#3fae5a', count: 1, lastItem: 'remote' },
    ],
    personality: { archetype: 'Tinkerer', line: 'Lab pet.' }, meals: { total: 4, recent: [] }, hatchedAt: null, ageHours: 3, about: null,
  }
}

const BOARD: LeaderboardRow[] = [
  { rank: 1, name: 'Rusty', owner: 'a', species: 'sprocket', stage: 'mech', mood: 98, archetype: 'Iron Gut', parts: [{ slot: 'belly', category: 'food', color: '#d23b2f', count: 3, lastItem: 'x' }, { slot: 'antenna', category: 'metal', color: '#f2c230', count: 2, lastItem: 'x' }, { slot: 'eyes', category: 'electronics', color: '#3be2ff', count: 1, lastItem: 'x' }] },
  { rank: 2, name: 'Pixel', owner: 'b', species: 'puff', stage: 'bot', mood: 90, archetype: 'Paper Pilot', parts: [{ slot: 'wings', category: 'paper', color: '#2f7bd2', count: 2, lastItem: 'x' }, { slot: 'scarf', category: 'cloth', color: '#f4f1ea', count: 1, lastItem: 'x' }] },
  { rank: 3, name: 'Chotu', owner: 'c', species: 'pip', stage: 'bitling', mood: 80, archetype: 'Snacker', parts: [{ slot: 'belly', category: 'food', color: '#3fae5a', count: 1, lastItem: 'x' }] },
]

const btn: React.CSSProperties = { background: '#1d1b18', color: '#eee', border: '1px solid #3a3530', borderRadius: 6, padding: '4px 8px', font: '11px ui-monospace, monospace', cursor: 'pointer' }

declare global {
  interface Window { __log: string[] }
}
window.__log = []

function Lab() {
  const q = new URLSearchParams(location.search)
  const [mode, setMode] = useState<'landing' | 'play'>((q.get('mode') as 'landing' | 'play') ?? 'play')
  const [stage, setStage] = useState<PetView['stage'] | 'null'>((q.get('stage') as PetView['stage']) ?? 'bot')
  const [emote, setEmote] = useState<{ kind: Emote; at: number } | null>(null)
  const [travel, setTravel] = useState<{ zone: ZoneId; at: number } | null>(null)
  const [controls, setControls] = useState(true)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [ui, setUi] = useState(q.get('ui') !== '0')
  const [intro, setIntro] = useState<'waiting' | 'swoop' | 'done'>(q.get('intro') === '1' ? 'waiting' : 'done')
  const [assets, setAssets] = useState(false)
  const [feast, setFeast] = useState<FeastEvent | null>(null)
  const add = (s: string) => {
    window.__log.push(s)
    setLog((l) => [...l.slice(-7), s])
  }
  const vidStop = useRef<() => void>(() => {})
  const toggleVideo = () => {
    if (video) {
      vidStop.current()
      setVideo(null)
      return
    }
    // fake webcam: an animated canvas stream
    const c = document.createElement('canvas')
    c.width = 640
    c.height = 480
    const g = c.getContext('2d')!
    let raf = 0
    const draw = () => {
      const t = performance.now() / 1000
      g.fillStyle = '#334'
      g.fillRect(0, 0, 640, 480)
      g.fillStyle = '#e94'
      g.beginPath()
      g.arc(320 + Math.sin(t) * 150, 240, 80, 0, 7)
      g.fill()
      g.fillStyle = '#fff'
      g.font = 'bold 60px sans-serif'
      g.fillText('CAM L', 30, 80)
      raf = requestAnimationFrame(draw)
    }
    draw()
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.srcObject = c.captureStream(30)
    void v.play()
    vidStop.current = () => cancelAnimationFrame(raf)
    setVideo(v)
  }
  useEffect(() => () => vidStop.current(), [])
  const p = stage === 'null' ? null : pet(stage)
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <World
        mode={mode}
        pet={p}
        emote={emote}
        leaderboard={BOARD}
        travel={travel}
        videoEl={video}
        controlsEnabled={controls}
        onArrive={(z) => add(`arrive:${z}`)}
        onZoneChange={(z) => add(`zone:${z}`)}
        onInteract={(z) => add(`interact:${z}`)}
        onPoke={() => add('poke')}
        onPickup={(k) => add(`pickup:${k}`)}
        intro={intro}
        feast={feast}
        onIntroDone={() => {
          add('introDone')
          setIntro('done')
        }}
        onAssetsReady={() => {
          add('assets')
          setAssets(true)
        }}
      />
      {intro !== 'done' && <Intro ready={assets} onStart={() => setIntro('swoop')} />}
      {ui && intro === 'done' && (
        <div style={{ position: 'absolute', top: 8, left: 8, right: 8, display: 'flex', flexWrap: 'wrap', gap: 4, zIndex: 50 }}>
          <button style={btn} onClick={() => setMode(mode === 'play' ? 'landing' : 'play')}>mode:{mode}</button>
          {(['null', 'egg', 'bitling', 'bot', 'mech'] as const).map((s) => (
            <button key={s} style={{ ...btn, borderColor: stage === s ? '#ff7a1a' : '#3a3530' }} onClick={() => setStage(s)}>{s}</button>
          ))}
          {ZONE_IDS.map((z) => (
            <button key={z} data-travel={z} style={btn} onClick={() => setTravel({ zone: z, at: Date.now() })}>go:{z}</button>
          ))}
          {EMOTES.map((k) => (
            <button key={k} data-emote={k} style={btn} onClick={() => setEmote({ kind: k, at: Date.now() })}>{k}</button>
          ))}
          {FEASTS.map((f) => (
            <button key={f.category} data-feast={f.category} style={btn} onClick={() => setFeast({ ...f, at: Date.now() })}>feed:{f.category}</button>
          ))}
          <button style={btn} onClick={() => setControls(!controls)}>controls:{String(controls)}</button>
          <button style={btn} onClick={toggleVideo}>video:{video ? 'on' : 'off'}</button>
          <button style={btn} onClick={() => setUi(false)}>hide ui</button>
          <div style={{ width: '100%', font: '11px ui-monospace, monospace', color: '#9f9' }}>{log.join('  ')}</div>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Lab />
  </StrictMode>,
)
