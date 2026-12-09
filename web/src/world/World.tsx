import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Environment, Html, Lightformer } from '@react-three/drei'
import * as THREE from 'three'
import type { PetView } from '@shared/types'
import Robot, { type RobotInputs } from '../pet/Robot'
import { ParticlePool, clamp, damp, wrapPi } from '../pet/kit'
import { makeBlobTexture, rng } from './art'
import {
  BOT_R, FACE, LAMPS, NEST_R, OBSTACLES, PALETTE, STANDS, YARD_R, ZONES, ZONE_BY_ID, ZONE_ENTER, ZONE_EXIT, isFreeSpot,
} from './layout'
import Models, { OCCLUDERS } from './Models'
import type { PickupKind, WorldProps, ZoneId } from './types'
import { ZONE_LABEL } from './types'
import Yard, { FOG_COLOR, SCREEN } from './Yard'
import Zones from './Zones'

// ---------- tuning ----------
const MAX_V = 5.2
const BOOST_V = 8.6
const REV_V = 2.6
const TURN = 2.7
const TAP = 6 // px a click may move and still count as a click

const GENERIC: PetView = {
  id: 0, name: 'Kabaadi', owner: '', stage: 'bot', expression: 'happy', stats: { belly: 80, battery: 80, mood: 80 }, parts: [],
  personality: { archetype: '', line: '' }, meals: { total: 0, recent: [] }, hatchedAt: null, ageHours: 0,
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
  for (const o of OBSTACLES) {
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
  const r = Math.hypot(s.x, s.z)
  if (r > YARD_R) {
    s.x *= YARD_R / r
    s.z *= YARD_R / r
    hit = true
  }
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
}

interface Shared {
  sim: Sim
  inputs: React.MutableRefObject<RobotInputs>
  cbs: React.MutableRefObject<Cbs>
  state: React.MutableRefObject<{ mode: 'landing' | 'play'; hatched: boolean; controls: boolean; rm: boolean; egg: boolean }>
  setZone: (z: ZoneId | null) => void
  fx: ParticlePool
}

// ---------- the driving bot ----------
function Bot({ sh }: { sh: Shared }) {
  const root = useRef<THREE.Group>(null!)
  const lean = useRef<THREE.Group>(null!)
  const light = useRef<THREE.PointLight>(null!)
  const blob = useMemo(makeBlobTexture, [])
  const dustT = useRef(0)
  const prevSpeed = useRef(0)

  useFrame((state, delta) => {
    const dt = Math.min(delta, 1 / 20)
    const s = sh.sim
    const st = sh.state.current
    const cb = sh.cbs.current
    const drive = st.mode === 'play' && st.hatched
    const ok = drive && st.controls
    const maxV = s.boost ? BOOST_V : MAX_V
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
    s.y = damp(s.y, onNest, 10, dt)
    const t = state.clock.elapsedTime
    const sp = Math.abs(s.speed)
    const bob = sp > 0.3 && !st.rm ? Math.abs(Math.sin(t * (8 + sp * 1.5))) * 0.025 * Math.min(sp / 3, 1) : 0
    root.current.position.set(s.x, s.y + bob, s.z)
    root.current.rotation.y = s.heading
    const nod = Math.sin(s.nod * Math.PI * 2) * s.nod * 0.12
    lean.current.rotation.x = clamp(s.speed * 0.018 + s.accel * 0.012, -0.16, 0.2) + nod
    lean.current.rotation.z = clamp(-s.turnVel * s.speed * 0.025, -0.14, 0.14)
    light.current.position.set(s.x - Math.sin(s.heading) * 1.2, 3.4, s.z - Math.cos(s.heading) * 1.2 + 0.4)

    // dust behind the wheels
    if (sp > 1.6 && !st.rm) {
      dustT.current -= dt
      if (dustT.current <= 0) {
        dustT.current = 0.05
        for (const side of [-1, 1]) {
          const bx = s.x - Math.sin(s.heading) * 0.5 + Math.cos(s.heading) * 0.4 * side
          const bz = s.z - Math.cos(s.heading) * 0.5 - Math.sin(s.heading) * 0.4 * side
          sh.fx.spawn({ at: new THREE.Vector3(bx, 0.1, bz), spread: 0.15, vel: new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.5 + Math.random() * 0.4, (Math.random() - 0.5) * 0.4), color: '#4a3f35', life: 0.7, size: 0.07 + Math.random() * 0.05 })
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
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
          <planeGeometry args={[2.1, 2.1]} />
          <meshBasicMaterial map={blob} transparent depthWrite={false} color="#000" opacity={0.85} />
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
      <pointLight ref={light} color="#ffd2a6" intensity={14} distance={9} decay={2} />
    </group>
  )
}

// ---------- camera ----------
function CameraRig({ sh }: { sh: Shared }) {
  const { camera, size } = useThree()
  const look = useRef(new THREE.Vector3(0, 1.5, 0))
  const want = useMemo(() => new THREE.Vector3(), [])
  const wantLook = useMemo(() => new THREE.Vector3(), [])
  const first = useRef(true)
  const ang = useRef(0.6)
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
      const r = (22 + 3.5 * Math.sin(a * 1.7)) * Math.min(fit, 1.3)
      want.set(Math.sin(a) * r, 8.5 + 2.4 * Math.sin(a * 1.3 + 1), Math.cos(a) * r)
      wantLook.set(s.x, 1.6, s.z)
      if (aspect > 1.15) {
        // keep the bot right of centre so the left half stays calm for the login card
        const fx = wantLook.x - want.x
        const fz = wantLook.z - want.z
        const l = Math.hypot(fx, fz) || 1
        const off = 4.2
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
    }
    if (first.current) {
      camera.position.copy(want)
      look.current.copy(wantLook)
      first.current = false
    }
    const k = 1 - Math.exp(-rate * dt)
    camera.position.lerp(want, k)
    look.current.lerp(wantLook, 1 - Math.exp(-(rate + 2) * dt))
    camera.lookAt(look.current)

    // fade lamps / cans that sit between the camera and the bot
    const cx = camera.position.x
    const cz = camera.position.z
    const vx = s.x - cx
    const vz = s.z - cz
    const vl = vx * vx + vz * vz || 1
    for (const o of OCCLUDERS) {
      const t = ((o.x - cx) * vx + (o.z - cz) * vz) / vl
      let block = false
      if (t > 0 && t < 1 && st.mode === 'play') {
        const px = cx + vx * t - o.x
        const pz = cz + vz * t - o.z
        block = Math.hypot(px, pz) < o.r + 0.9
      }
      const k = damp(o.k, block ? 0.15 : 1, 8, dt)
      if (Math.abs(k - o.k) < 1e-4 && (k === 1 || k === 0.15)) continue
      o.k = Math.abs(k - (block ? 0.15 : 1)) < 0.01 ? (block ? 0.15 : 1) : k
      for (const m of o.mats) {
        const base = (m.userData.baseOpacity as number) ?? 1
        const wasT = m.userData.baseTransparent as boolean
        const tr = wasT || o.k < 0.999
        if (m.transparent !== tr) {
          m.transparent = tr
          m.depthWrite = !tr || wasT ? m.depthWrite : false
          if (!tr) m.depthWrite = true
          m.needsUpdate = true
        }
        m.opacity = base * o.k
      }
    }
  })
  return null
}

// ---------- scrap pickups ----------
const PICK_COLOR: Record<PickupKind, string> = { bolt: PALETTE.amber, cell: PALETTE.cyan, gear: PALETTE.pink }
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

function makeBeamTexture() {
  const c = document.createElement('canvas')
  c.width = 4
  c.height = 64
  const g = c.getContext('2d')!
  const gr = g.createLinearGradient(0, 0, 0, 64)
  gr.addColorStop(0, 'rgba(255,255,255,0)')
  gr.addColorStop(1, 'rgba(255,255,255,0.9)')
  g.fillStyle = gr
  g.fillRect(0, 0, 4, 64)
  const t = new THREE.CanvasTexture(c)
  return t
}

interface Pick { kind: PickupKind; x: number; z: number; alive: boolean; respawnAt: number; born: number }
interface Floater { id: number; x: number; z: number; text: string; color: string }

function Pickups({ sh }: { sh: Shared }) {
  const geos = useMemo(pickupGeos, [])
  const beamTex = useMemo(makeBeamTexture, [])
  const mats = useMemo(
    () => Object.fromEntries(PICK_KINDS.map((k) => [k, new THREE.MeshStandardMaterial({ color: PICK_COLOR[k], emissive: PICK_COLOR[k], emissiveIntensity: 1.4, metalness: 0.6, roughness: 0.3, toneMapped: false })])) as Record<PickupKind, THREE.MeshStandardMaterial>,
    [],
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
      if (!st.hatched) {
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
      core.position.y = 1.0 + Math.sin(t * 2.2 + i) * (st.rm ? 0.04 : 0.15)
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
          <mesh geometry={geos[p.kind]} material={mats[p.kind]} />
          <mesh position={[0, 1.6, 0]} renderOrder={6}>
            <cylinderGeometry args={[0.06, 0.3, 3.2, 12, 1, true]} />
            <meshBasicMaterial map={beamTex} color={PICK_COLOR[p.kind]} transparent opacity={0.32} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}>
            <ringGeometry args={[0.45, 0.6, 28]} />
            <meshBasicMaterial color={PICK_COLOR[p.kind]} transparent opacity={0.6} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </group>
      ))}
      {floaters.map((f) => (
        <Html key={f.id} position={[f.x, 2.4, f.z]} center zIndexRange={[25, 0]} style={{ pointerEvents: 'none' }}>
          <div className="kb-world-float" style={{ color: f.color }}>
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
      <meshBasicMaterial ref={mat} color={PALETTE.amber} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </mesh>
  )
}

function Lights() {
  return (
    <>
      <hemisphereLight args={['#5a6a8c', '#22170f', 0.75]} />
      <directionalLight position={[-40, 50, -60]} intensity={0.9} color="#9fb6ff" />
      <directionalLight position={[30, 18, 40]} intensity={0.55} color="#ffb47a" />
      {LAMPS.map(([x, z], i) => (
        <pointLight key={i} position={[x, 7.6, z]} color={PALETTE.sodium} intensity={55} distance={15} decay={2} />
      ))}
      <pointLight position={[SCREEN.center[0], 4, SCREEN.center[2] + 3]} color={PALETTE.orange} intensity={40} distance={14} decay={2} />
      <pointLight position={[STANDS.charge[0], 2.5, STANDS.charge[1]]} color={PALETTE.cyan} intensity={18} distance={8} decay={2} />
      <pointLight position={[ZONE_BY_ID.play.pos[0], 3, ZONE_BY_ID.play.pos[1]]} color={PALETTE.pink} intensity={20} distance={9} decay={2} />
      <pointLight position={[0, 6, 0]} color={PALETTE.amber} intensity={30} distance={10} decay={2} />
      <Environment resolution={64} frames={1} environmentIntensity={0.5}>
        <Lightformer form="rect" intensity={1.6} color="#ffd9b3" position={[-3, 4, 4]} scale={[5, 3, 1]} target={[0, 1, 0]} />
        <Lightformer form="rect" intensity={1.4} color="#7fe0ff" position={[4, 2, -3]} scale={[3, 4, 1]} target={[0, 1, 0]} />
        <Lightformer form="ring" intensity={1} color="#ff7a1a" position={[0, 6, -3]} scale={3} target={[0, 0, 0]} />
        <Lightformer form="rect" intensity={0.4} color="#2a2018" position={[0, -2, 0]} scale={[10, 10, 1]} rotation-x={Math.PI / 2} />
      </Environment>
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
      <planeGeometry args={[46, 46]} />
      <meshBasicMaterial visible={false} />
    </mesh>
  )
}

function DevProbe() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __worldGL?: THREE.WebGLRenderer; __worldScene?: THREE.Scene; __THREE?: typeof THREE }
    w.__worldGL = gl
    w.__worldScene = scene
    w.__THREE = THREE
  }, [gl, scene])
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

const CSS = `
.kb-world { position: relative; width: 100%; height: 100%; overflow: hidden; background: ${PALETTE.bg}; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; }
.kb-world canvas { display: block; }
.kb-world-prompt { pointer-events: auto; display: inline-flex; align-items: center; gap: 10px; min-height: 40px; padding: 0 8px 0 16px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--zc) 55%, transparent); background: rgba(15,14,12,0.82); color: #f6efe4; font: 600 14px/1 "SF Pro Display", Inter, system-ui, -apple-system, sans-serif; letter-spacing: -0.005em; white-space: nowrap; cursor: pointer; box-shadow: 0 0 0 4px color-mix(in srgb, var(--zc) 14%, transparent), 0 8px 24px rgba(0,0,0,0.45); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); animation: kbw-in 220ms cubic-bezier(.2,.8,.2,1); transition: transform 120ms ease, background 120ms ease; }
.kb-world-prompt:hover { background: rgba(28,25,22,0.9); }
.kb-world-prompt:active { transform: scale(0.96); }
.kb-world-prompt:focus-visible { outline: 2px solid var(--zc); outline-offset: 3px; }
.kb-world-prompt kbd { display: inline-grid; place-items: center; min-width: 26px; height: 26px; border-radius: 8px; background: var(--zc); color: #120d08; font: 700 12px/1 ui-monospace, "SF Mono", "JetBrains Mono", monospace; }
.kb-world-prompt span:only-child { padding-right: 8px; }
.kb-world-float { font: 700 15px/1 "SF Pro Display", Inter, system-ui, sans-serif; letter-spacing: 0.02em; text-shadow: 0 0 12px currentColor, 0 2px 6px rgba(0,0,0,0.7); white-space: nowrap; animation: kbw-float 1.3s cubic-bezier(.2,.8,.2,1) forwards; }
.kb-world-joy { position: absolute; left: calc(20px + env(safe-area-inset-left)); bottom: calc(28px + env(safe-area-inset-bottom)); width: 116px; height: 116px; border-radius: 50%; background: radial-gradient(circle, rgba(15,14,12,0.35), rgba(15,14,12,0.6)); border: 1px solid rgba(255,255,255,0.14); touch-action: none; z-index: 5; display: grid; place-items: center; }
.kb-world-knob { width: 48px; height: 48px; border-radius: 50%; background: rgba(255,122,26,0.9); box-shadow: 0 0 18px rgba(255,122,26,0.55); transition: transform 60ms linear; pointer-events: none; }
.kb-world-hint { position: absolute; left: calc(20px + env(safe-area-inset-left)); bottom: calc(24px + env(safe-area-inset-bottom)); z-index: 5; display: flex; flex-wrap: wrap; gap: 6px 14px; max-width: min(520px, calc(100% - 40px)); padding: 10px 14px; border-radius: 12px; background: rgba(15,14,12,0.72); border: 1px solid rgba(255,255,255,0.1); color: rgba(246,239,228,0.82); font: 500 12px/1.4 "SF Pro Display", Inter, system-ui, sans-serif; backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); pointer-events: none; transition: opacity 400ms ease, transform 400ms ease; }
.kb-world-hint[data-hide="true"] { opacity: 0; transform: translateY(6px); }
.kb-world-hint kbd { display: inline-block; min-width: 18px; padding: 2px 5px; margin-right: 4px; border-radius: 5px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.06); color: #fff4e6; font: 600 11px/1.2 ui-monospace, "SF Mono", monospace; text-align: center; }
.kb-world-hint.touch { bottom: calc(160px + env(safe-area-inset-bottom)); }
@keyframes kbw-in { from { opacity: 0; transform: translateY(6px) scale(0.96); } }
@keyframes kbw-float { 0% { opacity: 0; transform: translateY(8px) scale(0.9); } 15% { opacity: 1; transform: translateY(0) scale(1.05); } 100% { opacity: 0; transform: translateY(-46px) scale(1); } }
@media (prefers-reduced-motion: reduce) { .kb-world-prompt, .kb-world-float { animation-duration: 1ms; } }
`

export default function World(props: WorldProps) {
  const {
    mode, pet, emote, levelRef, listening = false, leaderboard, videoEl, travel, onArrive, onZoneChange, onInteract, onPoke, onPickup,
    controlsEnabled = true, className,
  } = props
  const rm = useMedia('(prefers-reduced-motion: reduce)')
  const touch = useMedia('(pointer: coarse)')
  const [zone, setZone] = useState<ZoneId | null>(null)
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden)
  const [hintGone, setHintGone] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)

  const shown = pet ?? (mode === 'landing' ? GENERIC : null)
  const hatched = !!shown && shown.stage !== 'egg'

  const inputs = useRef<RobotInputs>({ pet: shown, emote, levelRef, listening, reducedMotion: rm, hovered: false, dragYaw: 0, pokeAt: 0, pointer: { x: 0, y: 0 } })
  inputs.current.pet = shown
  inputs.current.emote = emote
  inputs.current.levelRef = levelRef
  inputs.current.listening = listening
  inputs.current.reducedMotion = rm

  const cbs = useRef<Cbs>({})
  cbs.current = { onArrive, onZoneChange, onInteract, onPoke, onPickup }
  const state = useRef({ mode, hatched, controls: controlsEnabled, rm, egg: !!shown && !hatched })
  state.current = { mode, hatched, controls: controlsEnabled, rm, egg: !!shown && !hatched }

  const sh = useMemo<Shared>(() => {
    const sim: Sim = {
      x: 0, z: 0, y: 0, heading: Math.PI, speed: 0, turnVel: 0, accel: 0, nod: 0, keys: new Set(), boost: false,
      joy: { active: false, x: 0, y: 0, refYaw: 0 }, target: null, settle: null, zone: null, camYaw: Math.PI, userYaw: 0, userPitch: 0,
      zoom: 1, lastOrbit: -10, hatchAt: -10, marker: null, everMoved: false, idle: 1,
    }
    return { sim, inputs, cbs, state, setZone, fx: new ParticlePool(new THREE.IcosahedronGeometry(1, 0), 160) }
  }, [])
  const sim = sh.sim

  // emote hooks: hatch push-in
  useEffect(() => {
    if (emote?.kind === 'hatch') sim.hatchAt = performance.now() / 1000
  }, [emote?.at, emote?.kind, sim])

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

  // keyboard
  useEffect(() => {
    const DRIVE = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
    const down = (e: KeyboardEvent) => {
      const st = state.current
      if (!st.controls || st.mode !== 'play' || isTyping(document.activeElement) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') sim.boost = true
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
    if (!controlsEnabled || mode !== 'play') {
      sim.keys.clear()
      sim.boost = false
      sim.joy.active = false
      sim.joy.x = sim.joy.y = 0
    }
  }, [controlsEnabled, mode, sim])

  // pause rendering when the tab is hidden
  useEffect(() => {
    const on = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])

  // hide the controls hint after the first move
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
    ? 'A night scrapyard, loading.'
    : !hatched
      ? 'A night scrapyard. An egg glows on a nest in the middle, waiting to hatch.'
      : `A night scrapyard where ${shown.name} the robot drives around. Places: ${ZONES.map((z) => ZONE_LABEL[z.id]).join(', ')}.${zone ? ` ${shown.name} is at the ${ZONE_LABEL[zone]}.` : ''}`

  const playing = mode === 'play' && hatched

  return (
    <div ref={wrap} className={`kb-world${className ? ` ${className}` : ''}`}>
      <style>{CSS}</style>
      <Canvas
        dpr={[1, 1.75]}
        frameloop={hidden ? 'never' : 'always'}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 45, near: 0.1, far: 400, position: [18, 9, 18] }}
        aria-label={label}
        role="img"
        style={{ position: 'absolute', inset: 0 }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = 1.05
        }}
      >
        <fog attach="fog" args={[FOG_COLOR, 26, 95]} />
        <DevProbe />
        <Lights />
        <Yard />
        <Suspense fallback={null}>
          <Models />
        </Suspense>
        <Zones
          active={zone}
          showPrompt={playing && controlsEnabled}
          touch={touch}
          rm={rm}
          leaderboard={leaderboard}
          videoEl={videoEl}
          onPrompt={onPrompt}
          onZoneClick={onZoneClick}
        />
        <GroundPicker sh={sh} />
        {shown && <Bot sh={sh} />}
        <Pickups sh={sh} />
        <Fx sh={sh} />
        <CameraRig sh={sh} />
      </Canvas>
      {playing && touch && controlsEnabled && <Joystick sim={sim} />}
      {playing && (
        <div className={`kb-world-hint${touch ? ' touch' : ''}`} data-hide={hintGone} aria-hidden={hintGone}>
          {touch ? (
            <span>Drag the stick to drive. Tap the ground to go there.</span>
          ) : (
            <>
              <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>drive</span>
              <span><kbd>Shift</kbd>boost</span>
              <span><kbd>E</kbd>use</span>
              <span>Drag to look, scroll to zoom</span>
            </>
          )}
        </div>
      )}
    </div>
  )
}
