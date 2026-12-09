// Shared brain for the non-sprocket species: expression, emotes, blink, look, stage, parts springs,
// particles, the egg and the face. Each species only builds its body and poses it from the Frame.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import type { RootState } from '@react-three/fiber'
import * as THREE from 'three'
import type { Emote, Expression, Part, Slot, Stage } from '@shared/types'
import {
  ParticlePool, Spring, clamp, damp, easeInOutCubic, easeOutCubic, glowColor, makeEggProfile, makeHeartGeometry,
  safeColor, smooth, wrapPi,
} from '../kit'
import { INK, toon } from '../toon'
import type { RobotInputs } from '../Robot'

type Kind = Emote | 'poke'
export const SLOTS: Slot[] = ['belly', 'antenna', 'wings', 'eyes', 'scarf', 'shield', 'visor', 'badge']
export const CYAN = '#3be2ff'
export const AMBER = '#ffb347'
export const ORANGE = '#ff7a1a'
export const PINK = '#ff5d8f'

const STAGE_SCALE: Record<Stage, number> = { egg: 0.9, bitling: 0.74, bot: 1, mech: 1.14 }
const DUR: Record<Kind, number> = { eat: 1.4, yuck: 1.1, dance: 1.8, spin: 1.0, jump: 0.95, charge: 1.5, play: 1.3, hatch: 1.6, poke: 0.55 }

export interface ExprParams {
  bounceAmp: number; bounceHz: number; pitch: number; tilt: number; sway: number; arm: number; armFwd: number
  slump: number; eyeOpen: number; eyeY: number; brow: number; browAngle: number; look: number; dim: number; sadTint: number
}
// same feel as the sprocket (Robot.tsx EXPR)
const EXPR: Record<Expression, ExprParams> = {
  happy: { bounceAmp: 0.05, bounceHz: 2.3, pitch: -0.06, tilt: 0.09, sway: 0.03, arm: 0.45, armFwd: 0, slump: 0, eyeOpen: 1, eyeY: 0.01, brow: 0, browAngle: 0, look: 0, dim: 1, sadTint: 0 },
  neutral: { bounceAmp: 0.012, bounceHz: 1.0, pitch: 0, tilt: 0.06, sway: 0.01, arm: 0.12, armFwd: 0, slump: 0, eyeOpen: 1, eyeY: 0, brow: 0, browAngle: 0, look: 0, dim: 1, sadTint: 0 },
  sad: { bounceAmp: 0.006, bounceHz: 0.55, pitch: 0.3, tilt: 0.03, sway: 0.01, arm: -0.06, armFwd: 0.1, slump: 0.05, eyeOpen: 0.8, eyeY: -0.07, brow: 1, browAngle: 0.45, look: 0, dim: 0.75, sadTint: 1 },
  hungry: { bounceAmp: 0.016, bounceHz: 1.4, pitch: 0.04, tilt: 0.04, sway: 0, arm: 0.05, armFwd: -0.75, slump: 0.01, eyeOpen: 1.15, eyeY: 0, brow: 1, browAngle: 0.18, look: 1, dim: 1, sadTint: 0 },
  tired: { bounceAmp: 0.008, bounceHz: 0.45, pitch: 0.2, tilt: 0.14, sway: 0.08, arm: -0.04, armFwd: 0.05, slump: 0.04, eyeOpen: 0.28, eyeY: -0.05, brow: 1, browAngle: -0.05, look: 0, dim: 0.6, sadTint: 0.3 },
}

export interface Off { y: number; rotY: number; rotZ: number; rotX: number; sq: number; headX: number; headZ: number; armL: number; armR: number; mouth: number }
const zeroOff = (): Off => ({ y: 0, rotY: 0, rotZ: 0, rotX: 0, sq: 0, headX: 0, headZ: 0, armL: 0, armR: 0, mouth: 0 })
const OFF_KEYS = Object.keys(zeroOff()) as (keyof Off)[]

const backOut = (t: number) => {
  const x = clamp(t, 0, 1)
  return 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2)
}
const env = (te: number, d: number, a = 0.12, r = 0.22) => smooth(0, a, te) * (1 - smooth(d - r, d, te))

export function partScale(p: Part | undefined) {
  if (!p) return 0
  const n = clamp(Math.floor(p.count) || 1, 1, 5)
  return 1 + 0.12 * (n - 1)
}

export function usePartsMap(parts: Part[] | undefined) {
  return useMemo(() => {
    const m: Partial<Record<Slot, Part>> = {}
    for (const p of parts ?? []) {
      if (!SLOTS.includes(p.slot)) continue
      const prev = m[p.slot]
      if (!prev || p.count >= prev.count) m[p.slot] = p
    }
    return m
  }, [parts])
}

/** Everything a species needs to pose itself this frame. */
export interface Frame {
  t: number; dt: number; rm: number; expr: Expression; stage: Stage; stats: { belly: number; battery: number; mood: number }
  E: ExprParams; O: Off; lvl: number
  eyeMode: 'open' | 'happy' | 'x'; blink: number; eyeBoost: number; bellyFlash: number; hatchT: number; chargeT: number
  stageS: number; robotVis: number; eggVis: number; mechVis: number; bitling: number
  lookX: number; lookY: number; mouthOpen: number; speed: number; airborne: boolean
  slot: Record<Slot, number>
}

export interface Anchors {
  lean: React.RefObject<THREE.Object3D>
  head: React.RefObject<THREE.Object3D>
  mouth: React.RefObject<THREE.Object3D>
  belly: React.RefObject<THREE.Object3D>
  slots: Record<Slot, React.RefObject<THREE.Group>>
}

export function useSlotRefs() {
  return {
    belly: useRef<THREE.Group>(null!), antenna: useRef<THREE.Group>(null!), wings: useRef<THREE.Group>(null!),
    eyes: useRef<THREE.Group>(null!), scarf: useRef<THREE.Group>(null!), shield: useRef<THREE.Group>(null!),
    visor: useRef<THREE.Group>(null!), badge: useRef<THREE.Group>(null!),
  } satisfies Record<Slot, React.RefObject<THREE.Group>>
}

/** Shared materials and geometry for face, egg and fx. */
export function useKit() {
  return useMemo(() => {
    const basic = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false })
    const M = {
      eye: basic(CYAN),
      eyeHalo: new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      highlight: basic('#ffffff'),
      bulb: basic(AMBER),
      bellyGlow: basic(AMBER),
      earRing: new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
      chargeRing: new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
      inkHull: new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, toneMapped: false }),
      eggCore: basic(AMBER),
      shell: ['#e9dfc8', '#4f9f9a', '#d9793a', '#e0604a'].map((c) => toon(c, { side: THREE.DoubleSide })),
      screen: toon('#12302f', { emissive: new THREE.Color('#0b3a42'), emissiveIntensity: 0.5 }),
      rivet: toon('#8c5a36'),
      brass: toon('#f0b440'),
      dark: toon('#4a3a30'),
    }
    const eggProfile = makeEggProfile(0, 1)
    const G = {
      eggTop: new THREE.LatheGeometry(makeEggProfile(0.585, 1), 28),
      shards: [0, 1, 2].map((i) => new THREE.LatheGeometry(makeEggProfile(0, 0.56), 10, (i * Math.PI * 2) / 3 + 0.045, (Math.PI * 2) / 3 - 0.09)),
      eggCore: new THREE.LatheGeometry(eggProfile.map((v) => new THREE.Vector2(v.x * 0.93, v.y * 0.95 + 0.03)), 20),
      eggFull: new THREE.LatheGeometry(eggProfile, 28),
      eye: new THREE.CircleGeometry(0.082, 20),
      dot: new THREE.CircleGeometry(0.024, 10),
      halo: new THREE.CircleGeometry(0.17, 20),
      arc: new THREE.TorusGeometry(0.075, 0.021, 6, 18, Math.PI),
      mouthArc: new THREE.TorusGeometry(0.07, 0.017, 6, 18, Math.PI),
      bar: new THREE.BoxGeometry(1, 1, 0.01),
      mouthOpen: new THREE.CircleGeometry(0.075, 20),
      heart: makeHeartGeometry(),
      spark: new THREE.OctahedronGeometry(1, 0),
      ring: new THREE.TorusGeometry(0.62, 0.025, 6, 40),
      earRing: new THREE.TorusGeometry(0.13, 0.012, 6, 24),
    }
    return { M, G }
  }, [])
}
export type Kit = ReturnType<typeof useKit>

/** The egg every species hatches from (same as the sprocket's). */
export function Egg({ kit, api }: { kit: Kit; api: React.MutableRefObject<{ update: (F: Frame) => void } | null> }) {
  const { M, G } = kit
  const g = useRef<THREE.Group>(null!)
  const top = useRef<THREE.Mesh>(null!)
  const core = useRef<THREE.Mesh>(null!)
  const ink = useRef<THREE.Mesh>(null!)
  const shards = [useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!)]
  const rivets = useRef<THREE.InstancedMesh>(null!)
  const rivetGeo = useMemo(() => new THREE.SphereGeometry(0.018, 6, 4), [])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2
      rivets.current.setMatrixAt(i, m.makeTranslation(Math.sin(a) * 0.505, 0.62, Math.cos(a) * 0.505))
    }
    rivets.current.instanceMatrix.needsUpdate = true
  }, [])
  api.current = {
    update(F) {
      const eggG = g.current
      eggG.visible = F.eggVis > 0.002
      eggG.scale.setScalar(Math.max(F.eggVis, 0.0001))
      if (!eggG.visible) return
      const t = F.t
      const h = F.hatchT
      const burst = Math.max(0, Math.sin(((t % 4.2) / 0.9) * Math.PI * 2)) * (t % 4.2 < 0.9 ? 1 : 0)
      eggG.rotation.z = h >= 0 ? Math.sin(h * 50) * 0.06 * (1 - smooth(0.1, 0.2, h)) : (Math.sin(t * 1.7) * 0.03 + burst * 0.09) * F.rm
      M.eggCore.color.set(AMBER).multiplyScalar(h >= 0 ? 1.6 : 0.65 + 0.35 * Math.sin(t * 2.4) + burst * 0.5)
      const tt = h >= 0 ? clamp((h - 0.15) / 1.0, 0, 1) : 0
      const pe = easeOutCubic(tt)
      const fade = Math.max(0.0001, 1 - smooth(0.55, 1, tt))
      top.current.position.set(0.5 * pe, 1.3 * pe - 0.9 * tt * tt, 0.15 * pe)
      top.current.rotation.set(0.6 * pe, 0, -1.6 * pe)
      top.current.scale.setScalar(fade)
      shards.forEach((sr, i) => {
        const ang = (i * Math.PI * 2) / 3 + Math.PI / 3
        sr.current.position.set(Math.sin(ang) * 0.9 * pe, 0.25 * pe - 0.5 * tt * tt, Math.cos(ang) * 0.9 * pe)
        sr.current.rotation.set(Math.cos(ang) * 1.1 * pe, 0, -Math.sin(ang) * 1.1 * pe)
        sr.current.scale.setScalar(fade)
      })
      core.current.scale.setScalar(h >= 0 ? Math.max(0.0001, 1 - smooth(0.12, 0.3, h)) : 1)
      ink.current.visible = h < 0.15
      rivets.current.visible = h < 0.15
    },
  }
  return (
    <group ref={g} scale={0.0001}>
      <group scale={1.28}>
        <mesh ref={core} geometry={G.eggCore} material={M.eggCore} userData={{ noInk: true }} />
        <mesh ref={ink} geometry={G.eggFull} material={M.inkHull} scale={[1.045, 1.03, 1.045]} position={[0, -0.02, 0]} />
        <mesh ref={top} geometry={G.eggTop} material={M.shell[0]} userData={{ noInk: true }} />
        {G.shards.map((geo, i) => (
          <mesh key={i} ref={shards[i]} geometry={geo} material={M.shell[i + 1]} userData={{ noInk: true }} />
        ))}
        <instancedMesh ref={rivets} args={[rivetGeo, M.rivet, 14]} />
      </group>
    </group>
  )
}

/** Screen face: two eyes (open / happy arc / x, brow, halo) and a mouth. */
export function Face({ kit, api, gap = 0.21, eyeY = 0.06, mouthY = -0.14, scale = 1 }: {
  kit: Kit; api: React.MutableRefObject<{ update: (F: Frame) => void } | null>; gap?: number; eyeY?: number; mouthY?: number; scale?: number
}) {
  const { M, G } = kit
  const eyes = [useRef<THREE.Group>(null!), useRef<THREE.Group>(null!)]
  const mouth = { smile: useRef<THREE.Mesh>(null!), frown: useRef<THREE.Mesh>(null!), flat: useRef<THREE.Mesh>(null!), open: useRef<THREE.Mesh>(null!) }
  api.current = {
    update(F) {
      const E = F.E
      const openY = E.eyeOpen * (1 - F.blink)
      eyes.forEach((er, i) => {
        const side = i === 0 ? -1 : 1
        const g = er.current
        const [halo, open, happy, x, brow] = g.children
        g.position.set(side * gap + F.lookX * 0.06, eyeY + E.eyeY + F.lookY * 0.04, 0)
        open.visible = F.eyeMode === 'open'
        open.scale.set(1 + (E.eyeOpen > 1 ? 0.1 : 0), Math.max(openY, 0.06) * 1.3, 1)
        happy.visible = F.eyeMode === 'happy'
        happy.scale.set(1, Math.max(1 - F.blink, 0.1), 1)
        x.visible = F.eyeMode === 'x'
        brow.visible = F.eyeMode === 'open' && E.brow > 0.05
        brow.scale.set(0.15 * E.brow, 0.026, 1)
        brow.position.set(0, 0.155 + E.eyeY * -0.3 - (F.expr === 'tired' ? 0.05 : 0), 0)
        brow.rotation.z = side * -E.browAngle
        halo.visible = true
      })
      const showOpen = F.mouthOpen > 0.08
      mouth.open.current.visible = showOpen
      mouth.open.current.scale.set(1.1 - F.mouthOpen * 0.2, 0.15 + F.mouthOpen * 0.95, 1)
      const smile = !showOpen && (F.expr === 'happy' || F.eyeMode === 'happy')
      mouth.smile.current.visible = smile
      mouth.frown.current.visible = !showOpen && !smile && F.expr === 'sad'
      mouth.flat.current.visible = !showOpen && !smile && F.expr !== 'sad'
      mouth.flat.current.scale.set(F.expr === 'tired' ? 0.1 : 0.13, 0.024, 1)
    },
  }
  return (
    <group scale={scale}>
      {eyes.map((er, i) => (
        <group key={i} ref={er} position={[i === 0 ? -gap : gap, eyeY, 0]}>
          <mesh geometry={G.halo} material={M.eyeHalo} position={[0, 0, -0.003]} />
          <group>
            <mesh geometry={G.eye} material={M.eye} />
            <mesh geometry={G.dot} material={M.highlight} position={[0.03, 0.035, 0.002]} />
          </group>
          <mesh geometry={G.arc} material={M.eye} position={[0, -0.03, 0]} />
          <group>
            <mesh geometry={G.bar} material={M.eye} rotation={[0, 0, Math.PI / 4]} scale={[0.17, 0.035, 1]} />
            <mesh geometry={G.bar} material={M.eye} rotation={[0, 0, -Math.PI / 4]} scale={[0.17, 0.035, 1]} />
          </group>
          <mesh geometry={G.bar} material={M.eye} position={[0, 0.155, 0]} />
        </group>
      ))}
      <group position={[0, mouthY, 0]}>
        <mesh ref={mouth.smile} geometry={G.mouthArc} material={M.eye} rotation={[0, 0, Math.PI]} position={[0, 0.04, 0]} />
        <mesh ref={mouth.frown} geometry={G.mouthArc} material={M.eye} position={[0, -0.03, 0]} />
        <mesh ref={mouth.flat} geometry={G.bar} material={M.eye} />
        <mesh ref={mouth.open} geometry={G.mouthOpen} material={M.eye} />
      </group>
    </group>
  )
}

export function ChargeRings({ kit, refs }: { kit: Kit; refs: React.RefObject<THREE.Mesh>[] }) {
  return (
    <>
      {refs.map((rr, i) => (
        <mesh key={i} ref={rr} geometry={kit.G.ring} material={kit.M.chargeRing} rotation={[Math.PI / 2, 0, 0]} visible={false} />
      ))}
    </>
  )
}

/**
 * The brain: call `begin` at the top of useFrame. It returns null while only the egg shows.
 * Then pose the body from the Frame and call `end`.
 */
export function useBrain(inputs: React.MutableRefObject<RobotInputs>, kit: Kit, anchors: Anchors, parts: Partial<Record<Slot, Part>>) {
  const { scene } = useThree()
  const { M, G } = kit
  const sparks = useMemo(() => new ParticlePool(G.spark, 90), [G])
  const hearts = useMemo(() => new ParticlePool(G.heart, 16), [G])
  useEffect(() => {
    scene.add(sparks.mesh, hearts.mesh)
    return () => {
      scene.remove(sparks.mesh, hearts.mesh)
    }
  }, [scene, sparks, hearts])

  const egg = useRef<{ update: (F: Frame) => void } | null>(null)
  const face = useRef<{ update: (F: Frame) => void } | null>(null)
  const rings = [useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!)]

  const st0 = inputs.current.pet?.stage ?? 'egg'
  const S = useRef({
    E: { ...EXPR[inputs.current.pet?.expression ?? 'neutral'] },
    stage: new Spring(STAGE_SCALE[st0], 200, 20),
    robotVis: new Spring(st0 === 'egg' ? 0 : 1, 220, 18),
    eggVis: new Spring(st0 === 'egg' ? 1 : 0, 220, 22),
    mechVis: new Spring(st0 === 'mech' ? 1 : 0, 240, 16),
    bitling: new Spring(st0 === 'bitling' ? 1 : 0, 200, 20),
    slot: Object.fromEntries(SLOTS.map((s) => [s, new Spring(0, 260, 15)])) as Record<Slot, Spring>,
    sparkPending: new Set<Slot>(),
    prevCounts: null as Record<string, number> | null,
    hover: 0, lvl: 0, lookX: 0, lookY: 0, blinkStart: -1, nextBlink: 2,
    eyeMode: 'open' as 'open' | 'happy' | 'x',
    em: null as null | { kind: Kind; start: number; color: string; fired: Set<string> },
    pendingEm: null as null | { kind: Kind; color: string },
    carry: zeroOff(), carryStart: -10, last: zeroOff(), lastAt: undefined as number | undefined, lastPoke: 0,
    speed: 0,
    tmp: new THREE.Vector3(),
  })

  // new / grown parts -> spring pop + sparks
  const pet = inputs.current.pet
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

  const emote = inputs.current.emote
  useEffect(() => {
    const st = S.current
    if (!emote || emote.at === st.lastAt) return
    st.lastAt = emote.at
    st.pendingEm = { kind: emote.kind, color: safeColor(emote.color, AMBER) }
  }, [emote?.at, emote])

  const col = (s: Slot, fb: string) => safeColor(parts[s]?.color, fb)

  function begin(state: RootState, delta: number, turn: THREE.Object3D, lean: THREE.Object3D): Frame | null {
    const st = S.current
    const inp = inputs.current
    const now = state.clock.elapsedTime
    const dt = Math.min(delta, 1 / 20)
    const rm = inp.reducedMotion ? 0.35 : 1
    const p = inp.pet
    const stage: Stage = p?.stage ?? 'egg'
    const expr: Expression = p?.expression ?? 'neutral'
    const stats = p?.stats ?? { belly: 60, battery: 60, mood: 60 }
    const pos = (o: React.RefObject<THREE.Object3D>) => (o.current ? o.current.getWorldPosition(st.tmp).clone() : new THREE.Vector3())

    if (inp.pokeAt !== st.lastPoke) {
      st.lastPoke = inp.pokeAt
      if (!st.em || st.em.kind === 'poke' || now - st.em.start > DUR[st.em.kind] * 0.7) st.pendingEm = { kind: 'poke', color: PINK }
    }
    if (st.pendingEm) {
      st.carry = { ...st.last, rotY: wrapPi(st.last.rotY) }
      st.carryStart = now
      st.em = { kind: st.pendingEm.kind, start: now, color: st.pendingEm.color, fired: new Set() }
      st.pendingEm = null
    }

    const tgt = EXPR[expr]
    for (const k of Object.keys(tgt) as (keyof ExprParams)[]) st.E[k] = damp(st.E[k], tgt[k], 4, dt)
    const E = st.E
    const raw = clamp(inp.levelRef?.current ?? 0, 0, 1)
    st.lvl = raw > st.lvl ? damp(st.lvl, raw, 30, dt) : damp(st.lvl, raw, 10, dt)
    const lvl = st.lvl
    const rawSpeed = Number.isFinite(inp.speed) ? Math.abs(inp.speed ?? 0) : 0
    st.speed = damp(st.speed, clamp(rawSpeed, 0, 8), 8, dt)

    // ---------- emote offsets ----------
    const O = zeroOff()
    let eyeOverride: 'happy' | 'x' | null = null
    let eyeBoost = 0
    let bellyFlash = 0
    let hatchT = -1
    let chargeT = -1
    let airborne = false
    const em = st.em
    const tScale = inp.reducedMotion ? 1.3 : 1
    if (em) {
      const te = (now - em.start) * tScale
      const D = DUR[em.kind]
      const once = (key: string, at: number, fn: () => void) => {
        if (te >= at && !em.fired.has(key)) {
          em.fired.add(key)
          fn()
        }
      }
      const a = inp.reducedMotion ? 0.5 : 1
      if (now - em.start > D / tScale) {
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
              const m = pos(anchors.mouth)
              for (let i = 0; i < 16; i++) {
                const from = m.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.6, -0.2 + Math.random() * 0.9, 1.0 + Math.random() * 0.6))
                sparks.spawn({ at: from, home: m.clone(), color: em.color, life: 0.42, size: 0.045 + Math.random() * 0.04, delay: Math.random() * 0.22 })
              }
            })
            once('gulp', 0.95, () => {
              const b = pos(anchors.belly)
              for (let i = 0; i < 8; i++) {
                const ang = (i / 8) * Math.PI * 2
                sparks.spawn({ at: b.clone().add(new THREE.Vector3(0, 0, 0.1)), vel: new THREE.Vector3(Math.cos(ang) * 1.2, Math.sin(ang) * 1.2, 0.6), color: glowColor(em.color, 0.62), life: 0.45, size: 0.03 })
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
              const m = pos(anchors.mouth)
              const c = new THREE.Color(em.color).lerp(new THREE.Color('#9bbf5a'), 0.5)
              for (let i = 0; i < 12; i++) {
                sparks.spawn({ at: m.clone().add(new THREE.Vector3(0, 0, 0.08)), spread: 0.06, vel: new THREE.Vector3((Math.random() - 0.5) * 1.8, 0.4 + Math.random() * 1.2, 1.4 + Math.random() * 1.4), gravity: -6, color: c, life: 0.65, size: 0.035 + Math.random() * 0.035 })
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
            airborne = O.y > 0.06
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
            airborne = air > 0.05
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
                const r0 = pos(anchors.lean)
                const ang = Math.random() * Math.PI * 2
                sparks.spawn({ at: r0.add(new THREE.Vector3(Math.cos(ang) * 0.6, 0.2 + Math.random() * 1.8, Math.sin(ang) * 0.6)), vel: new THREE.Vector3(0, 1.4, 0), color: CYAN, life: 0.5, size: 0.04 })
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
            airborne = O.y > 0.06
            eyeOverride = 'happy'
            const heartsAt = (key: string, at: number) =>
              once(key, at, () => {
                const h = pos(anchors.head)
                for (let i = 0; i < 3; i++) {
                  hearts.spawn({ at: h.clone().add(new THREE.Vector3((i - 1) * 0.45, 0.9, 0.3)), spread: 0.1, vel: new THREE.Vector3((i - 1) * 0.3, 1.3, 0.2), color: PINK, life: 1.0, size: 0.22 })
                }
                for (let i = 0; i < 6; i++) sparks.spawn({ at: h.clone().add(new THREE.Vector3(0, 0.7, 0.3)), spread: 0.5, vel: new THREE.Vector3((Math.random() - 0.5) * 2, 1 + Math.random(), 0.5), color: AMBER, life: 0.6, size: 0.03 })
              })
            heartsAt('h1', 0.12)
            heartsAt('h2', 0.64)
            break
          }
          case 'hatch': {
            hatchT = te
            O.y = Math.sin(Math.PI * clamp((te - 0.25) / 0.5, 0, 1)) * 0.35 * a
            O.armL = O.armR = Math.sin(Math.PI * clamp((te - 0.3) / 0.9, 0, 1)) * 1.4 * a
            airborne = O.y > 0.06
            if (te > 0.5) eyeOverride = 'happy'
            once('burst', 0.18, () => {
              const l = pos(anchors.lean)
              for (let i = 0; i < 18; i++) {
                const ang = Math.random() * Math.PI * 2
                sparks.spawn({ at: l.clone().add(new THREE.Vector3(0, 0.7, 0)), vel: new THREE.Vector3(Math.cos(ang) * 2.4, 1 + Math.random() * 2, Math.sin(ang) * 2.4), gravity: -4, color: AMBER, life: 0.7, size: 0.04 })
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
    const cw = 1 - easeOutCubic((now - st.carryStart) / 0.25)
    if (cw > 0) for (const k of OFF_KEYS) O[k] += st.carry[k] * cw
    st.last = O

    // ---------- stage ----------
    const isEgg = stage === 'egg'
    const stageS = st.stage.step(STAGE_SCALE[stage], dt)
    let robotVis = st.robotVis.step(isEgg ? 0 : 1, dt)
    if (hatchT >= 0 && !isEgg) robotVis = Math.max(0, backOut((hatchT - 0.22) / 0.5))
    const eggVis = hatchT >= 0 ? 1 : st.eggVis.step(isEgg ? 1 : 0, dt)
    if (hatchT >= 0) st.eggVis.x = 0
    const mechVis = st.mechVis.step(stage === 'mech' ? 1 : 0, dt)
    const bitling = st.bitling.step(stage === 'bitling' ? 1 : 0, dt)

    // ---------- whole rig ----------
    st.hover = damp(st.hover, inp.hovered ? 1 : 0, 8, dt)
    turn.rotation.y = inp.dragYaw + O.rotY
    const t = now
    const bob = (Math.sin(t * Math.PI * 2 * E.bounceHz) * 0.5 + 0.5) * E.bounceAmp * rm
    const talkBob = lvl * 0.025 * (0.5 + 0.5 * Math.sin(t * 13))
    lean.position.y = bob + talkBob + O.y
    lean.rotation.x = st.hover * 0.07 + O.rotX
    lean.rotation.z = Math.sin(t * 0.9) * E.sway * rm + O.rotZ
    const sq = O.sq + Math.sin(t * 1.6) * 0.012 * rm - E.slump
    const hv = st.hover * 0.02
    lean.scale.set(stageS * (1 - sq * 0.5 + hv), stageS * (1 + sq + hv), stageS * (1 - sq * 0.5 + hv))

    const F: Frame = {
      t, dt, rm, expr, stage, stats, E, O, lvl, eyeMode: st.eyeMode, blink: 0, eyeBoost, bellyFlash, hatchT, chargeT,
      stageS, robotVis, eggVis, mechVis, bitling, lookX: 0, lookY: 0, mouthOpen: 0, speed: st.speed, airborne,
      slot: {} as Record<Slot, number>,
    }
    egg.current?.update(F)
    if (robotVis <= 0.002) {
      sparks.update(dt, now)
      hearts.update(dt, now)
      return { ...F, robotVis: 0 }
    }

    // look
    const lookAround = Math.sin(t * 1.1) * 0.9 + Math.sin(t * 2.7) * 0.25
    const lx = THREE.MathUtils.lerp(clamp(inp.pointer.x, -1, 1), lookAround, E.look)
    const ly = THREE.MathUtils.lerp(clamp(inp.pointer.y, -1, 1), -0.1, E.look)
    st.lookX = damp(st.lookX, lx, 10, dt)
    st.lookY = damp(st.lookY, ly, 10, dt)
    F.lookX = st.lookX
    F.lookY = st.lookY

    // blink / eye mode
    const wanted: 'open' | 'happy' | 'x' = eyeOverride ?? (expr === 'happy' ? 'happy' : 'open')
    if (wanted !== st.eyeMode && st.blinkStart < 0) st.blinkStart = now
    if (st.blinkStart < 0 && now > st.nextBlink && st.eyeMode !== 'x') st.blinkStart = now
    if (st.blinkStart >= 0) {
      const k = (now - st.blinkStart) / 0.14
      if (k >= 0.5 && wanted !== st.eyeMode) st.eyeMode = wanted
      if (k >= 1) {
        st.blinkStart = -1
        st.nextBlink = now + (expr === 'tired' ? 1.4 : 2.2) + Math.random() * 3
      } else F.blink = Math.sin(Math.PI * k)
    }
    F.eyeMode = st.eyeMode
    const hungryOpen = expr === 'hungry' ? 0.45 + 0.1 * Math.sin(t * 3) : 0
    F.mouthOpen = clamp(Math.max(O.mouth, lvl * 1.1, hungryOpen), 0, 1)

    // eye colors
    const eyesPart = parts.eyes
    const eyeCol = M.eye.color.copy(eyesPart ? glowColor(safeColor(eyesPart.color, CYAN), 0.6) : new THREE.Color(CYAN))
    if (E.sadTint > 0.01) eyeCol.lerp(new THREE.Color('#6d8dff'), 0.45 * E.sadTint)
    if (st.eyeMode === 'x') eyeCol.set('#ff6a5a')
    eyeCol.multiplyScalar(E.dim + eyeBoost * 0.8 + lvl * 0.25 + (eyesPart ? 0.35 : 0))
    M.eyeHalo.color.copy(eyeCol)
    M.eyeHalo.opacity = (eyesPart ? 0.35 : 0.12) + eyeBoost * 0.3 + lvl * 0.15
    M.screen.emissiveIntensity = 0.45 + lvl * 1.3 + eyeBoost * 0.8
    M.screen.emissive.set(eyeBoost > 0.05 ? CYAN : '#0b3a42').multiplyScalar(eyeBoost > 0.05 ? 0.25 : 1)
    face.current?.update(F)

    // belly glow
    const hungry = expr === 'hungry' || stats.belly < 25
    const flick = hungry ? (Math.random() > 0.82 ? 0.15 : 0.5 + Math.random() * 0.35) : 0.75 + 0.25 * Math.sin(t * 5)
    const fill = 0.45 + 0.55 * clamp(stats.belly / 100, 0, 1)
    M.bellyGlow.color.copy(glowColor(col('belly', AMBER), 0.55)).multiplyScalar(flick * fill + bellyFlash * 1.5)

    // listening
    const ph = (t % 1.2) / 1.2
    M.earRing.opacity = damp(M.earRing.opacity, inp.listening ? (1 - ph) * 0.9 : 0, 12, dt)
    M.bulb.color.set(inp.listening ? CYAN : AMBER).multiplyScalar(inp.listening ? 0.6 + 0.9 * (0.5 + 0.5 * Math.sin(t * 8)) : 0.9)

    // parts springs + sparks
    for (const s of SLOTS) {
      const v = st.slot[s].step(partScale(parts[s]), dt)
      F.slot[s] = v
      const g = anchors.slots[s].current
      if (!g) continue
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

    // charge rings
    rings.forEach((rr, i) => {
      const m = rr.current
      if (!m) return
      const k = chargeT >= 0 ? (chargeT - i * 0.22) / 0.9 : -1
      m.visible = k > 0 && k < 1
      if (m.visible) {
        const e = easeOutCubic(k)
        m.position.y = 0.05 + e * 2.3
        m.scale.setScalar(1.1 - 0.5 * e)
      }
    })
    M.chargeRing.opacity = chargeT >= 0 ? 0.85 * (1 - smooth(1.0, 1.5, chargeT)) : 0
    return F
  }

  function end(F: Frame) {
    sparks.update(F.dt, F.t)
    hearts.update(F.dt, F.t)
  }

  return { begin, end, egg, face, rings, col }
}

/** Two-bone IK in the leg's y/z plane. Returns knee point; bends toward `bend` (+1 = forward, -1 = back). */
export function solveKnee(hip: THREE.Vector3, foot: THREE.Vector3, l1: number, l2: number, bend: number, out: THREE.Vector3) {
  const dy = foot.y - hip.y
  const dz = foot.z - hip.z
  const d = clamp(Math.hypot(dy, dz), 0.0001, l1 + l2 - 0.0001)
  const a = Math.atan2(dz, dy) // angle of hip->foot from +y toward +z
  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1)
  const ang = a - bend * Math.acos(cosA)
  out.set(THREE.MathUtils.lerp(hip.x, foot.x, l1 / (l1 + l2)), hip.y + Math.cos(ang) * l1, hip.z + Math.sin(ang) * l1)
  return out
}

/** Orients + stretches a unit-Y capsule/cylinder mesh between two points (in its parent space). */
const _up = new THREE.Vector3(0, 1, 0)
const _d = new THREE.Vector3()
export function bone(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  _d.subVectors(b, a)
  const len = _d.length()
  m.position.addVectors(a, b).multiplyScalar(0.5)
  m.quaternion.setFromUnitVectors(_up, _d.normalize())
  m.scale.set(1, Math.max(len, 0.0001), 1)
}
