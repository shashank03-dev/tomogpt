import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import { SPECIES } from '@shared/types'
import type { Emote, Expression, Part, PetView, Slot, Species, Stage } from '@shared/types'
import {
  ParticlePool, Spring, clamp, damp, easeInOutCubic, easeOutCubic, glowColor, makeEggProfile, makeHeartGeometry,
  makeStarGeometry, makeStripeTexture, makeWingGeometry, safeColor, smooth, wrapPi,
} from './kit'
import { GRADIENT, INK, addInk, toon } from './toon'
import './r4xChunks' // lock three's shader chunks before the lazy Spline loader can touch them
// R4X pulls in the Spline loader (~1.3 MB); load it after the first frame so the island paints first.
const R4X = lazy(() => import('./R4X'))

export type EmoteInput = { kind: Emote; at: number; color?: string } | null
type Kind = Emote | 'poke'

export interface RobotInputs {
  pet: PetView | null
  emote: EmoteInput
  levelRef?: React.MutableRefObject<number>
  listening: boolean
  reducedMotion: boolean
  hovered: boolean
  dragYaw: number // radians added by the user dragging
  pokeAt: number // bumps on each poke
  pointer: { x: number; y: number } // -1..1 relative to the canvas, page-wide
  species?: Species // body type; falls back to pet.species, then 'sprocket'
  speed?: number // ground speed in world units/s (drives the legged species' gait); 0 when standing
  homeYaw?: number // PetStage only: the angle the turn spring settles back to
  jump?: number // performance.now()/1000 when a jump started; a new value starts a new hop
}

export function speciesOf(inp: RobotInputs): Species {
  const s = inp.species ?? inp.pet?.species
  return s && (SPECIES as readonly string[]).includes(s) ? s : 'sprocket'
}

const FALLBACK_R = 0.66 // R4X body radius (R in R4X.tsx)

/** Shown while R4X and its scene file load. */
function R4XFallback() {
  return (
    <mesh position={[0, FALLBACK_R, 0]}>
      <sphereGeometry args={[FALLBACK_R, 32, 20]} />
      <meshStandardMaterial color="#f2f1ee" roughness={0.6} />
    </mesh>
  )
}

/** Every species renders as R4X for now; `species` is still accepted but no longer changes the look. */
export default function Robot({ inputs }: { inputs: React.MutableRefObject<RobotInputs> }) {
  return (
    <Suspense fallback={<R4XFallback />}>
      <R4X inputs={inputs} />
    </Suspense>
  )
}

const SLOTS: Slot[] = ['belly', 'antenna', 'wings', 'eyes', 'scarf', 'shield', 'visor', 'badge']
const CYAN = '#3be2ff'
const AMBER = '#ffb347'
const ORANGE = '#ff7a1a'
const PINK = '#ff5d8f'
const RED = '#ff3b2f'

const STAGE_SCALE: Record<Stage, number> = { egg: 0.9, bitling: 0.74, bot: 1, mech: 1.14 }
const DUR: Record<Kind, number> = {
  eat: 1.4, yuck: 1.1, dance: 1.8, spin: 1.0, jump: 0.95, charge: 1.5, play: 1.3, hatch: 1.6, poke: 0.55,
}

interface ExprParams {
  bounceAmp: number; bounceHz: number; pitch: number; tilt: number; sway: number; arm: number; armFwd: number
  slump: number; eyeOpen: number; eyeY: number; brow: number; browAngle: number; look: number; dim: number; sadTint: number
}
const EXPR: Record<Expression, ExprParams> = {
  happy: { bounceAmp: 0.05, bounceHz: 2.3, pitch: -0.06, tilt: 0.09, sway: 0.03, arm: 0.45, armFwd: 0, slump: 0, eyeOpen: 1, eyeY: 0.01, brow: 0, browAngle: 0, look: 0, dim: 1, sadTint: 0 },
  neutral: { bounceAmp: 0.012, bounceHz: 1.0, pitch: 0, tilt: 0.06, sway: 0.01, arm: 0.12, armFwd: 0, slump: 0, eyeOpen: 1, eyeY: 0, brow: 0, browAngle: 0, look: 0, dim: 1, sadTint: 0 },
  sad: { bounceAmp: 0.006, bounceHz: 0.55, pitch: 0.3, tilt: 0.03, sway: 0.01, arm: -0.06, armFwd: 0.1, slump: 0.05, eyeOpen: 0.8, eyeY: -0.07, brow: 1, browAngle: 0.45, look: 0, dim: 0.75, sadTint: 1 },
  hungry: { bounceAmp: 0.016, bounceHz: 1.4, pitch: 0.04, tilt: 0.04, sway: 0, arm: 0.05, armFwd: -0.75, slump: 0.01, eyeOpen: 1.15, eyeY: 0, brow: 1, browAngle: 0.18, look: 1, dim: 1, sadTint: 0 },
  tired: { bounceAmp: 0.008, bounceHz: 0.45, pitch: 0.2, tilt: 0.14, sway: 0.08, arm: -0.04, armFwd: 0.05, slump: 0.04, eyeOpen: 0.28, eyeY: -0.05, brow: 1, browAngle: -0.05, look: 0, dim: 0.6, sadTint: 0.3 },
}

interface Off { y: number; rotY: number; rotZ: number; rotX: number; sq: number; headX: number; headZ: number; armL: number; armR: number; mouth: number }
const zeroOff = (): Off => ({ y: 0, rotY: 0, rotZ: 0, rotX: 0, sq: 0, headX: 0, headZ: 0, armL: 0, armR: 0, mouth: 0 })
const OFF_KEYS = Object.keys(zeroOff()) as (keyof Off)[]

const backOut = (t: number) => {
  const x = clamp(t, 0, 1)
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}
const env = (te: number, d: number, a = 0.12, r = 0.22) => smooth(0, a, te) * (1 - smooth(d - r, d, te))

function partScale(p: Part | undefined) {
  if (!p) return 0
  const n = clamp(Math.floor(p.count) || 1, 1, 5)
  return 1 + 0.12 * (n - 1)
}

/** Rivet positions along a rectangle outline. */
function rectRivets(cx: number, cy: number, w: number, h: number, z: number, nx: number, ny: number): number[][] {
  const out: number[][] = []
  for (let i = 0; i <= nx; i++) {
    const x = cx - w / 2 + (w * i) / nx
    out.push([x, cy - h / 2, z], [x, cy + h / 2, z])
  }
  for (let j = 1; j < ny; j++) {
    const y = cy - h / 2 + (h * j) / ny
    out.push([cx - w / 2, y, z], [cx + w / 2, y, z])
  }
  return out
}

function Rivets({ points, material }: { points: number[][]; material: THREE.Material }) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  const geo = useMemo(() => new THREE.SphereGeometry(0.018, 6, 4), [])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    points.forEach((p, i) => ref.current.setMatrixAt(i, m.makeTranslation(p[0], p[1], p[2])))
    ref.current.instanceMatrix.needsUpdate = true
  }, [points])
  return <instancedMesh ref={ref} args={[geo, material, points.length]} />
}

function Sprocket({ inputs }: { inputs: React.MutableRefObject<RobotInputs> }) {
  const { scene } = useThree()

  // ---------- materials (created once) ----------
  const M = useMemo(() => {
    const basic = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false })
    const stripe = makeStripeTexture()
    return {
      steel: toon('#d9793a'), // torso: rust orange
      tin: toon('#e9dfc8'), // head + arms: tin cream
      steelDark: toon('#6e5a4c'),
      rust: toon('#4f9f9a'), // teal patches
      olive: toon('#e8b64c'), // mustard patch
      orange: toon('#e0604a'), // coral bolts / ears
      rubber: toon('#4a3a30'),
      brass: toon('#f0b440'),
      rivet: toon('#8c5a36'),
      hazard: toon('#ffffff', { map: stripe }),
      screen: toon('#12302f', { emissive: new THREE.Color('#0b3a42'), emissiveIntensity: 0.5 }),
      bezel: toon('#3b2f28'),
      eye: basic(CYAN),
      eyeHalo: new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      highlight: basic('#ffffff'),
      bulb: basic(AMBER),
      amber: basic(AMBER),
      orangeGlow: basic(ORANGE),
      earRing: new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
      chargeRing: new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
      bat: [0, 1, 2, 3].map(() => basic(CYAN)),
      batFrame: toon('#2b1d14'),
      inkLine: new THREE.LineBasicMaterial({ color: INK }),
      inkHull: new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, toneMapped: false }),
      eggCore: basic(AMBER),
      shell: ['#e9dfc8', '#4f9f9a', '#d9793a', '#e0604a'].map((c) => toon(c, { side: THREE.DoubleSide })),
    }
  }, [])

  // ---------- geometry ----------
  const G = useMemo(() => {
    const eggTop = new THREE.LatheGeometry(makeEggProfile(0.585, 1), 28)
    const shards = [0, 1, 2].map((i) => new THREE.LatheGeometry(makeEggProfile(0, 0.56), 10, (i * Math.PI * 2) / 3 + 0.045, (Math.PI * 2) / 3 - 0.09))
    const eggCore = new THREE.LatheGeometry(makeEggProfile(0, 1).map((v) => new THREE.Vector2(v.x * 0.93, v.y * 0.95 + 0.03)), 20)
    return {
      eggTop, shards, eggCore,
      eggFull: new THREE.LatheGeometry(makeEggProfile(0, 1), 28),
      eye: new THREE.CircleGeometry(0.082, 20),
      dot: new THREE.CircleGeometry(0.024, 10),
      halo: new THREE.CircleGeometry(0.17, 20),
      arc: new THREE.TorusGeometry(0.075, 0.021, 6, 18, Math.PI),
      mouthArc: new THREE.TorusGeometry(0.07, 0.017, 6, 18, Math.PI),
      bar: new THREE.BoxGeometry(1, 1, 0.01),
      mouthOpen: new THREE.CircleGeometry(0.075, 20),
      heart: makeHeartGeometry(),
      spark: new THREE.OctahedronGeometry(1, 0),
      star: makeStarGeometry(5, 0.055, 0.024),
      wing: makeWingGeometry(7),
      wingEdges: new THREE.EdgesGeometry(makeWingGeometry(7), 1),
      ring: new THREE.TorusGeometry(0.62, 0.025, 6, 40),
      earRing: new THREE.TorusGeometry(0.13, 0.012, 6, 24),
      screen: roundedRect(0.94, 0.62, 0.1),
      bezel: roundedRect(1.02, 0.7, 0.13),
    }
  }, [])

  const sparks = useMemo(() => new ParticlePool(G.spark, 90), [G])
  const hearts = useMemo(() => new ParticlePool(G.heart, 16), [G])
  useEffect(() => {
    scene.add(sparks.mesh, hearts.mesh)
    return () => {
      scene.remove(sparks.mesh, hearts.mesh)
    }
  }, [scene, sparks, hearts])

  const rivets = useMemo(
    () => ({
      torso: [
        ...rectRivets(0, 0.47, 0.86, 0.7, 0.365, 6, 4),
        ...rectRivets(-0.2, 0.66, 0.36, 0.3, 0.385, 3, 2),
      ],
      head: [...rectRivets(0, 0.47, 1.1, 0.78, 0.402, 8, 4)],
      egg: Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2
        return [Math.sin(a) * 0.505, 0.62, Math.cos(a) * 0.505]
      }),
    }),
    [],
  )

  // ---------- refs ----------
  const r = {
    turn: useRef<THREE.Group>(null!),
    lean: useRef<THREE.Group>(null!),
    robot: useRef<THREE.Group>(null!),
    body: useRef<THREE.Group>(null!),
    head: useRef<THREE.Group>(null!),
    armL: useRef<THREE.Group>(null!),
    armR: useRef<THREE.Group>(null!),
    eyeL: useRef<THREE.Group>(null!),
    eyeR: useRef<THREE.Group>(null!),
    mouth: useRef<THREE.Group>(null!),
    smile: useRef<THREE.Mesh>(null!),
    frown: useRef<THREE.Mesh>(null!),
    flat: useRef<THREE.Mesh>(null!),
    open: useRef<THREE.Mesh>(null!),
    battery: useRef<THREE.Group>(null!),
    hatch: useRef<THREE.Group>(null!),
    hatchLed: useRef<THREE.Mesh>(null!),
    stub: useRef<THREE.Group>(null!),
    antennaWobble: useRef<THREE.Group>(null!),
    earL: useRef<THREE.Mesh>(null!),
    earR: useRef<THREE.Mesh>(null!),
    wingL: useRef<THREE.Group>(null!),
    wingR: useRef<THREE.Group>(null!),
    tailA: useRef<THREE.Group>(null!),
    tailB: useRef<THREE.Group>(null!),
    bellyGlow: useRef<THREE.MeshBasicMaterial>(null!),
    flames: useRef<THREE.Group>(null!),
    mech: useRef<THREE.Group>(null!),
    neck: useRef<THREE.Group>(null!),
    hubs: useRef<THREE.Group>(null!),
    egg: useRef<THREE.Group>(null!),
    eggTop: useRef<THREE.Mesh>(null!),
    eggCore: useRef<THREE.Mesh>(null!),
    eggInk: useRef<THREE.Mesh>(null!),
    eggRivets: useRef<THREE.Group>(null!),
    shards: [useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!)],
    rings: [useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!)],
  }
  const slotRef = {
    belly: useRef<THREE.Group>(null!), antenna: useRef<THREE.Group>(null!), wings: useRef<THREE.Group>(null!),
    eyes: useRef<THREE.Group>(null!), scarf: useRef<THREE.Group>(null!), shield: useRef<THREE.Group>(null!),
    visor: useRef<THREE.Group>(null!), badge: useRef<THREE.Group>(null!),
  } satisfies Record<Slot, React.RefObject<THREE.Group>>

  // ink outlines on every body mesh (added once, after the rig mounts)
  useLayoutEffect(() => addInk(r.turn.current), [])

  // eye sub-meshes: [open group, happy arc, x group, brow, halo] per side
  const eyeParts = useRef<{ open: THREE.Object3D; happy: THREE.Object3D; x: THREE.Object3D; brow: THREE.Object3D; halo: THREE.Object3D }[]>([])

  // ---------- animation state ----------
  const st0 = inputs.current.pet?.stage ?? 'egg'
  const S = useRef({
    E: { ...EXPR[inputs.current.pet?.expression ?? 'neutral'] },
    stage: new Spring(STAGE_SCALE[st0], 200, 20),
    robotVis: new Spring(st0 === 'egg' ? 0 : 1, 220, 18),
    eggVis: new Spring(st0 === 'egg' ? 1 : 0, 220, 22),
    mechVis: new Spring(st0 === 'mech' ? 1 : 0, 240, 16),
    headBig: new Spring(st0 === 'bitling' ? 1.16 : 1, 200, 20),
    neck: new Spring(st0 === 'bitling' ? 0 : 1, 200, 20),
    slot: Object.fromEntries(SLOTS.map((s) => [s, new Spring(0, 260, 15)])) as Record<Slot, Spring>,
    sparkPending: new Set<Slot>(),
    prevCounts: null as Record<string, number> | null,
    antenna: new Spring(0, 90, 5),
    tail: new Spring(0, 60, 4),
    hover: 0,
    lvl: 0,
    lookX: 0,
    lookY: 0,
    blinkStart: -1,
    nextBlink: 2,
    eyeMode: 'open' as 'open' | 'happy' | 'x',
    em: null as null | { kind: Kind; start: number; color: string; fired: Set<string> },
    pendingEm: null as null | { kind: Kind; color: string },
    carry: zeroOff(),
    carryStart: -10,
    last: zeroOff(),
    lastAt: undefined as number | undefined,
    lastPoke: 0,
    prevRotZ: 0,
    prevY: 0,
    tmp: new THREE.Vector3(),
    tmp2: new THREE.Vector3(),
    eyeColor: new THREE.Color(CYAN),
  })

  const pet = inputs.current.pet
  const parts = useMemo(() => {
    const m: Partial<Record<Slot, Part>> = {}
    for (const p of pet?.parts ?? []) {
      if (!SLOTS.includes(p.slot)) continue
      const prev = m[p.slot]
      if (!prev || p.count >= prev.count) m[p.slot] = p
    }
    return m
  }, [pet?.parts])
  const col = (s: Slot, fb: string) => safeColor(parts[s]?.color, fb)

  // detect new / grown parts -> spring pop + sparks
  useEffect(() => {
    const st = S.current
    const counts: Record<string, number> = {}
    for (const s of SLOTS) counts[s] = parts[s] ? Math.max(1, parts[s]!.count) : 0
    if (!st.prevCounts) {
      if (pet) {
        for (const s of SLOTS) st.slot[s].x = partScale(parts[s])
        st.prevCounts = counts
      }
      return
    }
    for (const s of SLOTS) {
      const was = st.prevCounts[s] ?? 0
      if (counts[s] > was) {
        if (was > 0) st.slot[s].v += 5
        st.sparkPending.add(s)
      }
    }
    st.prevCounts = counts
  }, [parts, pet])

  // emote trigger
  const emote = inputs.current.emote
  useEffect(() => {
    const st = S.current
    if (!emote || emote.at === st.lastAt) return
    st.lastAt = emote.at
    st.pendingEm = { kind: emote.kind, color: safeColor(emote.color, AMBER) }
  }, [emote?.at, emote])

  useFrame((state, delta) => {
    const st = S.current
    const inp = inputs.current
    const now = state.clock.elapsedTime
    const dt = Math.min(delta, 1 / 20)
    const rm = inp.reducedMotion ? 0.35 : 1
    const p = inp.pet
    const stage: Stage = p?.stage ?? 'egg'
    const expr: Expression = p?.expression ?? 'neutral'
    const stats = p?.stats ?? { belly: 60, battery: 60, mood: 60 }

    // poke -> internal emote
    if (inp.pokeAt !== st.lastPoke) {
      st.lastPoke = inp.pokeAt
      if (!st.em || st.em.kind === 'poke' || now - st.em.start > DUR[st.em.kind] * 0.7) st.pendingEm = { kind: 'poke', color: PINK }
    }
    if (st.pendingEm) {
      // carry the current offsets and fade them out so the new emote starts without a jump
      st.carry = { ...st.last, rotY: wrapPi(st.last.rotY) }
      st.carryStart = now
      st.em = { kind: st.pendingEm.kind, start: now, color: st.pendingEm.color, fired: new Set() }
      st.pendingEm = null
    }

    // ---------- expression params ----------
    const tgt = EXPR[expr]
    for (const k of Object.keys(tgt) as (keyof ExprParams)[]) st.E[k] = damp(st.E[k], tgt[k], 4, dt)
    const E = st.E

    // talk level
    const raw = clamp(inp.levelRef?.current ?? 0, 0, 1)
    st.lvl = raw > st.lvl ? damp(st.lvl, raw, 30, dt) : damp(st.lvl, raw, 10, dt)
    const lvl = st.lvl

    // ---------- emote offsets ----------
    const O = zeroOff()
    let eyeOverride: 'happy' | 'x' | null = null
    let eyeBoost = 0
    let bellyFlash = 0
    let hatchT = -1
    let chargeT = -1
    const em = st.em
    const tScale = inp.reducedMotion ? 1.3 : 1
    if (em) {
      const d = DUR[em.kind] / tScale
      const te = (now - em.start) * tScale
      const D = DUR[em.kind]
      const once = (key: string, at: number, fn: () => void) => {
        if (te >= at && !em.fired.has(key)) {
          em.fired.add(key)
          fn()
        }
      }
      const a = inp.reducedMotion ? 0.5 : 1
      if (now - em.start > d) {
        st.em = null
      } else {
        const e = env(te, D)
        switch (em.kind) {
          case 'eat': {
            const open = te < 0.3 ? easeOutCubic(te / 0.3) : te < 0.85 ? 0.2 + 0.8 * Math.abs(Math.cos((Math.PI * (te - 0.3)) / 0.18)) : 1 - smooth(0.85, 0.95, te)
            O.mouth = open * (te < 1 ? 1 : 0)
            O.rotX = (te < 0.3 ? -0.12 * easeOutCubic(te / 0.3) : te < 0.85 ? -0.12 + 0.05 * Math.sin(te * 34) : 0) * e * a
            const g = smooth(0.85, 1.0, te) * (1 - smooth(1.0, 1.25, te))
            O.sq = (-0.09 * g + 0.05 * smooth(1.05, 1.15, te) * (1 - smooth(1.15, 1.35, te))) * a
            O.headX = 0.08 * Math.sin(te * 34) * smooth(0.3, 0.4, te) * (1 - smooth(0.8, 0.9, te)) * a
            O.armL = O.armR = 0.5 * e * a
            bellyFlash = smooth(0.9, 1.0, te) * (1 - smooth(1.0, 1.4, te))
            if (te > 0.95) eyeOverride = 'happy'
            once('in', 0, () => {
              r.mouth.current.getWorldPosition(st.tmp)
              for (let i = 0; i < 16; i++) {
                const from = st.tmp.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.6, -0.2 + Math.random() * 0.9, 1.0 + Math.random() * 0.6))
                sparks.spawn({ at: from, home: st.tmp.clone(), color: em.color, life: 0.42, size: 0.045 + Math.random() * 0.04, delay: Math.random() * 0.22 })
              }
            })
            once('gulp', 0.95, () => {
              slotRef.belly.current.getWorldPosition(st.tmp)
              for (let i = 0; i < 8; i++) {
                const ang = (i / 8) * Math.PI * 2
                sparks.spawn({ at: st.tmp.clone().add(new THREE.Vector3(0, 0, 0.1)), vel: new THREE.Vector3(Math.cos(ang) * 1.2, Math.sin(ang) * 1.2, 0.6), color: glowColor(em.color, 0.62), life: 0.45, size: 0.03 })
              }
            })
            break
          }
          case 'yuck': {
            const shake = 1 - smooth(0.2, 0.85, te)
            O.rotZ = Math.sin(te * 46) * 0.08 * shake * a
            O.headX = -0.16 * e * a
            O.rotX = -0.06 * e * a
            O.mouth = te > 0.25 && te < 0.5 ? 0.7 : 0.15 * e
            O.sq = -0.05 * e * a
            O.armL = O.armR = 0.3 * e * a
            if (te > 0.05 && te < 0.95) eyeOverride = 'x'
            once('spit', 0.3, () => {
              r.mouth.current.getWorldPosition(st.tmp)
              const c = new THREE.Color(em.color).lerp(new THREE.Color('#9bbf5a'), 0.5)
              for (let i = 0; i < 12; i++) {
                sparks.spawn({ at: st.tmp.clone().add(new THREE.Vector3(0, 0, 0.08)), spread: 0.06, vel: new THREE.Vector3((Math.random() - 0.5) * 1.8, 0.4 + Math.random() * 1.2, 1.4 + Math.random() * 1.4), gravity: -6, color: c, life: 0.65, size: 0.035 + Math.random() * 0.035 })
              }
            })
            break
          }
          case 'dance': {
            const w = 2 * Math.PI * 2.2 * te
            O.rotZ = Math.sin(w) * 0.16 * e * a
            O.y = Math.abs(Math.sin(w)) * 0.1 * e * a
            O.rotY = Math.sin(w / 2) * 0.35 * e * a
            O.armL = (1.1 + 0.7 * Math.sin(w)) * e * a
            O.armR = (1.1 - 0.7 * Math.sin(w)) * e * a
            O.headZ = -Math.sin(w) * 0.14 * e * a
            O.sq = Math.abs(Math.cos(w)) * -0.04 * e * a
            eyeOverride = 'happy'
            break
          }
          case 'spin': {
            const k = te / D
            O.rotY = inp.reducedMotion ? Math.sin(k * Math.PI * 2) * 0.4 : easeInOutCubic(k) * Math.PI * 2
            O.y = Math.sin(Math.PI * clamp(k, 0, 1)) * 0.18 * a
            O.armL = O.armR = Math.sin(Math.PI * clamp(k, 0, 1)) * 0.9 * a
            O.sq = Math.sin(Math.PI * clamp(k, 0, 1)) * 0.05 * a
            eyeOverride = 'happy'
            break
          }
          case 'jump': {
            const squat = te < 0.15 ? smooth(0, 0.15, te) : 1 - smooth(0.15, 0.22, te)
            const air = te > 0.15 && te < 0.7 ? Math.sin((Math.PI * (te - 0.15)) / 0.55) : 0
            const land = te > 0.68 ? Math.sin(Math.PI * clamp((te - 0.68) / 0.27, 0, 1)) : 0
            O.y = air * 0.75 * a
            O.sq = (-0.14 * squat + 0.12 * air * (1 - smooth(0.25, 0.45, te)) - 0.12 * land) * a
            O.armL = O.armR = (1.6 * air + 0.2 * squat) * a
            O.headX = (0.1 * squat - 0.12 * air + 0.1 * land) * a
            if (te > 0.15) eyeOverride = 'happy'
            break
          }
          case 'charge': {
            chargeT = te
            O.rotZ = Math.sin(te * 60) * 0.015 * e * a
            O.y = 0.05 * e * a
            O.armL = O.armR = 0.6 * e * a
            O.headX = -0.1 * e * a
            O.sq = 0.04 * e * a
            eyeBoost = e
            for (let i = 0; i < 9; i++) {
              once('s' + i, 0.1 + i * 0.13, () => {
                r.robot.current.getWorldPosition(st.tmp)
                const ang = Math.random() * Math.PI * 2
                sparks.spawn({ at: st.tmp.clone().add(new THREE.Vector3(Math.cos(ang) * 0.6, 0.2 + Math.random() * 1.8, Math.sin(ang) * 0.6)), vel: new THREE.Vector3(0, 1.4, 0), color: CYAN, life: 0.5, size: 0.04 })
              })
            }
            break
          }
          case 'play': {
            const h1 = Math.sin(Math.PI * clamp(te / 0.48, 0, 1))
            const h2 = Math.sin(Math.PI * clamp((te - 0.52) / 0.48, 0, 1))
            O.y = (h1 * 0.3 + h2 * 0.36) * a
            O.rotZ = (h1 * 0.12 - h2 * 0.12) * a
            O.armL = O.armR = (h1 + h2) * 1.2 * a
            O.sq = (h1 + h2) * 0.06 * a - 0.06 * Math.sin(Math.PI * clamp((te - 1.0) / 0.25, 0, 1)) * a
            eyeOverride = 'happy'
            const heartsAt = (key: string, at: number) =>
              once(key, at, () => {
                r.head.current.getWorldPosition(st.tmp)
                for (let i = 0; i < 3; i++) {
                  hearts.spawn({ at: st.tmp.clone().add(new THREE.Vector3((i - 1) * 0.45, 0.9, 0.3)), spread: 0.1, vel: new THREE.Vector3((i - 1) * 0.3, 1.3, 0.2), color: PINK, life: 1.0, size: 0.22 })
                }
                for (let i = 0; i < 6; i++) sparks.spawn({ at: st.tmp.clone().add(new THREE.Vector3(0, 0.7, 0.3)), spread: 0.5, vel: new THREE.Vector3((Math.random() - 0.5) * 2, 1 + Math.random(), 0.5), color: AMBER, life: 0.6, size: 0.03 })
              })
            heartsAt('h1', 0.12)
            heartsAt('h2', 0.64)
            break
          }
          case 'hatch': {
            hatchT = te
            O.y = Math.sin(Math.PI * clamp((te - 0.25) / 0.5, 0, 1)) * 0.35 * a
            O.armL = O.armR = Math.sin(Math.PI * clamp((te - 0.3) / 0.9, 0, 1)) * 1.4 * a
            if (te > 0.5) eyeOverride = 'happy'
            once('burst', 0.18, () => {
              r.lean.current.getWorldPosition(st.tmp)
              for (let i = 0; i < 18; i++) {
                const ang = Math.random() * Math.PI * 2
                sparks.spawn({ at: st.tmp.clone().add(new THREE.Vector3(0, 0.7, 0)), vel: new THREE.Vector3(Math.cos(ang) * 2.4, 1 + Math.random() * 2, Math.sin(ang) * 2.4), gravity: -4, color: AMBER, life: 0.7, size: 0.04 })
              }
            })
            break
          }
          case 'poke': {
            const k = 1 - clamp(te / D, 0, 1)
            O.rotZ = Math.sin(te * 24) * 0.13 * k * k * a
            O.sq = Math.sin(te * 18) * 0.05 * k * a
            O.headZ = -Math.sin(te * 24) * 0.1 * k * a
            eyeOverride = 'happy'
            break
          }
        }
      }
    }
    // fold in the fading carry from an interrupted emote
    const cw = 1 - easeOutCubic((now - st.carryStart) / 0.25)
    if (cw > 0) for (const k of OFF_KEYS) O[k] += st.carry[k] * cw
    st.last = O

    // ---------- stage springs ----------
    const isEgg = stage === 'egg'
    const stageS = st.stage.step(STAGE_SCALE[stage], dt)
    let robotVis = st.robotVis.step(isEgg ? 0 : 1, dt)
    if (hatchT >= 0 && !isEgg) robotVis = Math.max(0, backOut((hatchT - 0.22) / 0.5))
    const eggVis = hatchT >= 0 ? 1 : st.eggVis.step(isEgg ? 1 : 0, dt)
    if (hatchT >= 0) st.eggVis.x = 0
    const mechVis = st.mechVis.step(stage === 'mech' ? 1 : 0, dt)
    const headBig = st.headBig.step(stage === 'bitling' ? 1.16 : 1, dt)
    const neckS = st.neck.step(stage === 'bitling' ? 0 : 1, dt)

    // ---------- whole-rig transforms ----------
    st.hover = damp(st.hover, inp.hovered ? 1 : 0, 8, dt)
    r.turn.current.rotation.y = inp.dragYaw + O.rotY
    const t = now
    const bob = (Math.sin(t * Math.PI * 2 * E.bounceHz) * 0.5 + 0.5) * E.bounceAmp * rm
    const talkBob = lvl * 0.025 * (0.5 + 0.5 * Math.sin(t * 13))
    const lean = r.lean.current
    lean.position.y = bob + talkBob + O.y
    lean.rotation.x = st.hover * 0.07 + O.rotX
    lean.rotation.z = Math.sin(t * 0.9) * E.sway * rm + O.rotZ
    const breathe = Math.sin(t * 1.6) * 0.012 * rm
    const sq = O.sq + breathe - E.slump
    lean.scale.set(stageS * (1 - sq * 0.5 + st.hover * 0.02), stageS * (1 + sq + st.hover * 0.02), stageS * (1 - sq * 0.5 + st.hover * 0.02))

    // ---------- egg ----------
    const eggG = r.egg.current
    eggG.visible = eggVis > 0.002
    eggG.scale.setScalar(Math.max(eggVis, 0.0001))
    if (eggG.visible) {
      const burst = Math.max(0, Math.sin(((t % 4.2) / 0.9) * Math.PI * 2)) * (t % 4.2 < 0.9 ? 1 : 0)
      eggG.rotation.z = hatchT >= 0 ? Math.sin(hatchT * 50) * 0.06 * (1 - smooth(0.1, 0.2, hatchT)) : (Math.sin(t * 1.7) * 0.03 + burst * 0.09) * rm
      const glow = hatchT >= 0 ? 1.6 : 0.65 + 0.35 * Math.sin(t * 2.4) + burst * 0.5
      M.eggCore.color.set(AMBER).multiplyScalar(glow)
      const tt = hatchT >= 0 ? clamp((hatchT - 0.15) / 1.0, 0, 1) : 0
      const pe = easeOutCubic(tt)
      const fade = Math.max(0.0001, 1 - smooth(0.55, 1, tt))
      const top = r.eggTop.current
      top.position.set(0.5 * pe, 1.3 * pe - 0.9 * tt * tt, 0.15 * pe)
      top.rotation.set(0.6 * pe, 0, -1.6 * pe)
      top.scale.setScalar(fade)
      r.shards.forEach((sr, i) => {
        const ang = (i * Math.PI * 2) / 3 + Math.PI / 3
        const m = sr.current
        m.position.set(Math.sin(ang) * 0.9 * pe, 0.25 * pe - 0.5 * tt * tt, Math.cos(ang) * 0.9 * pe)
        m.rotation.set(Math.cos(ang) * 1.1 * pe, 0, -Math.sin(ang) * 1.1 * pe)
        m.scale.setScalar(fade)
      })
      const coreS = hatchT >= 0 ? Math.max(0.0001, 1 - smooth(0.12, 0.3, hatchT)) : 1
      r.eggCore.current.scale.setScalar(coreS)
      r.eggRivets.current.visible = hatchT < 0.15
      r.eggInk.current.visible = hatchT < 0.15
    }

    // ---------- robot ----------
    const robot = r.robot.current
    robot.visible = robotVis > 0.002
    robot.scale.setScalar(Math.max(robotVis, 0.0001))
    if (!robot.visible) {
      sparks.update(dt, now)
      hearts.update(dt, now)
      return
    }

    // look target: pointer, or hungry looking around
    const lookAround = Math.sin(t * 1.1) * 0.9 + Math.sin(t * 2.7) * 0.25
    const px = clamp(inp.pointer.x, -1, 1)
    const py = clamp(inp.pointer.y, -1, 1)
    const lx = THREE.MathUtils.lerp(px, lookAround, E.look)
    const ly = THREE.MathUtils.lerp(py, -0.1, E.look)
    st.lookX = damp(st.lookX, lx, 10, dt)
    st.lookY = damp(st.lookY, ly, 10, dt)

    // head
    const head = r.head.current
    const neckY = 0.92 + 0.06 * neckS
    head.position.y = neckY
    r.neck.current.scale.set(1, Math.max(neckS, 0.001), 1)
    head.scale.setScalar(headBig)
    head.rotation.x = E.pitch - st.lookY * 0.12 + O.headX + lvl * 0.06 * Math.sin(t * 9)
    head.rotation.y = st.lookX * (0.28 + 0.25 * E.look)
    head.rotation.z = Math.sin(t * 0.7) * E.tilt * rm + O.headZ

    // arms
    const swing = Math.sin(t * Math.PI * 2 * E.bounceHz) * 0.08 * rm
    r.armL.current.rotation.set(E.armFwd, 0, -0.18 - E.arm - O.armL - swing)
    r.armR.current.rotation.set(E.armFwd, 0, 0.18 + E.arm + O.armR + swing)
    r.armL.current.rotation.y = E.armFwd * 0.6
    r.armR.current.rotation.y = -E.armFwd * 0.6

    // tread hubs roll with sway
    r.hubs.current.children.forEach((h) => (h.rotation.x = lean.rotation.z * 6 + O.rotY * 2))

    // ---------- face ----------
    const blinkDur = 0.14
    const wanted: 'open' | 'happy' | 'x' = eyeOverride ?? (expr === 'happy' ? 'happy' : 'open')
    if (wanted !== st.eyeMode && st.blinkStart < 0) st.blinkStart = now
    if (st.blinkStart < 0 && now > st.nextBlink && st.eyeMode !== 'x') st.blinkStart = now
    let blink = 0
    if (st.blinkStart >= 0) {
      const k = (now - st.blinkStart) / blinkDur
      if (k >= 0.5 && wanted !== st.eyeMode) st.eyeMode = wanted
      if (k >= 1) {
        st.blinkStart = -1
        st.nextBlink = now + (expr === 'tired' ? 1.4 : 2.2) + Math.random() * 3
      } else blink = Math.sin(Math.PI * k)
    }
    const eyesPart = parts.eyes
    const base = eyesPart ? glowColor(safeColor(eyesPart.color, CYAN), 0.6) : st.eyeColor.set(CYAN)
    const eyeCol = M.eye.color.copy(base)
    if (E.sadTint > 0.01) eyeCol.lerp(new THREE.Color('#6d8dff'), 0.45 * E.sadTint)
    if (st.eyeMode === 'x') eyeCol.set('#ff6a5a')
    const bright = (E.dim + eyeBoost * 0.8 + lvl * 0.25 + (eyesPart ? 0.35 : 0)) * 1.0
    eyeCol.multiplyScalar(bright)
    M.eyeHalo.color.copy(eyeCol)
    M.eyeHalo.opacity = (eyesPart ? 0.35 : 0.12) + eyeBoost * 0.3 + lvl * 0.15
    M.screen.emissiveIntensity = 0.45 + lvl * 1.3 + eyeBoost * 0.8
    M.screen.emissive.set(eyeBoost > 0.05 ? CYAN : '#0b3a42').multiplyScalar(eyeBoost > 0.05 ? 0.25 : 1)

    const openY = E.eyeOpen * (1 - blink)
    const mode = st.eyeMode
    eyeParts.current.forEach((ep, i) => {
      const side = i === 0 ? -1 : 1
      const g = i === 0 ? r.eyeL.current : r.eyeR.current
      g.position.set(side * 0.21 + st.lookX * 0.07, 0.52 + E.eyeY + st.lookY * 0.045, 0.412)
      ep.open.visible = mode === 'open'
      ep.open.scale.set(1 + (E.eyeOpen > 1 ? 0.1 : 0), Math.max(openY, 0.06) * 1.3, 1)
      ep.happy.visible = mode === 'happy'
      ep.happy.scale.set(1, Math.max(1 - blink, 0.1), 1)
      ep.x.visible = mode === 'x'
      ep.brow.visible = mode === 'open' && E.brow > 0.05
      ep.brow.scale.set(0.15 * E.brow, 0.026, 1)
      ep.brow.position.set(0, 0.155 + E.eyeY * -0.3 - (expr === 'tired' ? 0.05 : 0), 0)
      ep.brow.rotation.z = side * -E.browAngle
      ep.halo.visible = true
    })

    // mouth
    const hungryOpen = expr === 'hungry' ? 0.45 + 0.1 * Math.sin(t * 3) : 0
    const mouthOpen = clamp(Math.max(O.mouth, lvl * 1.1, hungryOpen), 0, 1)
    const showOpen = mouthOpen > 0.08
    r.open.current.visible = showOpen
    r.open.current.scale.set(1.1 - mouthOpen * 0.2, 0.15 + mouthOpen * 0.95, 1)
    r.smile.current.visible = !showOpen && (expr === 'happy' || (expr === 'neutral' && mode === 'happy') || mode === 'happy')
    r.frown.current.visible = !showOpen && !r.smile.current.visible && expr === 'sad'
    r.flat.current.visible = !showOpen && !r.smile.current.visible && !r.frown.current.visible
    r.flat.current.scale.set(expr === 'tired' ? 0.1 : 0.13, 0.024, 1)

    // ---------- chest battery gauge ----------
    const low = stats.battery < 25 || expr === 'tired'
    const lit = clamp(Math.ceil(stats.battery / 25), 0, 4)
    const blinkOn = Math.sin(t * Math.PI * 3) > 0
    M.bat.forEach((m, i) => {
      if (chargeT >= 0) m.color.set(CYAN).multiplyScalar(i <= (chargeT / 1.2) * 4 ? 1.4 : 0.15)
      else if (low) m.color.set(RED).multiplyScalar(i === 0 && blinkOn ? 1.6 : 0.12)
      else m.color.set(i < lit ? CYAN : '#1b2a2c')
    })
    const batPulse = low ? 1.45 + 0.1 * Math.sin(t * Math.PI * 3) : 1
    r.battery.current.scale.setScalar(damp(r.battery.current.scale.x, batPulse, 8, dt))

    // ---------- belly ----------
    const hungry = expr === 'hungry' || stats.belly < 25
    const flick = hungry ? (Math.random() > 0.82 ? 0.15 : 0.5 + Math.random() * 0.35) : 0.75 + 0.25 * Math.sin(t * 5)
    const fill = 0.45 + 0.55 * clamp(stats.belly / 100, 0, 1)
    if (r.bellyGlow.current) {
      r.bellyGlow.current.color.copy(glowColor(col('belly', AMBER), 0.55)).multiplyScalar(flick * fill + bellyFlash * 1.5)
    }
    r.flames.current?.children.forEach((f, i) => f.scale.set(1, 0.6 + 0.5 * Math.abs(Math.sin(t * (7 + i * 2.3) + i)) * (hungry ? 0.5 : 1) + bellyFlash, 1))
    M.amber.color.set(hungry ? ORANGE : AMBER).multiplyScalar(hungry ? flick * 1.6 : 0.3)

    // ---------- listening ----------
    const lis = inp.listening
    const ph = (t % 1.2) / 1.2
    M.earRing.opacity = damp(M.earRing.opacity, lis ? (1 - ph) * 0.9 : 0, 12, dt)
    for (const er of [r.earL.current, r.earR.current]) er.scale.setScalar(1 + ph * 0.9)
    M.bulb.color.set(lis ? CYAN : AMBER).multiplyScalar(lis ? 0.6 + 0.9 * (0.5 + 0.5 * Math.sin(t * 8)) : 0.9)

    // ---------- antenna / tails secondary motion ----------
    const dRot = (lean.rotation.z - st.prevRotZ) / Math.max(dt, 1e-4)
    const dY = (lean.position.y - st.prevY) / Math.max(dt, 1e-4)
    st.prevRotZ = lean.rotation.z
    st.prevY = lean.position.y
    st.antenna.v += -dRot * 0.9 * dt * 8
    const ant = st.antenna.step(-head.rotation.z * 0.6, dt)
    r.antennaWobble.current.rotation.z = clamp(ant, -0.6, 0.6)
    r.antennaWobble.current.rotation.x = clamp(-dY * 0.08, -0.4, 0.4)
    st.tail.v += (-dY * 0.6 - dRot * 0.5) * dt * 6
    const tl = st.tail.step(0, dt)
    r.tailA.current.rotation.set(0.25 + clamp(tl, -0.6, 0.6), 0, 0.25 + Math.sin(t * 1.6) * 0.06 * rm)
    r.tailB.current.rotation.set(0.15 + clamp(tl * 1.3, -0.7, 0.7), 0, -0.1 + Math.sin(t * 1.9 + 1) * 0.06 * rm)

    // wings flap
    const flap = (expr === 'happy' || eyeOverride === 'happy' ? 0.35 : 0.12) * rm
    const fl = Math.sin(t * (expr === 'happy' ? 7 : 2.4)) * flap + (O.y > 0.05 ? 0.4 : 0)
    r.wingL.current.rotation.set(0, 0.55 + fl, 0.1)
    r.wingR.current.rotation.set(0, -0.55 - fl, -0.1)

    // ---------- parts springs ----------
    for (const s of SLOTS) {
      const v = st.slot[s].step(partScale(parts[s]), dt)
      const g = slotRef[s].current
      g.visible = v > 0.002
      g.scale.setScalar(Math.max(v, 0.0001))
      if (st.sparkPending.has(s) && g.visible) {
        st.sparkPending.delete(s)
        g.getWorldPosition(st.tmp)
        const c = glowColor(col(s, ORANGE), 0.6)
        for (let i = 0; i < 14; i++) {
          const ang = (i / 14) * Math.PI * 2
          sparks.spawn({ at: st.tmp.clone().add(new THREE.Vector3(0, 0, 0.2)), vel: new THREE.Vector3(Math.cos(ang) * 1.8, Math.sin(ang) * 1.8 + 0.6, 0.8), gravity: -2, color: c, life: 0.6, size: 0.04 })
        }
      }
    }
    // default stub antenna and belly hatch make way for the real parts
    const antV = st.slot.antenna.x
    r.stub.current.scale.setScalar(Math.max(0.0001, 1 - clamp(antV * 2, 0, 1)))
    r.hatch.current.scale.setScalar(Math.max(0.0001, 1 - clamp(st.slot.belly.x * 2, 0, 1)))

    // ---------- mech extras ----------
    r.mech.current.visible = mechVis > 0.002
    r.mech.current.scale.setScalar(Math.max(mechVis, 0.0001))
    M.orangeGlow.color.set(ORANGE).multiplyScalar(0.8 + 0.4 * Math.sin(t * 2.2))

    // ---------- charge rings ----------
    r.rings.forEach((rr, i) => {
      const m = rr.current
      const k = chargeT >= 0 ? (chargeT - i * 0.22) / 0.9 : -1
      m.visible = k > 0 && k < 1
      if (m.visible) {
        const e = easeOutCubic(k)
        m.position.y = 0.05 + e * 2.3
        m.scale.setScalar(1.1 - 0.5 * e)
      }
    })
    M.chargeRing.opacity = chargeT >= 0 ? 0.85 * (1 - smooth(1.0, 1.5, chargeT)) : 0

    sparks.update(dt, now)
    hearts.update(dt, now)
  })

  // ---------- JSX ----------
  const eyeRefCb = (i: number) => (g: THREE.Group | null) => {
    if (!g) return
    const by = (n: string) => g.getObjectByName(n)!
    eyeParts.current[i] = { open: by('open'), happy: by('happy'), x: by('x'), brow: by('brow'), halo: by('halo') }
  }
  const eye = (i: number) => (
    <group ref={(g) => { (i === 0 ? r.eyeL : r.eyeR).current = g!; eyeRefCb(i)(g) }} position={[i === 0 ? -0.21 : 0.21, 0.52, 0.412]}>
      <mesh name="halo" geometry={G.halo} material={M.eyeHalo} position={[0, 0, -0.003]} />
      <group name="open">
        <mesh geometry={G.eye} material={M.eye} />
        <mesh geometry={G.dot} material={M.highlight} position={[0.03, 0.035, 0.002]} />
      </group>
      <mesh name="happy" geometry={G.arc} material={M.eye} position={[0, -0.03, 0]} />
      <group name="x">
        <mesh geometry={G.bar} material={M.eye} rotation={[0, 0, Math.PI / 4]} scale={[0.17, 0.035, 1]} />
        <mesh geometry={G.bar} material={M.eye} rotation={[0, 0, -Math.PI / 4]} scale={[0.17, 0.035, 1]} />
      </group>
      <mesh name="brow" geometry={G.bar} material={M.eye} position={[0, 0.155, 0]} />
    </group>
  )

  return (
    <group ref={r.turn}>
      <group ref={r.lean}>
        {/* ---------------- EGG ---------------- */}
        <group ref={r.egg} scale={0.0001}>
          <group scale={1.28}>
            <mesh ref={r.eggCore} geometry={G.eggCore} material={M.eggCore} />
            {/* one outline for the whole egg, so the cracks stay clear and glow */}
            <mesh ref={r.eggInk} geometry={G.eggFull} material={M.inkHull} scale={[1.045, 1.03, 1.045]} position={[0, -0.02, 0]} />
            <mesh ref={r.eggTop} geometry={G.eggTop} material={M.shell[0]} userData={{ noInk: true }} />
            {G.shards.map((g, i) => (
              <mesh key={i} ref={r.shards[i]} geometry={g} material={M.shell[i + 1]} userData={{ noInk: true }} />
            ))}
            <group ref={r.eggRivets}>
              <Rivets points={rivets.egg} material={M.rivet} />
            </group>
          </group>
        </group>

        {/* ---------------- ROBOT ---------------- */}
        <group ref={r.robot}>
          {/* tread base */}
          <group position={[0, 0.17, 0]}>
            {[-0.33, 0.33].map((x) => (
              <mesh key={x} position={[x, 0, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.75, 1, 1]} material={M.rubber}>
                <capsuleGeometry args={[0.16, 0.42, 4, 12]} />
              </mesh>
            ))}
            <group ref={r.hubs}>
              {[-0.33, 0.33].flatMap((x) =>
                [-0.22, 0, 0.22].map((z) => (
                  <mesh key={`${x}${z}`} position={[x + Math.sign(x) * 0.1, 0, z]} rotation={[0, 0, Math.PI / 2]} material={z === 0 ? M.brass : M.orange}>
                    <cylinderGeometry args={[z === 0 ? 0.06 : 0.085, z === 0 ? 0.06 : 0.085, 0.04, 6]} />
                  </mesh>
                )),
              )}
            </group>
            <mesh position={[0, 0.1, 0]} material={M.steelDark}>
              <boxGeometry args={[0.5, 0.16, 0.5]} />
            </mesh>
          </group>

          {/* body */}
          <group ref={r.body} position={[0, 0.34, 0]}>
            <mesh position={[0, 0.03, 0]} material={M.steelDark}>
              <cylinderGeometry args={[0.3, 0.34, 0.08, 10]} />
            </mesh>
            <RoundedBox args={[0.98, 0.82, 0.72]} radius={0.12} smoothness={3} position={[0, 0.47, 0]} material={M.steel} />
            {/* mismatched panels */}
            <RoundedBox args={[0.42, 0.36, 0.04]} radius={0.015} smoothness={2} position={[-0.2, 0.66, 0.36]} rotation={[0, 0, 0.04]} material={M.rust} />
            <RoundedBox args={[0.3, 0.26, 0.04]} radius={0.015} smoothness={2} position={[0.26, 0.69, 0.355]} rotation={[0, 0, -0.07]} material={M.olive} />
            <RoundedBox args={[0.05, 0.52, 0.5]} radius={0.015} smoothness={2} position={[-0.49, 0.45, 0]} rotation={[0.05, 0, 0]} material={M.rust} />
            <RoundedBox args={[0.05, 0.4, 0.44]} radius={0.015} smoothness={2} position={[0.49, 0.5, 0.02]} rotation={[-0.06, 0, 0]} material={M.steelDark} />
            <Rivets points={rivets.torso} material={M.rivet} />

            {/* battery gauge */}
            <group ref={r.battery} position={[-0.2, 0.66, 0.385]}>
              <mesh material={M.batFrame}>
                <boxGeometry args={[0.25, 0.13, 0.02]} />
              </mesh>
              <mesh position={[0.135, 0, 0]} material={M.batFrame}>
                <boxGeometry args={[0.025, 0.055, 0.02]} />
              </mesh>
              {M.bat.map((m, i) => (
                <mesh key={i} position={[-0.083 + i * 0.055, 0, 0.012]} material={m}>
                  <boxGeometry args={[0.044, 0.085, 0.006]} />
                </mesh>
              ))}
            </group>

            {/* belly hatch (default) */}
            <group ref={r.hatch} position={[0, 0.3, 0.37]}>
              <mesh rotation={[Math.PI / 2, 0, 0]} material={M.steelDark}>
                <cylinderGeometry args={[0.16, 0.16, 0.035, 18]} />
              </mesh>
              <mesh position={[-0.1, 0, 0.02]} material={M.brass}>
                <boxGeometry args={[0.05, 0.09, 0.02]} />
              </mesh>
              <mesh ref={r.hatchLed} position={[0, 0, 0.012]} material={M.amber}>
                <torusGeometry args={[0.165, 0.014, 6, 28]} />
              </mesh>
            </group>

            {/* shoulders + arms */}
            {[-1, 1].map((side) => (
              <group key={side}>
                <mesh position={[side * 0.52, 0.66, 0]} rotation={[0, 0, Math.PI / 2]} material={M.orange}>
                  <cylinderGeometry args={[0.1, 0.1, 0.1, 10]} />
                </mesh>
                <group ref={side < 0 ? r.armL : r.armR} position={[side * 0.58, 0.66, 0]}>
                  <mesh position={[0, -0.17, 0]} material={M.tin}>
                    <capsuleGeometry args={[0.07, 0.2, 4, 10]} />
                  </mesh>
                  <mesh position={[0, -0.12, 0]} material={M.steelDark}>
                    <torusGeometry args={[0.075, 0.018, 6, 14]} />
                  </mesh>
                  <mesh position={[0, -0.36, 0]} scale={[1, 0.85, 1]} material={M.steelDark}>
                    <sphereGeometry args={[0.105, 14, 10]} />
                  </mesh>
                  <mesh position={[side * -0.07, -0.33, 0.07]} material={M.orange}>
                    <sphereGeometry args={[0.045, 10, 8]} />
                  </mesh>
                  {side < 0 && (
                    <group ref={slotRef.shield} position={[-0.1, -0.22, 0.06]}>
                      <group rotation={[0, -0.7, 0]}>
                        <mesh rotation={[Math.PI / 2, 0, 0]}>
                          <cylinderGeometry args={[0.19, 0.19, 0.04, 6]} />
                          <meshToonMaterial gradientMap={GRADIENT} color={col('shield', '#3aa0ff')} />
                        </mesh>
                        <mesh position={[0, 0, 0.025]} rotation={[Math.PI / 2, 0, 0]}>
                          <cylinderGeometry args={[0.15, 0.15, 0.02, 6]} />
                          <meshToonMaterial gradientMap={GRADIENT} color={'#f4efe6'} transparent opacity={0.35} />
                        </mesh>
                        <mesh position={[0, 0, 0.04]} scale={[1, 1, 0.5]}>
                          <sphereGeometry args={[0.05, 12, 8]} />
                          <meshToonMaterial gradientMap={GRADIENT} color={col('shield', '#3aa0ff')} />
                        </mesh>
                      </group>
                    </group>
                  )}
                </group>
              </group>
            ))}

            {/* back: wings */}
            <group ref={slotRef.wings} position={[0, 0.6, -0.36]}>
              <group ref={r.wingL} position={[-0.12, 0, 0]}>
                <lineSegments geometry={G.wingEdges} scale={[-1, 1, 1]} material={M.inkLine} />
                <mesh geometry={G.wing} scale={[-1, 1, 1]}>
                  <meshToonMaterial gradientMap={GRADIENT} color={col('wings', '#f2eadb')} side={THREE.DoubleSide} />
                </mesh>
              </group>
              <group ref={r.wingR} position={[0.12, 0, 0]}>
                <lineSegments geometry={G.wingEdges} material={M.inkLine} />
                <mesh geometry={G.wing}>
                  <meshToonMaterial gradientMap={GRADIENT} color={col('wings', '#f2eadb')} side={THREE.DoubleSide} />
                </mesh>
              </group>
            </group>

            {/* belly furnace window (food) */}
            <group ref={slotRef.belly} position={[0, 0.3, 0.37]}>
              <mesh material={M.brass}>
                <torusGeometry args={[0.165, 0.035, 8, 24]} />
              </mesh>
              <mesh position={[0, 0, -0.005]}>
                <circleGeometry args={[0.165, 24]} />
                <meshBasicMaterial ref={r.bellyGlow} color={AMBER} toneMapped={false} />
              </mesh>
              <group ref={r.flames} position={[0, -0.09, 0.005]}>
                {[-0.06, 0, 0.06].map((x, i) => (
                  <mesh key={x} position={[x, 0.05, 0]} scale={[1, 1, 1]}>
                    <coneGeometry args={[0.035, i === 1 ? 0.15 : 0.11, 6]} />
                    <meshBasicMaterial color={'#fff1c9'} toneMapped={false} transparent opacity={0.85} />
                  </mesh>
                ))}
              </group>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <mesh key={i} position={[Math.cos((i * Math.PI) / 3) * 0.165, Math.sin((i * Math.PI) / 3) * 0.165, 0.035]} material={M.rivet}>
                  <sphereGeometry args={[0.014, 6, 4]} />
                </mesh>
              ))}
              <mesh position={[0, 0, 0.02]}>
                <circleGeometry args={[0.15, 24]} />
                <meshToonMaterial gradientMap={GRADIENT} color="#ffffff" transparent opacity={0.12} />
              </mesh>
            </group>

            {/* badge (other) */}
            <group ref={slotRef.badge} position={[0.26, 0.69, 0.385]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.085, 0.085, 0.02, 20]} />
                <meshToonMaterial gradientMap={GRADIENT} color={col('badge', '#ffd34d')} />
              </mesh>
              <mesh position={[0, 0, 0.012]} material={M.rivet}>
                <torusGeometry args={[0.085, 0.008, 4, 24]} />
              </mesh>
              <mesh geometry={G.star} position={[0, 0, 0.012]}>
                <meshBasicMaterial color={'#fffaf0'} toneMapped={false} />
              </mesh>
            </group>

            {/* scarf (cloth) */}
            <group ref={slotRef.scarf} position={[0, 0.9, 0]}>
              <mesh rotation={[Math.PI / 2, 0, 0]} scale={[1.25, 1, 1]}>
                <torusGeometry args={[0.3, 0.085, 8, 24]} />
                <meshToonMaterial gradientMap={GRADIENT} color={col('scarf', '#e2483d')} />
              </mesh>
              <group position={[0.2, -0.03, 0.33]}>
                <mesh>
                  <sphereGeometry args={[0.07, 10, 8]} />
                  <meshToonMaterial gradientMap={GRADIENT} color={col('scarf', '#e2483d')} />
                </mesh>
                <group ref={r.tailA}>
                  <mesh position={[0, -0.15, 0]}>
                    <boxGeometry args={[0.1, 0.28, 0.03]} />
                    <meshToonMaterial gradientMap={GRADIENT} color={col('scarf', '#e2483d')} />
                  </mesh>
                </group>
                <group ref={r.tailB}>
                  <mesh position={[0.02, -0.12, -0.01]}>
                    <boxGeometry args={[0.09, 0.22, 0.03]} />
                    <meshToonMaterial gradientMap={GRADIENT} color={col('scarf', '#e2483d')} />
                  </mesh>
                </group>
              </group>
            </group>

            {/* mech extras */}
            <group ref={r.mech}>
              {[-1, 1].map((side) => (
                <group key={side} position={[side * 0.58, 0.8, 0]} rotation={[0, 0, side * -0.28]}>
                  <RoundedBox args={[0.34, 0.12, 0.46]} radius={0.04} smoothness={2} material={M.hazard} />
                  <mesh position={[0, 0.07, 0]} material={M.steelDark}>
                    <boxGeometry args={[0.3, 0.02, 0.42]} />
                  </mesh>
                </group>
              ))}
              {[-0.2, 0.2].map((x) => (
                <group key={x} position={[x, 0.95, -0.34]}>
                  <mesh material={M.steelDark}>
                    <cylinderGeometry args={[0.06, 0.07, 0.38, 10]} />
                  </mesh>
                  <mesh position={[0, 0.2, 0]} material={M.orangeGlow}>
                    <cylinderGeometry args={[0.05, 0.05, 0.03, 10]} />
                  </mesh>
                </group>
              ))}
              <mesh position={[0, 0.49, 0.366]} material={M.orangeGlow}>
                <boxGeometry args={[0.8, 0.022, 0.01]} />
              </mesh>
              <RoundedBox args={[1.06, 0.12, 0.8]} radius={0.04} smoothness={2} position={[0, 0.1, 0]} material={M.steelDark} />
            </group>

            {/* neck */}
            <group ref={r.neck} position={[0, 0.86, 0]}>
              <mesh position={[0, 0.05, 0]} material={M.steelDark}>
                <cylinderGeometry args={[0.11, 0.13, 0.12, 10]} />
              </mesh>
            </group>

            {/* head */}
            <group ref={r.head} position={[0, 0.98, 0]}>
              <RoundedBox args={[1.22, 0.86, 0.8]} radius={0.14} smoothness={3} position={[0, 0.46, 0]} material={M.tin} />
              <RoundedBox args={[0.3, 0.18, 0.05]} radius={0.015} smoothness={2} position={[-0.42, 0.86, 0.12]} rotation={[-1.2, 0.1, 0.12]} material={M.rust} />
              <mesh geometry={G.bezel} material={M.bezel} position={[0, 0.47, 0.401]} />
              <mesh geometry={G.screen} material={M.screen} position={[0, 0.47, 0.405]} />
              <Rivets points={rivets.head} material={M.rivet} />
              {eye(0)}
              {eye(1)}
              <group ref={r.mouth} position={[0, 0.3, 0.412]}>
                <mesh ref={r.smile} geometry={G.mouthArc} material={M.eye} rotation={[0, 0, Math.PI]} position={[0, 0.04, 0]} />
                <mesh ref={r.frown} geometry={G.mouthArc} material={M.eye} position={[0, -0.03, 0]} />
                <mesh ref={r.flat} geometry={G.bar} material={M.eye} />
                <mesh ref={r.open} geometry={G.mouthOpen} material={M.eye} />
              </group>
              {/* ears with listening rings */}
              {[-1, 1].map((side) => (
                <group key={side} position={[side * 0.63, 0.5, 0]}>
                  <mesh rotation={[0, 0, Math.PI / 2]} material={M.orange}>
                    <cylinderGeometry args={[0.12, 0.12, 0.08, 12]} />
                  </mesh>
                  <mesh position={[side * 0.05, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={M.brass}>
                    <cylinderGeometry args={[0.05, 0.05, 0.04, 8]} />
                  </mesh>
                  <mesh ref={side < 0 ? r.earL : r.earR} geometry={G.earRing} material={M.earRing} position={[side * 0.07, 0, 0]} rotation={[0, Math.PI / 2, 0]} />
                </group>
              ))}

              {/* antenna mount */}
              <group ref={r.antennaWobble} position={[0.22, 0.88, 0]}>
                <group ref={r.stub}>
                  <mesh position={[0, 0.07, 0]} material={M.steelDark}>
                    <cylinderGeometry args={[0.02, 0.03, 0.14, 6]} />
                  </mesh>
                  <mesh position={[0, 0.17, 0]} material={M.bulb}>
                    <sphereGeometry args={[0.05, 12, 8]} />
                  </mesh>
                </group>
                <group ref={slotRef.antenna}>
                  <mesh position={[0, 0.03, 0]} material={M.steelDark}>
                    <cylinderGeometry args={[0.07, 0.08, 0.06, 10]} />
                  </mesh>
                  <mesh position={[0, 0.25, 0]}>
                    <cylinderGeometry args={[0.022, 0.03, 0.42, 8]} />
                    <meshToonMaterial gradientMap={GRADIENT} color={col('antenna', '#c0c0c0')} />
                  </mesh>
                  {[0.12, 0.18, 0.24].map((y) => (
                    <mesh key={y} position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]}>
                      <torusGeometry args={[0.055, 0.014, 6, 14]} />
                      <meshToonMaterial gradientMap={GRADIENT} color={col('antenna', '#c0c0c0')} />
                    </mesh>
                  ))}
                  <mesh position={[0, 0.5, 0]}>
                    <sphereGeometry args={[0.08, 14, 10]} />
                    <meshToonMaterial gradientMap={GRADIENT} color={col('antenna', '#c0c0c0')} />
                  </mesh>
                  <mesh position={[0, 0.6, 0]} material={M.bulb}>
                    <sphereGeometry args={[0.035, 10, 8]} />
                  </mesh>
                </group>
              </group>

              {/* LED eye upgrade (electronics) */}
              <group ref={slotRef.eyes} position={[0, 0.47, 0.41]}>
                {Array.from({ length: 12 }, (_, i) => {
                  const a = (i / 12) * Math.PI * 2
                  return (
                    <mesh key={i} position={[Math.cos(a) * 0.53, Math.sin(a) * 0.36, 0.01]}>
                      <sphereGeometry args={[0.024, 8, 6]} />
                      <meshBasicMaterial color={glowColor(col('eyes', CYAN), 0.62)} toneMapped={false} />
                    </mesh>
                  )
                })}
                {[-1, 1].map((side) => (
                  <mesh key={side} position={[side * 0.21, 0.2, 0.004]} rotation={[0, 0, side * -0.12]}>
                    <boxGeometry args={[0.16, 0.022, 0.01]} />
                    <meshBasicMaterial color={glowColor(col('eyes', CYAN), 0.7)} toneMapped={false} />
                  </mesh>
                ))}
              </group>

              {/* visor (glass) */}
              <group ref={slotRef.visor} position={[0, 0.54, 0]}>
                <mesh position={[0, 0, -0.42]}>
                  <cylinderGeometry args={[0.92, 0.92, 0.3, 28, 1, true, -0.72, 1.44]} />
                  <meshToonMaterial gradientMap={GRADIENT} color={col('visor', '#8fe3ff')} transparent opacity={0.3} side={THREE.DoubleSide} depthWrite={false} />
                </mesh>
                {[-1, 1].map((sd) => (
                  <group key={sd}>
                    <mesh position={[0, sd * 0.155, -0.42]}>
                      <cylinderGeometry args={[0.925, 0.925, 0.025, 28, 1, true, -0.72, 1.44]} />
                      <meshToonMaterial gradientMap={GRADIENT} color={col('visor', '#8fe3ff')} side={THREE.DoubleSide} />
                    </mesh>
                    <mesh position={[sd * 0.6, 0, 0.26]} rotation={[0, 0, Math.PI / 2]} material={M.brass}>
                      <cylinderGeometry args={[0.05, 0.05, 0.06, 10]} />
                    </mesh>
                  </group>
                ))}
              </group>
            </group>
          </group>
        </group>

        {/* charge rings */}
        {r.rings.map((rr, i) => (
          <mesh key={i} ref={rr} geometry={G.ring} material={M.chargeRing} rotation={[Math.PI / 2, 0, 0]} visible={false} />
        ))}
      </group>
    </group>
  )
}

function roundedRect(w: number, h: number, rad: number): THREE.ShapeGeometry {
  const s = new THREE.Shape()
  const x = -w / 2
  const y = -h / 2
  s.moveTo(x + rad, y)
  s.lineTo(x + w - rad, y)
  s.quadraticCurveTo(x + w, y, x + w, y + rad)
  s.lineTo(x + w, y + h - rad)
  s.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  s.lineTo(x + rad, y + h)
  s.quadraticCurveTo(x, y + h, x, y + h - rad)
  s.lineTo(x, y + rad)
  s.quadraticCurveTo(x, y, x + rad, y)
  return new THREE.ShapeGeometry(s, 6)
}
