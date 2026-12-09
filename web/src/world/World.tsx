import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import type { PetView } from '@shared/types'
import { BRAND } from '../brand'
import Robot, { type RobotInputs } from '../pet/Robot'
import { ParticlePool, clamp, damp, wrapPi } from '../pet/kit'
import { makeBlobTexture, makeGlowTexture, rng } from './art'
import {
  BOT_R, BRIDGE, FACE, NEST_R, OBSTACLES, PALETTE, STANDS, YARD_R, ZONES, clampWalkable, ZONE_ENTER, ZONE_EXIT, isFreeSpot,
} from './layout'
import { Diorama, NIGHT, Reveal, SWOOP_S, type IntroPhase } from './Diorama'
import Models from './Models'
import Playground from './Playground'
import Trail from './Trail'
import Feast, { FEAST, type FeastRun } from './Feast'
import { HOLE, INK, toonMesh } from './toon'
import type { PickupKind, WorldProps, ZoneId } from './types'
import { ZONE_LABEL } from './types'
import Yard, { FOG_COLOR, SUN_DIR } from './Yard'
import Zones from './Zones'

// ---------- tuning ----------
const MAX_V = 5.2
const BOOST_V = 8.6
const REV_V = 2.6
const TURN = 2.7
const TAP = 6 // px a click may move and still count as a click
const JUMP_V = 7.6
const GRAVITY = 22
/** While this high in a jump, the bot clears obstacles at most this wide (bushes, signpost, junk). */
const HOP_H = 0.7
const HOP_R = 1.2
/** Out of food or power: the bot crawls and can't boost or jump until you feed or charge it. */
const WEAK_V = MAX_V * 0.45
/** Below this battery, boost is off. */
const BOOST_MIN_BATTERY = 15
const EXERT_EVERY = 3

const GENERIC: PetView = {
  id: 0, name: BRAND, owner: '', species: 'sprocket', stage: 'bot', expression: 'happy', stats: { belly: 80, battery: 80, mood: 80 }, parts: [],
  personality: { archetype: '', line: '' }, meals: { total: 0, recent: [] }, hatchedAt: null, ageHours: 0, about: null,
}

interface Target { x: number; z: number; zone: ZoneId | null; travel: boolean; interact: boolean }
interface Sim {
  x: number
  z: number
  y: number
  heading: number
  speed: number
  turnVel: number
  accel: number
  nod: number
  keys: Set<string>
  boost: boolean
  joy: { active: boolean; x: number; y: number; refYaw: number }
  target: Target | null
  settle: { zone: ZoneId; t: number; travel: boolean; interact: boolean } | null
  zone: ZoneId | null
  camYaw: number
  userYaw: number
  userPitch: number
  zoom: number
  lastOrbit: number
  hatchAt: number
  marker: { x: number; z: number; at: number } | null
  everMoved: boolean
  idle: number
  /** performance.now()/1000 when the intro swoop started (-1 = not started). */
  swoopAt: number
  /** Jump: height above the ground and vertical speed. */
  air: number
  vy: number
  wantJump: boolean
  /** Movement not yet reported through onExert. */
  exert: { distance: number; boost: number; jumps: number; t: number }
  /** Feeding cut-scene in progress. */
  feast: FeastRun | null
}

function useMedia(q: string) {
  const [v, setV] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(q)
    if (!mq) return
    const on = () => setV(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [q])
  return v
}

const isTyping = (el: Element | null) => {
  if (!el) return false
  const t = el.tagName
  return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || (el as HTMLElement).isContentEditable
}

const dampAngle = (a: number, b: number, l: number, dt: number) => a + wrapPi(b - a) * (1 - Math.exp(-l * dt))

/** Steering with a simple look-ahead: obstacles in the way push the heading sideways. */
function steerDir(s: Sim, tx: number, tz: number) {
  let dx = tx - s.x
  let dz = tz - s.z
  const dist = Math.hypot(dx, dz) || 1
  dx /= dist
  dz /= dist
  let ox = dx
  let oz = dz
  for (const o of OBSTACLES) {
    const rx = o.x - s.x
    const rz = o.z - s.z
    const t = rx * dx + rz * dz
    if (t <= 0 || t > Math.min(dist, 6)) continue
    const lx = rx - dx * t
    const lz = rz - dz * t
    const lat = Math.hypot(lx, lz)
    const clear = o.r + BOT_R + 0.6
    if (lat >= clear) continue
    let ax = -lx
    let az = -lz
    if (lat < 1e-3) {
      ax = -dz
      az = dx
    }
    const al = Math.hypot(ax, az) || 1
    const w = ((clear - lat) / clear) * 2.2 * (1 - t / 7)
    ox += (ax / al) * w
    oz += (az / al) * w
  }
  return Math.atan2(ox, oz)
}

function collide(s: Sim) {
  let hit = false
  const high = (s.air ?? 0) > HOP_H
  for (const o of OBSTACLES) {
    if (high && o.r <= HOP_R) continue
    const dx = s.x - o.x
    const dz = s.z - o.z
    const d = Math.hypot(dx, dz)
    const m = o.r + BOT_R
    if (d < m) {
      const k = d > 1e-4 ? m / d : 1
      s.x = o.x + dx * k
      s.z = o.z + dz * k + (d > 1e-4 ? 0 : m)
      hit = true
    }
  }
  if (clampWalkable(s)) hit = true
  return hit
}

function freePoint(x: number, z: number): [number, number] {
  const s = { x, z } as Sim
  collide(s)
  collide(s)
  return [s.x, s.z]
}

interface Cbs {
  onArrive?: (z: ZoneId) => void
  onZoneChange?: (z: ZoneId | null) => void
  onInteract?: (z: ZoneId) => void
  onPoke?: () => void
  onPickup?: (k: PickupKind) => void
  onIntroDone?: () => void
  onExert?: (e: { distance: number; boost: number; jumps: number }) => void
}

interface Shared {
  sim: Sim
  inputs: React.MutableRefObject<RobotInputs>
  cbs: React.MutableRefObject<Cbs>
  state: React.MutableRefObject<{ mode: 'landing' | 'play'; hatched: boolean; controls: boolean; rm: boolean; egg: boolean; intro: IntroPhase }>
  setZone: (z: ZoneId | null) => void
  fx: ParticlePool
  /** Emote fired by the feast cut-scene; wins over the `emote` prop until that prop changes. */
  feastEmote: React.MutableRefObject<RobotInputs['emote']>
}

/** Fire the feast's eat/yuck emote once and/or end the cut-scene. */
function feastStep(sh: Shared, end: boolean) {
  const f = sh.sim.feast
  if (!f) return
  if (!f.ate) {
    f.ate = true
    const e = { kind: f.ev.verdict === 'yum' ? ('eat' as const) : ('yuck' as const), at: Date.now(), color: f.ev.color }
    sh.feastEmote.current = e
    sh.inputs.current.emote = e
  }
  if (end) {
    f.done = true
    sh.sim.feast = null
    if (sh.sim.target && !sh.sim.target.zone) sh.sim.target = null
  }
}

// ---------- the driving bot ----------
function Bot({ sh }: { sh: Shared }) {
  const root = useRef<THREE.Group>(null!)
  const lean = useRef<THREE.Group>(null!)
  const blob = useMemo(makeBlobTexture, [])
  const shadow = useRef<THREE.Mesh>(null!)
  const dustT = useRef(0)
  const prevSpeed = useRef(0)

  useFrame((state, delta) => {
    const dt = Math.min(delta, 1 / 20)
    const s = sh.sim
    const st = sh.state.current
    const cb = sh.cbs.current
    const drive = st.mode === 'play' && st.hatched
    const ok = drive && st.controls && !s.feast
    if (s.feast) {
      const ft = performance.now() / 1000 - s.feast.t0
      if (ft >= FEAST.end) feastStep(sh, true)
      else if (ft >= FEAST.eat) feastStep(sh, false)
    }
    const stats = sh.inputs.current.pet?.stats
    const weak = !!stats && (stats.belly <= 0 || stats.battery <= 0)
    const canBoost = !weak && (!stats || stats.battery >= BOOST_MIN_BATTERY)
    const boosting = s.boost && canBoost
    const maxV = weak ? WEAK_V : boosting ? BOOST_V : MAX_V
    let want = 0

    if (!st.hatched) {
      // the egg sits on the nest
      s.x = damp(s.x, 0, 4, dt)
      s.z = damp(s.z, 0, 4, dt)
      s.heading = dampAngle(s.heading, 0, 3, dt)
      s.target = null
      s.settle = null
    } else if (st.mode === 'landing') {
      s.target = null
      s.settle = null
      const cam = state.camera.position
      s.heading = dampAngle(s.heading, Math.atan2(cam.x - s.x, cam.z - s.z), 0.6, dt)
    } else {
      const k = ok ? s.keys : new Set<string>()
      const thr = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0)
      const str = (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) - (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0)
      const jm = Math.hypot(s.joy.x, s.joy.y)
      const turnToward = (desired: number, rate = TURN) => {
        const diff = wrapPi(desired - s.heading)
        s.turnVel = clamp(diff * 5, -rate, rate)
        s.heading += s.turnVel * dt
        return diff
      }
      if (thr || str) {
        s.target = null
        s.settle = null
        s.turnVel = damp(s.turnVel, str * TURN * (thr < 0 ? -1 : 1), 10, dt)
        s.heading += s.turnVel * dt
        want = thr > 0 ? maxV : thr < 0 ? -REV_V : 0
        s.everMoved = true
      } else if (ok && s.joy.active && jm > 0.15) {
        s.target = null
        s.settle = null
        const a = s.joy.refYaw
        const fx = Math.sin(a)
        const fz = Math.cos(a)
        const mx = fx * s.joy.y + -fz * s.joy.x
        const mz = fz * s.joy.y + fx * s.joy.x
        const diff = turnToward(Math.atan2(mx, mz), TURN * 1.2)
        want = maxV * Math.min(jm, 1) * Math.max(0, Math.cos(diff))
        s.everMoved = true
      } else if (s.target) {
        const t = s.target
        const dist = Math.hypot(t.x - s.x, t.z - s.z)
        if (dist < 0.3) {
          if (t.zone) s.settle = { zone: t.zone, t: 0, travel: t.travel, interact: t.interact }
          s.target = null
        } else {
          const diff = turnToward(steerDir(s, t.x, t.z), TURN * 1.1)
          // turn first, then drive, then ease in
          const align = Math.abs(diff) > 0.7 ? 0 : Math.cos(diff)
          want = Math.min(t.travel ? MAX_V * 1.1 : MAX_V, dist * 1.8 + 0.4) * align
        }
      } else {
        s.turnVel = damp(s.turnVel, 0, 8, dt)
      }
      if (s.settle) {
        const se = s.settle
        se.t += dt
        const diff = turnToward(FACE[se.zone], 2.2)
        want = 0
        if ((Math.abs(diff) < 0.05 && Math.abs(s.speed) < 0.25) || se.t > 1.6) {
          s.nod = 1
          s.settle = null
          if (se.travel) cb.onArrive?.(se.zone)
          if (se.interact) cb.onInteract?.(se.zone)
        }
      }
    }

    const rate = Math.abs(want) > Math.abs(s.speed) ? 2.8 : 5.5
    s.speed = damp(s.speed, want, rate, dt)
    if (Math.abs(s.speed) < 0.01 && want === 0) s.speed = 0
    s.x += Math.sin(s.heading) * s.speed * dt
    s.z += Math.cos(s.heading) * s.speed * dt
    if (collide(s)) s.speed *= 0.92
    // stamina: report how far the bot went every few seconds
    if (drive && !s.feast) {
      const moved = Math.abs(s.speed) * dt
      s.exert.distance += moved
      if (boosting && Math.abs(s.speed) > MAX_V) s.exert.boost += moved
      s.exert.t += dt
      if (s.exert.t >= EXERT_EVERY) {
        const { distance, boost, jumps } = s.exert
        if (distance > 0.5 || jumps > 0) cb.onExert?.({ distance: Math.round(distance * 10) / 10, boost: Math.round(boost * 10) / 10, jumps })
        s.exert = { distance: 0, boost: 0, jumps: 0, t: 0 }
      }
    }

    // zone detection
    if (drive) {
      let next = s.zone
      if (next) {
        const [sx, sz] = STANDS[next]
        if (Math.hypot(s.x - sx, s.z - sz) > ZONE_EXIT) next = null
      }
      if (!next) {
        for (const z of ZONES) {
          const [sx, sz] = STANDS[z.id]
          if (Math.hypot(s.x - sx, s.z - sz) < ZONE_ENTER) next = z.id
        }
      }
      if (next !== s.zone) {
        s.zone = next
        sh.setZone(next)
        cb.onZoneChange?.(next)
      }
    } else if (s.zone) {
      s.zone = null
      sh.setZone(null)
      cb.onZoneChange?.(null)
    }

    // idle: the bot turns its body to look at the camera so its face is visible
    const resting = drive && !s.target && !s.settle && Math.abs(s.speed) < 0.05 && Math.abs(s.turnVel) < 0.05
    s.idle = resting ? s.idle + dt : 0
    const inp = sh.inputs.current
    inp.speed = s.speed
    let faceYaw = 0
    if (resting && s.idle > 1.5) {
      const cam = state.camera.position
      faceYaw = clamp(wrapPi(Math.atan2(cam.x - s.x, cam.z - s.z) - s.heading), -2.8, 2.8)
    }
    inp.dragYaw = dampAngle(inp.dragYaw, faceYaw, resting ? 2.4 : 7, dt)

    // ---------- pose ----------
    const acc = (s.speed - prevSpeed.current) / Math.max(dt, 1e-4)
    prevSpeed.current = s.speed
    s.accel = damp(s.accel, clamp(acc, -20, 20), 6, dt)
    s.nod = damp(s.nod, 0, 3.2, dt)
    const onNest = Math.hypot(s.x, s.z) < NEST_R + 0.1 ? 0.06 : 0
    const onBridge = Math.abs(s.z - BRIDGE.z) < 3.3 && Math.abs(s.x - BRIDGE.x) < 4 ? 0.23 : 0
    s.y = damp(s.y, onNest || onBridge, 10, dt)
    // jump: one hop at a time, no double jump
    if (s.wantJump) {
      s.wantJump = false
      if (ok && s.air === 0 && !weak) {
        s.exert.jumps++
        s.vy = st.rm ? JUMP_V * 0.8 : JUMP_V
        s.air = 1e-4
        sh.inputs.current.jump = performance.now() / 1000
      }
    }
    if (s.air > 0) {
      s.vy -= GRAVITY * dt
      s.air += s.vy * dt
      if (s.air <= 0) {
        s.air = 0
        s.vy = 0
        if (!st.rm) for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2
          sh.fx.spawn({ at: new THREE.Vector3(s.x + Math.sin(a) * 0.5, 0.08, s.z + Math.cos(a) * 0.5), spread: 0.1, vel: new THREE.Vector3(Math.sin(a) * 1.4, 0.6, Math.cos(a) * 1.4), color: '#f6b07a', life: 0.5, size: 0.08 })
        }
      }
    }
    const t = state.clock.elapsedTime
    const sp = Math.abs(s.speed)
    const bob = sp > 0.3 && !st.rm ? Math.abs(Math.sin(t * (8 + sp * 1.5))) * 0.025 * Math.min(sp / 3, 1) : 0
    root.current.position.set(s.x, s.y + s.air + (s.air > 0 ? 0 : bob), s.z)
    root.current.rotation.y = s.heading
    // the contact shadow stays on the ground and shrinks while the bot is in the air
    shadow.current.position.y = 0.02 - s.air
    shadow.current.scale.setScalar(1 / (1 + s.air * 0.5))
    const nod = Math.sin(s.nod * Math.PI * 2) * s.nod * 0.12
    lean.current.rotation.x = clamp(s.speed * 0.018 + s.accel * 0.012, -0.16, 0.2) + nod
    lean.current.rotation.z = clamp(-s.turnVel * s.speed * 0.025, -0.14, 0.14)

    // dust behind the wheels
    if (sp > 1.6 && !st.rm) {
      dustT.current -= dt
      if (dustT.current <= 0) {
        dustT.current = 0.05
        for (const side of [-1, 1]) {
          const bx = s.x - Math.sin(s.heading) * 0.5 + Math.cos(s.heading) * 0.4 * side
          const bz = s.z - Math.cos(s.heading) * 0.5 - Math.sin(s.heading) * 0.4 * side
          sh.fx.spawn({ at: new THREE.Vector3(bx, 0.1, bz), spread: 0.15, vel: new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.5 + Math.random() * 0.4, (Math.random() - 0.5) * 0.4), color: '#f6b07a', life: 0.7, size: 0.07 + Math.random() * 0.05 })
        }
      }
    }
  })

  const hovered = useRef(false)
  return (
    <group>
      <group ref={root} name="bot">
        <group ref={lean}>
          <Robot inputs={sh.inputs} />
        </group>
        <mesh ref={shadow} position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
          <planeGeometry args={[2.1, 2.1]} />
          <meshBasicMaterial map={blob} transparent depthWrite={false} color={INK} opacity={0.5} />
        </mesh>
        <mesh
          position={[0, 1.1, 0]}
          onClick={(e) => {
            if (e.delta > TAP) return
            e.stopPropagation()
            if (sh.state.current.mode !== 'play') return
            sh.inputs.current.pokeAt += 1
            sh.cbs.current.onPoke?.()
          }}
          onPointerOver={(e) => {
            e.stopPropagation()
            hovered.current = true
            sh.inputs.current.hovered = sh.state.current.mode === 'play'
            if (sh.state.current.mode === 'play') document.body.style.cursor = 'pointer'
          }}
          onPointerOut={() => {
            hovered.current = false
            sh.inputs.current.hovered = false
            document.body.style.cursor = ''
          }}
        >
          <capsuleGeometry args={[0.75, 1.0, 4, 10]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      </group>
    </group>
  )
}

// ---------- camera ----------
function CameraRig({ sh }: { sh: Shared }) {
  const { camera, size, gl } = useThree()
  const tmp = useMemo(() => new THREE.Vector3(), [])
  const buf = useMemo(() => new THREE.Vector2(), [])
  const look = useRef(new THREE.Vector3(0, 1.5, 0))
  const want = useMemo(() => new THREE.Vector3(), [])
  const wantLook = useMemo(() => new THREE.Vector3(), [])
  const first = useRef(true)
  const ang = useRef(0.6)
  const dio = useMemo(() => new THREE.Vector3(), [])
  const dioLook = useMemo(() => new THREE.Vector3(), [])
  const closePos = useMemo(() => new THREE.Vector3(), [])
  const closeLook = useMemo(() => new THREE.Vector3(), [])
  const dioA = useRef(0)
  const doneSent = useRef(false)
  useFrame((state, delta) => {
    const dt = Math.min(delta, 1 / 20)
    const s = sh.sim
    const st = sh.state.current
    const aspect = size.width / Math.max(size.height, 1)
    const fit = aspect < 0.9 ? Math.min(Math.pow(0.9 / aspect, 0.7), 1.7) : 1
    const now = performance.now() / 1000 // same clock as hatchAt / lastOrbit
    let rate = 4.5
    if (st.mode === 'landing') {
      ang.current += dt * (st.rm ? 0.01 : 0.035)
      const a = ang.current
      // slow, high diorama orbit over the meadow
      const r = (31 + 3 * Math.sin(a * 1.7)) * Math.min(fit, 1.3)
      want.set(Math.sin(a) * r, 20 + 3 * Math.sin(a * 1.3 + 1), Math.cos(a) * r)
      wantLook.set(s.x * 0.6, 0.6, s.z * 0.6)
      if (aspect > 1.15) {
        // keep the bot right of centre so the left half stays calm for the login card
        const fx = wantLook.x - want.x
        const fz = wantLook.z - want.z
        const l = Math.hypot(fx, fz) || 1
        const off = 5
        wantLook.x -= (-fz / l) * off
        wantLook.z -= (fx / l) * off
      }
      rate = first.current ? 100 : 1.4
    } else if (!st.hatched) {
      s.userYaw = clamp(s.userYaw, -1.1, 1.1)
      const since = now - s.hatchAt
      const push = since >= 0 && since < 3 ? Math.sin((Math.PI * since) / 3) : 0
      const d = (7.2 - push * 2.6) * fit * s.zoom
      const yaw = s.userYaw
      want.set(Math.sin(yaw) * d, 2.5 - push * 0.6 + s.userPitch * 2, Math.cos(yaw) * d)
      wantLook.set(0, 1.15 + push * 0.2, 0)
      rate = push > 0 ? 3 : 3.5
    } else {
      const moving = Math.abs(s.speed) > 0.4 || !!s.target
      if (moving && now - s.lastOrbit > 2.2) {
        s.userYaw = damp(s.userYaw, 0, 1.1, dt)
        s.userPitch = damp(s.userPitch, 0, 1.1, dt)
      }
      s.camYaw = dampAngle(s.camYaw, s.heading + s.userYaw, now - s.lastOrbit < 0.2 ? 9 : 3, dt)
      const fx = Math.sin(s.camYaw)
      const fz = Math.cos(s.camYaw)
      const d = 10.2 * fit * s.zoom
      const h = (3.3 + 2.4 * s.zoom + s.userPitch * 5) * (fit > 1 ? 1.1 : 1)
      want.set(s.x - fx * d, Math.max(h, 1.2), s.z - fz * d)
      wantLook.set(s.x + fx * 1.8, 1.35, s.z + fz * 1.8)
      const f = s.feast
      if (f && !st.rm) {
        // close 3/4 shot from the side of the bot and the item, eased in and back out
        const ft = now - f.t0
        const w = THREE.MathUtils.smoothstep(ft, 0, 0.6) * (1 - THREE.MathUtils.smoothstep(ft, FEAST.gone, FEAST.end))
        const mx = (s.x + f.x) / 2
        const mz = (s.z + f.z) / 2
        let ax = f.x - s.x
        let az = f.z - s.z
        const al = Math.hypot(ax, az) || 1
        ax /= al
        az /= al
        closePos.set(mx + az * 6.2 - ax * 2.4, 3.1, mz - ax * 6.2 - az * 2.4)
        closeLook.set(mx, 0.85, mz)
        want.lerp(closePos, w)
        wantLook.lerp(closeLook, w)
        rate = 3.2
      }
    }
    if (st.intro !== 'done') {
      // close 3/4 diorama view on the bot's island, drifting slowly while it waits
      dioA.current += st.intro === 'waiting' && !st.rm ? dt * 0.06 : 0
      const a = 0.62 + Math.sin(dioA.current) * 0.18
      const dd = 12.5 * Math.min(fit, 1.5)
      dio.set(s.x + Math.sin(a) * dd, 9.2 * Math.min(fit, 1.3), s.z + Math.cos(a) * dd)
      dioLook.set(s.x, 0.9, s.z)
      if (st.intro === 'waiting' || s.swoopAt < 0) {
        camera.position.copy(dio)
        look.current.copy(dioLook)
      } else {
        // reduced motion: cut straight to the follow view (the Intro covers the cut with a fading veil,
        // so report done only once that veil has faded)
        const k = st.rm ? 1 : clamp((now - s.swoopAt) / SWOOP_S, 0, 1)
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
        camera.position.lerpVectors(dio, want, e)
        camera.position.y += Math.sin(Math.PI * e) * 3.2 // swing up and over
        look.current.lerpVectors(dioLook, wantLook, e)
        if ((st.rm ? now - s.swoopAt >= 0.45 : k >= 1) && !doneSent.current) {
          doneSent.current = true
          sh.cbs.current.onIntroDone?.()
        }
      }
      first.current = false
    } else {
      doneSent.current = false
      if (first.current) {
        camera.position.copy(want)
        look.current.copy(wantLook)
        first.current = false
      }
      const k = 1 - Math.exp(-rate * dt)
      camera.position.lerp(want, k)
      look.current.lerp(wantLook, 1 - Math.exp(-(rate + 2) * dt))
    }
    camera.lookAt(look.current)

    // see-through hole: anything between the camera and the bot dithers away around it (see toon.ts)
    camera.updateMatrixWorld()
    gl.getDrawingBufferSize(buf)
    tmp.set(s.x, 1.0, s.z).project(camera)
    HOLE.uHolePx.value.set((tmp.x * 0.5 + 0.5) * buf.x, (tmp.y * 0.5 + 0.5) * buf.y)
    HOLE.uHoleR.value = buf.y * 0.17
    HOLE.uHoleZ.value = -tmp.set(s.x, 1.0, s.z).applyMatrix4(camera.matrixWorldInverse).z
    HOLE.uHoleOn.value = st.mode === 'play' && st.hatched && tmp.z < 0 ? 1 : 0
  })
  return null
}

// ---------- scrap pickups ----------
const PICK_COLOR: Record<PickupKind, string> = { bolt: PALETTE.sun, cell: PALETTE.sky, gear: PALETTE.pink }
const PICK_KINDS: PickupKind[] = ['bolt', 'cell', 'gear']
const N_PICKUPS = 7

function pickupGeos() {
  const bolt = (() => {
    const head = new THREE.CylinderGeometry(0.2, 0.2, 0.14, 6)
    head.translate(0, 0.22, 0)
    const shaft = new THREE.CylinderGeometry(0.075, 0.075, 0.5, 10)
    shaft.translate(0, -0.05, 0)
    const g = mergeSimple([head, shaft])
    return g
  })()
  const cell = (() => {
    const body = new THREE.CapsuleGeometry(0.16, 0.36, 4, 12)
    const cap = new THREE.CylinderGeometry(0.07, 0.07, 0.1, 10)
    cap.translate(0, 0.38, 0)
    return mergeSimple([body, cap])
  })()
  const gear = (() => {
    const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(0.22, 0.08, 6, 20)]
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const b = new THREE.BoxGeometry(0.1, 0.12, 0.13)
      b.translate(Math.cos(a) * 0.33, Math.sin(a) * 0.33, 0)
      b.rotateZ(0)
      const m = new THREE.Matrix4().makeRotationZ(a)
      b.translate(-Math.cos(a) * 0.33, -Math.sin(a) * 0.33, 0)
      b.applyMatrix4(m)
      b.translate(Math.cos(a) * 0.33, Math.sin(a) * 0.33, 0)
      parts.push(b)
    }
    return mergeSimple(parts)
  })()
  return { bolt, cell, gear }
}
function mergeSimple(gs: THREE.BufferGeometry[]) {
  const nonIdx = gs.map((g) => {
    const n = g.index ? g.toNonIndexed() : g
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal'].includes(k)) n.deleteAttribute(k)
    return n
  })
  const total = nonIdx.reduce((a, g) => a + g.attributes.position.count, 0)
  const pos = new Float32Array(total * 3)
  const nor = new Float32Array(total * 3)
  let o = 0
  for (const g of nonIdx) {
    pos.set(g.attributes.position.array as Float32Array, o * 3)
    nor.set(g.attributes.normal.array as Float32Array, o * 3)
    o += g.attributes.position.count
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  return out
}

interface Pick { kind: PickupKind; x: number; z: number; alive: boolean; respawnAt: number; born: number }
interface Floater { id: number; x: number; z: number; text: string; color: string }

function Pickups({ sh }: { sh: Shared }) {
  const geos = useMemo(pickupGeos, [])
  const glowTex = useMemo(makeGlowTexture, [])
  // one toon mesh (with ink outline) per pickup; they bob and spin on their own
  const cores = useMemo(
    () => Array.from({ length: N_PICKUPS }, (_, i) => {
      const k = PICK_KINDS[i % 3]
      const m = toonMesh(geos[k], { color: PICK_COLOR[k], emissive: new THREE.Color(PICK_COLOR[k]).multiplyScalar(0.18), outline: 0.022, hole: false })
      m.raycast = () => {}
      return m
    }),
    [geos],
  )
  const r = useMemo(() => rng(Date.now() & 0xffff), [])
  const spot = useCallback(
    (avoid: Pick[]): [number, number] => {
      for (let i = 0; i < 200; i++) {
        const a = r() * Math.PI * 2
        const d = 3 + Math.sqrt(r()) * (YARD_R - 4)
        const x = Math.sin(a) * d
        const z = Math.cos(a) * d
        if (!isFreeSpot(x, z)) continue
        if (avoid.some((p) => p.alive && Math.hypot(p.x - x, p.z - z) < 3.5)) continue
        if (Math.hypot(x - sh.sim.x, z - sh.sim.z) < 3) continue
        return [x, z]
      }
      return [4, 4]
    },
    [r, sh],
  )
  const picks = useMemo(() => {
    const list: Pick[] = []
    for (let i = 0; i < N_PICKUPS; i++) {
      const [x, z] = spot(list)
      list.push({ kind: PICK_KINDS[i % 3], x, z, alive: true, respawnAt: 0, born: -10 })
    }
    return list
  }, [spot])
  const groups = useRef<(THREE.Group | null)[]>([])
  const [floaters, setFloaters] = useState<Floater[]>([])
  const fid = useRef(0)

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const s = sh.sim
    const st = sh.state.current
    const canCollect = st.mode === 'play' && st.hatched
    picks.forEach((p, i) => {
      const g = groups.current[i]
      if (!g) return
      if (!st.hatched || st.intro !== 'done') {
        g.visible = false
        return
      }
      if (!p.alive) {
        if (t >= p.respawnAt) {
          const [x, z] = spot(picks)
          p.x = x
          p.z = z
          p.alive = true
          p.born = t
        } else {
          g.visible = false
          return
        }
      }
      g.visible = true
      const grow = Math.min(1, (t - p.born) / 0.6)
      const sc = grow < 1 ? 1 - Math.pow(1 - grow, 3) : 1
      g.position.set(p.x, 0, p.z)
      g.scale.setScalar(Math.max(sc, 0.001))
      const core = g.children[0]
      core.position.y = 0.95 + Math.sin(t * 2.2 + i) * (st.rm ? 0.04 : 0.15)
      core.rotation.y = t * (st.rm ? 0.6 : 1.8) + i
      core.rotation.z = p.kind === 'gear' ? Math.PI / 2 : 0.25
      if (canCollect && Math.hypot(p.x - s.x, p.z - s.z) < 1.15) {
        p.alive = false
        p.respawnAt = t + 8
        const c = PICK_COLOR[p.kind]
        const at = new THREE.Vector3(p.x, 1.0, p.z)
        for (let k = 0; k < 18; k++) {
          const a = (k / 18) * Math.PI * 2
          sh.fx.spawn({ at, vel: new THREE.Vector3(Math.cos(a) * 3, 1.5 + Math.random() * 2.5, Math.sin(a) * 3), gravity: -6, color: c, life: 0.7, size: 0.07 })
        }
        const target = new THREE.Vector3(s.x, 1.2, s.z)
        for (let k = 0; k < 8; k++) sh.fx.spawn({ at, spread: 0.5, home: target, color: c, life: 0.45, size: 0.06, delay: k * 0.03 })
        const id = ++fid.current
        setFloaters((f) => [...f.slice(-4), { id, x: p.x, z: p.z, text: `+1 ${p.kind}`, color: c }])
        window.setTimeout(() => setFloaters((f) => f.filter((q) => q.id !== id)), 1300)
        sh.cbs.current.onPickup?.(p.kind)
      }
    })
  })

  return (
    <group>
      {picks.map((p, i) => (
        <group key={i} ref={(g) => { groups.current[i] = g }}>
          <primitive object={cores[i]} />
          <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4} raycast={() => {}}>
            <planeGeometry args={[2.2, 2.2]} />
            <meshBasicMaterial map={glowTex} color={PICK_COLOR[p.kind]} transparent opacity={0.9} depthWrite={false} />
          </mesh>
          <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5} raycast={() => {}}>
            <ringGeometry args={[0.5, 0.62, 32]} />
            <meshBasicMaterial color="#fffaf0" transparent opacity={0.85} depthWrite={false} />
          </mesh>
        </group>
      ))}
      {floaters.map((f) => (
        <Html key={f.id} position={[f.x, 2.4, f.z]} center zIndexRange={[25, 0]} style={{ pointerEvents: 'none' }}>
          <div className="kb-world-float" style={{ ['--fc' as string]: f.color }}>
            {f.text}
          </div>
        </Html>
      ))}
    </group>
  )
}

// ---------- effects pool + click marker ----------
function Fx({ sh }: { sh: Shared }) {
  const { scene } = useThree()
  useEffect(() => {
    scene.add(sh.fx.mesh)
    return () => {
      scene.remove(sh.fx.mesh)
    }
  }, [scene, sh.fx])
  const marker = useRef<THREE.Mesh>(null!)
  const mat = useRef<THREE.MeshBasicMaterial>(null!)
  useFrame((state, delta) => {
    sh.fx.update(Math.min(delta, 1 / 20), state.clock.elapsedTime)
    const m = sh.sim.marker
    const t = state.clock.elapsedTime
    if (m && m.at < 0) m.at = t
    if (!m || t - m.at > 0.9 || !sh.sim.target) {
      marker.current.visible = false
      return
    }
    const k = (t - m.at) / 0.9
    marker.current.visible = true
    marker.current.position.set(m.x, 0.05, m.z)
    marker.current.scale.setScalar(0.6 + k * 0.8)
    mat.current.opacity = 1 - k
  })
  return (
    <mesh ref={marker} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={6}>
      <ringGeometry args={[0.5, 0.62, 32]} />
      <meshBasicMaterial ref={mat} color="#fffaf0" transparent depthWrite={false} />
    </mesh>
  )
}

// dusk: warm peach key light, purple fill from below so shade reads purple. night: the opening island.
const DUSK = { sky: new THREE.Color('#ffc9a8'), ground: new THREE.Color('#6a3f9e'), hemi: 1.45, sun: new THREE.Color('#ffc58a'), key: 2.5 }
const NIGHT_L = { sky: new THREE.Color('#9a7ae0'), ground: new THREE.Color('#2a1640'), hemi: 0.9, sun: new THREE.Color('#ffb48a'), key: 1.4 }

function Lights({ sh }: { sh: Shared }) {
  const sun = useRef<THREE.DirectionalLight>(null!)
  const hemi = useRef<THREE.HemisphereLight>(null!)
  useEffect(() => {
    const l = sun.current
    l.target.position.set(0, 0, 0)
    l.target.updateMatrixWorld()
  }, [])
  useFrame(() => {
    const st = sh.state.current
    const k = st.intro === 'done' ? 1 : st.intro === 'waiting' || sh.sim.swoopAt < 0 ? 0 : st.rm ? 1 : clamp((performance.now() / 1000 - sh.sim.swoopAt) / SWOOP_S, 0, 1)
    hemi.current.color.lerpColors(NIGHT_L.sky, DUSK.sky, k)
    hemi.current.groundColor.lerpColors(NIGHT_L.ground, DUSK.ground, k)
    hemi.current.intensity = THREE.MathUtils.lerp(NIGHT_L.hemi, DUSK.hemi, k)
    sun.current.color.lerpColors(NIGHT_L.sun, DUSK.sun, k)
    sun.current.intensity = THREE.MathUtils.lerp(NIGHT_L.key, DUSK.key, k)
    // the shadow box follows the bot so the long path keeps its shadows
    const x = Math.round(sh.sim.x / 4) * 4
    const z = Math.round(sh.sim.z / 4) * 4
    sun.current.position.set(x + SUN_P.x, SUN_P.y, z + SUN_P.z)
    sun.current.target.position.set(x, 0, z)
    sun.current.target.updateMatrixWorld()
  })
  return (
    <>
      <hemisphereLight ref={hemi} args={['#ffc9a8', '#6a3f9e', 1.45]} />
      <directionalLight
        ref={sun}
        position={[SUN_P.x, SUN_P.y, SUN_P.z]}
        intensity={2.5}
        color="#ffc58a"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-27}
        shadow-camera-right={27}
        shadow-camera-top={27}
        shadow-camera-bottom={-27}
        shadow-camera-near={5}
        shadow-camera-far={90}
        shadow-bias={-0.0006}
        shadow-normalBias={0.04}
      />
    </>
  )
}

/** Invisible ground plane for click-to-drive. */
function GroundPicker({ sh }: { sh: Shared }) {
  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, 0.001, 0]}
      onClick={(e) => {
        if (e.delta > TAP) return
        const st = sh.state.current
        if (st.mode !== 'play' || !st.hatched || !st.controls) return
        const [x, z] = freePoint(e.point.x, e.point.z)
        sh.sim.target = { x, z, zone: null, travel: false, interact: false }
        sh.sim.settle = null
        sh.sim.marker = { x, z, at: -1 } // stamped with the render clock on the next frame
        sh.sim.everMoved = true
      }}
    >
      <planeGeometry args={[200, 200]} />
      <meshBasicMaterial visible={false} />
    </mesh>
  )
}

function Loaded({ onLoad }: { onLoad: () => void }) {
  useEffect(() => onLoad(), []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

function DevProbe() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __worldGL?: THREE.WebGLRenderer; __worldScene?: THREE.Scene; __worldCamera?: THREE.Camera; __THREE?: typeof THREE }
    w.__worldGL = gl
    w.__worldScene = scene
    w.__worldCamera = camera
    w.__THREE = THREE
  }, [gl, scene, camera])
  return null
}

// ---------- virtual joystick (touch only) ----------
function Joystick({ sim }: { sim: Sim }) {
  const base = useRef<HTMLDivElement>(null)
  const knob = useRef<HTMLDivElement>(null)
  const id = useRef(-1)
  const R = 46
  const set = (cx: number, cy: number) => {
    const b = base.current!.getBoundingClientRect()
    let dx = cx - (b.left + b.width / 2)
    let dy = cy - (b.top + b.height / 2)
    const l = Math.hypot(dx, dy)
    if (l > R) {
      dx = (dx / l) * R
      dy = (dy / l) * R
    }
    sim.joy.x = dx / R
    sim.joy.y = -dy / R
    knob.current!.style.transform = `translate(${dx}px, ${dy}px)`
  }
  const end = () => {
    id.current = -1
    sim.joy.active = false
    sim.joy.x = sim.joy.y = 0
    if (knob.current) knob.current.style.transform = 'translate(0px, 0px)'
  }
  return (
    <div
      ref={base}
      className="kb-world-joy"
      aria-hidden="true"
      onPointerDown={(e) => {
        e.stopPropagation()
        e.currentTarget.setPointerCapture(e.pointerId)
        id.current = e.pointerId
        sim.joy.active = true
        sim.joy.refYaw = sim.camYaw
        set(e.clientX, e.clientY)
      }}
      onPointerMove={(e) => {
        if (e.pointerId !== id.current) return
        set(e.clientX, e.clientY)
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div ref={knob} className="kb-world-knob" />
    </div>
  )
}

const SUN_P = SUN_DIR.clone().multiplyScalar(40)

const HINT_KEY = 'tomopals.controlsHintSeen'

const CSS = `
.kb-world { position: relative; width: 100%; height: 100%; overflow: hidden; background: ${NIGHT}; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; }
.kb-world canvas { display: block; }
.kb-world-prompt { pointer-events: auto; display: inline-flex; align-items: center; gap: 10px; min-height: 42px; padding: 0 7px 0 18px; border-radius: 999px; border: 2px solid rgba(255,255,255,0.8); background: rgba(26,15,43,0.86); color: #fff; font: 600 16px/1 Fredoka, "Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif; white-space: nowrap; cursor: pointer; box-shadow: 0 3px 0 ${INK}, 0 10px 22px rgba(80,50,20,0.18); animation: kbw-in 220ms cubic-bezier(.2,.8,.2,1); transition: transform 120ms ease, box-shadow 120ms ease, background 120ms ease; }
.kb-world-prompt:hover { background: rgba(48,28,80,0.92); }
.kb-world-prompt:active { transform: translateY(2px); box-shadow: 0 1px 0 ${INK}, 0 6px 14px rgba(80,50,20,0.16); }
.kb-world-prompt:focus-visible { outline: 3px solid var(--zc); outline-offset: 3px; }
.kb-world-prompt kbd { display: inline-grid; place-items: center; min-width: 28px; height: 28px; border-radius: 999px; background: var(--zc); border: 2px solid ${INK}; color: ${INK}; font: 700 13px/1 Fredoka, ui-rounded, system-ui, sans-serif; }
.kb-world-prompt span:only-child { padding-right: 10px; }
.kb-world-float { padding: 6px 12px; border-radius: 999px; border: 2px solid ${INK}; background: rgba(26,15,43,0.86); color: #fff; box-shadow: inset 0 -3px 0 var(--fc); font: 700 15px/1 Fredoka, ui-rounded, system-ui, sans-serif; white-space: nowrap; animation: kbw-float 1.3s cubic-bezier(.2,.8,.2,1) forwards; }
.kb-world-joy { position: absolute; left: calc(20px + env(safe-area-inset-left)); bottom: calc(28px + env(safe-area-inset-bottom)); width: 116px; height: 116px; border-radius: 50%; background: rgba(26,15,43,0.55); border: 2px solid rgba(255,255,255,0.7); touch-action: none; z-index: 5; display: grid; place-items: center; }
.kb-world-knob { width: 48px; height: 48px; border-radius: 50%; background: ${PALETTE.sun}; border: 2px solid ${INK}; box-shadow: 0 3px 0 ${INK}; transition: transform 60ms linear; pointer-events: none; }
.kb-world-hint { position: absolute; left: calc(16px + env(safe-area-inset-left)); bottom: calc(16px + env(safe-area-inset-bottom)); z-index: 5; display: flex; align-items: center; gap: 14px; max-width: calc(100% - 32px); padding: 5px 5px 5px 14px; border-radius: 999px; background: rgba(26,15,43,0.82); border: 1.5px solid rgba(255,255,255,0.25); color: #fff; font: 500 13px/1 Fredoka, "Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif; white-space: nowrap; pointer-events: none; transition: opacity 400ms ease, transform 400ms ease; }
.kb-world-hint > span { display: inline-flex; align-items: center; gap: 6px; }
.kb-world-hint[data-hide="true"] { opacity: 0; transform: translateY(8px); visibility: hidden; transition: opacity 400ms ease, transform 400ms ease, visibility 0s 400ms; }
.kb-world-hint-x { pointer-events: auto; display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 999px; border: 0; background: transparent; color: #fff; font: 600 16px/1 Fredoka, ui-rounded, system-ui, sans-serif; cursor: pointer; }
.kb-world-hint-x:hover { background: rgba(255,255,255,0.12); }
.kb-world-hint-x:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
@media (max-width: 560px) { .kb-world-hint { white-space: normal; } }
.kb-world-hint kbd { display: inline-grid; place-items: center; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 6px; border: 1.5px solid rgba(255,255,255,0.8); background: transparent; box-shadow: 0 2px 0 rgba(255,255,255,0.35); color: #fff; font: 600 11px/1 Fredoka, ui-rounded, system-ui, sans-serif; }
.kb-world-hint kbd + kbd { margin-left: -3px; }
.kb-world-hint.touch { bottom: calc(160px + env(safe-area-inset-bottom)); }
@keyframes kbw-in { from { opacity: 0; transform: translateY(6px) scale(0.96); } }
@keyframes kbw-float { 0% { opacity: 0; transform: translateY(8px) scale(0.9); } 15% { opacity: 1; transform: translateY(0) scale(1.05); } 100% { opacity: 0; transform: translateY(-46px) scale(1); } }
@media (prefers-reduced-motion: reduce) { .kb-world-prompt, .kb-world-float { animation-duration: 1ms; } }
`

export default function World(props: WorldProps) {
  const {
    mode, pet, emote, levelRef, listening = false, leaderboard, videoEl, travel, onArrive, onZoneChange, onInteract, onPoke, onPickup, onExert,
    controlsEnabled = true, className, intro = 'done', onIntroDone, onAssetsReady, feast,
  } = props
  const rm = useMedia('(prefers-reduced-motion: reduce)')
  const touch = useMedia('(pointer: coarse)')
  const [zone, setZone] = useState<ZoneId | null>(null)
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden)
  // the controls hint shows on the first visit only
  const [hintGone, setHintGone] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) === '1'
    } catch {
      return false
    }
  })
  const wrap = useRef<HTMLDivElement>(null)

  const shown = pet ?? (mode === 'landing' ? GENERIC : null)
  const hatched = !!shown && shown.stage !== 'egg'

  const inputs = useRef<RobotInputs>({ pet: shown, emote, levelRef, listening, reducedMotion: rm, hovered: false, dragYaw: 0, pokeAt: 0, pointer: { x: 0, y: 0 }, species: shown?.species, speed: 0 })
  inputs.current.pet = shown
  inputs.current.species = shown?.species
  // the feast's own emote wins until the emote prop changes again (the Robot replays on every `at` change)
  const feastEmote = useRef<RobotInputs['emote']>(null)
  const lastEmoteAt = useRef(emote?.at)
  if (emote?.at !== lastEmoteAt.current) {
    lastEmoteAt.current = emote?.at
    feastEmote.current = null
  }
  inputs.current.emote = feastEmote.current ?? emote
  inputs.current.levelRef = levelRef
  inputs.current.listening = listening
  inputs.current.reducedMotion = rm

  const cbs = useRef<Cbs>({})
  cbs.current = { onArrive, onZoneChange, onInteract, onPoke, onPickup, onExert, onIntroDone }
  const introDone = intro === 'done'
  const controls = controlsEnabled && introDone
  const state = useRef({ mode, hatched, controls, rm, egg: !!shown && !hatched, intro })
  state.current = { mode, hatched, controls, rm, egg: !!shown && !hatched, intro }

  const sh = useMemo<Shared>(() => {
    const sim: Sim = {
      x: 0, z: 0, y: 0, heading: Math.PI, speed: 0, turnVel: 0, accel: 0, nod: 0, keys: new Set(), boost: false,
      joy: { active: false, x: 0, y: 0, refYaw: 0 }, target: null, settle: null, zone: null, camYaw: Math.PI, userYaw: 0, userPitch: 0,
      zoom: 1, lastOrbit: -10, hatchAt: -10, marker: null, everMoved: false, idle: 1, swoopAt: -1, air: 0, vy: 0, wantJump: false, exert: { distance: 0, boost: 0, jumps: 0, t: 0 }, feast: null,
    }
    return { sim, inputs, cbs, state, setZone, fx: new ParticlePool(new THREE.IcosahedronGeometry(1, 0), 160), feastEmote }
  }, [])
  const sim = sh.sim
  useEffect(() => {
    // dev only: lets the lab scripts place the bot (e.g. at the far end of the trail)
    if (import.meta.env.DEV) (window as unknown as { __worldSim?: Sim }).__worldSim = sim
  }, [sim])

  // emote hooks: hatch push-in
  useEffect(() => {
    if (emote?.kind === 'hatch') sim.hatchAt = performance.now() / 1000
  }, [emote?.at, emote?.kind, sim])

  // intro: stamp the swoop start; the world pops in relative to it
  useEffect(() => {
    if (intro === 'swoop') sim.swoopAt = performance.now() / 1000
    else if (intro === 'waiting') sim.swoopAt = -1
  }, [intro, sim])
  const revealSince = useCallback((): number | null => {
    const st = state.current
    if (st.intro === 'done') return Infinity
    if (st.intro === 'waiting' || sim.swoopAt < 0) return null
    return performance.now() / 1000 - sim.swoopAt
  }, [sim])
  const introPhase = useCallback(() => state.current.intro, [])
  const playActive = useCallback(() => state.current.mode === 'play' && state.current.hatched, [])

  // assets: letters built + models resolved
  const assets = useRef({ letters: false, models: false, sent: false })
  const assetCb = useRef(onAssetsReady)
  assetCb.current = onAssetsReady
  const assetDone = useCallback((k: 'letters' | 'models') => {
    const a = assets.current
    a[k] = true
    if (a.letters && a.models && !a.sent) {
      a.sent = true
      assetCb.current?.()
    }
  }, [])

  // travel requests
  useEffect(() => {
    if (!travel) return
    const st = state.current
    if (st.mode !== 'play' || !st.hatched) return
    const [x, z] = STANDS[travel.zone]
    sim.settle = null
    if (Math.hypot(sim.x - x, sim.z - z) < 0.3) sim.settle = { zone: travel.zone, t: 0, travel: true, interact: false }
    else sim.target = { x, z, zone: travel.zone, travel: true, interact: false }
  }, [travel?.at, travel?.zone, sim]) // eslint-disable-line react-hooks/exhaustive-deps

  // feeding cut-scene: starts once per `feast.at`
  useEffect(() => {
    if (!feast) return
    const st = state.current
    if (st.mode !== 'play' || !st.hatched || st.intro !== 'done') return
    if (sim.feast) feastStep(sh, true)
    const [x, z] = freePoint(sim.x + Math.sin(sim.heading) * 2.8, sim.z + Math.cos(sim.heading) * 2.8)
    sim.feast = { ev: feast, t0: performance.now() / 1000, x, z, ate: false, done: false }
    // roll up to just short of where it lands
    const dx = x - sim.x
    const dz = z - sim.z
    const l = Math.hypot(dx, dz)
    sim.settle = null
    sim.target = l > 1.3 ? { x: x - (dx / l) * 1.15, z: z - (dz / l) * 1.15, zone: null, travel: false, interact: false } : null
  }, [feast?.at]) // eslint-disable-line react-hooks/exhaustive-deps
  // any key or click skips it
  useEffect(() => {
    const skip = (e: Event) => {
      if (!sim.feast) return
      if (e instanceof KeyboardEvent && (e.metaKey || e.ctrlKey || e.altKey || isTyping(document.activeElement))) return
      feastStep(sh, true)
    }
    window.addEventListener('keydown', skip, true)
    window.addEventListener('pointerdown', skip, true)
    return () => {
      window.removeEventListener('keydown', skip, true)
      window.removeEventListener('pointerdown', skip, true)
    }
  }, [sh, sim])
  const feastRun = useCallback(() => sim.feast, [sim])
  const botPos = useCallback(() => ({ x: sim.x, y: sim.y + sim.air, z: sim.z }), [sim])

  // keyboard
  useEffect(() => {
    const DRIVE = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
    const down = (e: KeyboardEvent) => {
      const st = state.current
      if (!st.controls || st.mode !== 'play' || isTyping(document.activeElement) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') sim.boost = true
      if (e.code === 'Space') {
        const ae = document.activeElement
        // Space on a focused button presses that button instead
        if (ae && ae !== document.body && ae.closest('button, a, [role="button"]')) return
        e.preventDefault()
        if (st.hatched && !e.repeat) sim.wantJump = true
        return
      }
      if (DRIVE.has(e.code)) {
        if (!st.hatched) return
        sim.keys.add(e.code)
        if (e.code.startsWith('Arrow')) e.preventDefault()
        return
      }
      if ((e.code === 'KeyE' || e.key === 'Enter') && !e.repeat) {
        const ae = document.activeElement
        if (e.key === 'Enter' && ae && ae !== document.body && ae.closest('button, a, [role="button"]')) return
        if (st.hatched && sim.zone) {
          e.preventDefault()
          cbs.current.onInteract?.(sim.zone)
        }
      }
    }
    const up = (e: KeyboardEvent) => {
      sim.keys.delete(e.code)
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') sim.boost = false
    }
    const clear = () => {
      sim.keys.clear()
      sim.boost = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
    }
  }, [sim])
  useEffect(() => {
    if (!controls || mode !== 'play') {
      sim.keys.clear()
      sim.boost = false
      sim.joy.active = false
      sim.joy.x = sim.joy.y = 0
    }
  }, [controls, mode, sim])

  // pause rendering when the tab is hidden
  useEffect(() => {
    const on = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])

  // hide the controls hint after the first move
  const hintShown = mode === 'play' && hatched && introDone && !hintGone
  useEffect(() => {
    if (!hintShown) return
    try {
      localStorage.setItem(HINT_KEY, '1')
    } catch {
      // private mode: it just shows again next visit
    }
  }, [hintShown])
  useEffect(() => {
    if (hintGone || mode !== 'play' || !hatched) return
    const id = window.setInterval(() => {
      if (sim.everMoved) {
        setHintGone(true)
        window.clearInterval(id)
      }
    }, 300)
    return () => window.clearInterval(id)
  }, [hintGone, mode, hatched, sim])

  // drag to orbit, wheel to zoom, eyes follow the pointer
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    let drag: { id: number; x: number; y: number; lx: number; ly: number; moved: boolean } | null = null
    const downH = (e: PointerEvent) => {
      if (!(e.target instanceof HTMLCanvasElement)) return
      if (e.button > 0) return
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false }
    }
    const moveH = (e: PointerEvent) => {
      const b = el.getBoundingClientRect()
      if (b.width && b.height) {
        inputs.current.pointer.x = clamp(((e.clientX - b.left) / b.width) * 2 - 1, -1.6, 1.6)
        inputs.current.pointer.y = clamp(-(((e.clientY - b.top) / b.height) * 2 - 1), -1.6, 1.6)
      }
      if (!drag || e.pointerId !== drag.id) return
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > TAP) {
        drag.moved = true
        el.style.cursor = 'grabbing'
      }
      if (drag.moved && state.current.mode === 'play') {
        sim.userYaw -= (e.clientX - drag.lx) * 0.006
        sim.userPitch = clamp(sim.userPitch + (e.clientY - drag.ly) * 0.003, -0.35, 0.5)
        sim.userYaw = clamp(sim.userYaw, -Math.PI, Math.PI)
        sim.lastOrbit = performance.now() / 1000
      }
      drag.lx = e.clientX
      drag.ly = e.clientY
    }
    const upH = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) {
        drag = null
        el.style.cursor = ''
      }
    }
    const wheel = (e: WheelEvent) => {
      if (state.current.mode !== 'play') return
      e.preventDefault()
      sim.zoom = clamp(sim.zoom * (1 + clamp(e.deltaY, -100, 100) * 0.0015), 0.55, 1.6)
    }
    el.addEventListener('pointerdown', downH)
    window.addEventListener('pointermove', moveH, { passive: true })
    window.addEventListener('pointerup', upH)
    window.addEventListener('pointercancel', upH)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', downH)
      window.removeEventListener('pointermove', moveH)
      window.removeEventListener('pointerup', upH)
      window.removeEventListener('pointercancel', upH)
      el.removeEventListener('wheel', wheel)
    }
  }, [sim])

  const onPrompt = useCallback((z: ZoneId) => cbs.current.onInteract?.(z), [])
  const onZoneClick = useCallback(
    (z: ZoneId) => {
      const st = state.current
      if (st.mode !== 'play' || !st.hatched || !st.controls) return
      if (sim.zone === z) {
        cbs.current.onInteract?.(z)
        return
      }
      const [x, y] = STANDS[z]
      sim.target = { x, z: y, zone: z, travel: false, interact: true }
      sim.settle = null
      sim.everMoved = true
    },
    [sim],
  )

  const label = !shown
    ? 'A sunny scrap yard in a meadow, loading.'
    : !hatched
      ? 'A sunny scrap yard in a meadow. An egg sits on a nest in the middle, waiting to hatch.'
      : `A sunny scrap yard in a meadow where ${shown.name} the robot drives around. Places: ${ZONES.map((z) => ZONE_LABEL[z.id]).join(', ')}.${zone ? ` ${shown.name} is at the ${ZONE_LABEL[zone]}.` : ''}`

  const playing = mode === 'play' && hatched

  return (
    <div ref={wrap} className={`kb-world${className ? ` ${className}` : ''}`}>
      <style>{CSS}</style>
      <Canvas
        dpr={[1, 1.75]}
        // PCF: what three 0.187 already falls back to from R3F's default soft type (which it removed), minus the warning
        shadows="percentage"
        frameloop={hidden ? 'never' : 'always'}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 45, near: 0.1, far: 400, position: [18, 9, 18] }}
        aria-label={label}
        role="img"
        style={{ position: 'absolute', inset: 0 }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = 1.0
        }}
      >
        <fog attach="fog" args={[FOG_COLOR, 30, 92]} />
        <DevProbe />
        <Lights sh={sh} />
        {!introDone && <Diorama phase={introPhase} since={revealSince} rm={rm} />}
        <Reveal since={revealSince} delay={0} rm={rm}>
          <Yard />
        </Reveal>
        <Reveal since={revealSince} delay={0.18} rm={rm}>
          <Suspense fallback={null}>
            <Models />
            <Loaded onLoad={() => assetDone('models')} />
          </Suspense>
        </Reveal>
        <Reveal since={revealSince} delay={0.3} rm={rm}>
          <Zones
            active={zone}
            showPrompt={playing && controls}
            touch={touch}
            rm={rm}
            leaderboard={leaderboard}
            videoEl={videoEl}
            onPrompt={onPrompt}
            onZoneClick={onZoneClick}
          />
        </Reveal>
        <Reveal since={revealSince} delay={0.36} rm={rm}>
          <Trail rm={rm} />
        </Reveal>
        <Playground pet={sim} revealAt={revealSince} active={playActive} rm={rm} onReady={() => assetDone('letters')} />
        <GroundPicker sh={sh} />
        {shown && <Bot sh={sh} />}
        <Pickups sh={sh} />
        <Fx sh={sh} />
        <Feast run={feastRun} bot={botPos} fx={sh.fx} rm={rm} />
        <CameraRig sh={sh} />
      </Canvas>
      {playing && touch && controls && <Joystick sim={sim} />}
      {playing && introDone && (
        <div className={`kb-world-hint${touch ? ' touch' : ''}`} data-hide={hintGone} aria-hidden={hintGone}>
          {touch ? (
            <span>Drag the stick to drive. Tap the ground to go there.</span>
          ) : (
            <>
              <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>Drive</span>
              <span><kbd>Shift</kbd>Boost</span>
              <span><kbd>Space</kbd>Jump</span>
              <span><kbd>E</kbd>Use</span>
              <span>Drag to look</span>
            </>
          )}
          <button type="button" className="kb-world-hint-x" aria-label="Hide controls help" tabIndex={hintGone ? -1 : 0} onClick={() => setHintGone(true)}>
            ×
          </button>
        </div>
      )}
    </div>
  )
}
