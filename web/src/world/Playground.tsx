import { useEffect, useMemo, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { BRAND } from '../brand'
import { Merge } from './art'
import { popScale } from './Diorama'
import { glyphGeometry } from './glyphs'
import { BOT_R, OBSTACLES, PALETTE, YARD_R } from './layout'
import { loadFont, toonMat, toonMesh, toonify } from './toon'

/**
 * Pushable toys near spawn: the brand in giant letters, a few crates and two lanterns.
 * Tiny custom 2D physics on the ground plane (box footprint vs the bot's circle, impulse from the
 * bot's velocity, friction, spin, tip-over around the bottom edge). Bodies never stop the bot hard,
 * so the auto-drive routes stay open even if a toy ends up in the way.
 */

/** What the playground needs from the driving bot. The World's sim object fits this shape. */
export interface PetBody {
  x: number
  z: number
  speed: number
  heading: number
  /** Set while the bot drives itself somewhere; toys then give way fully so they can't block a route. */
  target: unknown
}

type Kind = 'letter' | 'crate' | 'lantern'
interface Body {
  kind: Kind
  x: number
  z: number
  vx: number
  vz: number
  yaw: number
  w: number
  hx: number // half extents of the upright footprint (local x / z)
  hz: number
  h: number // height
  mass: number
  tip: boolean
  tilt: number
  tiltV: number
  side: 1 | -1 // tips towards local +z or -z
  delay: number // reveal stagger
  idx: number // letter index or instance index
}

// ---------- layout (kept off the bot's straight auto-drive lanes and the drawn paths) ----------
const LETTER_H = 1.22
const LETTER_D = 0.55
/**
 * The word runs parallel to the Charge -> Live drive line, ~1.9 units beyond it, so none of the
 * straight stand-to-stand runs (or spawn -> any stand) cross it. Its front faces spawn.
 */
const WORD_C: [number, number] = [5.2, -8.62]
const WORD_YAW = -0.622 // local +x along (0.813, 0.583)
const CRATES: [number, number, number][] = [
  [-3.6, -9.4, 0.3],
  [-4.8, -9.0, -0.25],
  [-4.15, -8.55, 0.7], // stacked look: nudged into the pair
  [10.7, -7.5, 0.5],
]
const LANTERNS: [number, number][] = [
  [2.7, -12.5],
  [11.8, -6.5],
]
const CRATE_S = 1.0

const _m = new THREE.Matrix4()
const _r = new THREE.Matrix4()
const _t = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _ax = new THREE.Vector3()
const _o = new THREE.Matrix4()

function lanternGeo() {
  const m = new Merge()
  m.cyl(PALETTE.woodDark, [0, 0.08, 0], 0.32, 0.16, [0, 0, 0], 10)
  m.cyl(PALETTE.wood, [0, 0.62, 0], 0.09, 1.0, [0, 0, 0], 8)
  m.cyl(PALETTE.woodDark, [0, 1.16, 0], 0.3, 0.08, [0, 0, 0], 10)
  m.cyl('#ffe9a8', [0, 1.38, 0], 0.24, 0.36, [0, 0, 0], 10)
  m.cyl(PALETTE.tomato, [0, 1.6, 0], 0.32, 0.1, [0, 0, 0], 10)
  m.cyl(PALETTE.tomato, [0, 1.7, 0], 0.12, 0.12, [0, 0, 0], 8)
  return m.build()!
}
function crateGeo() {
  const m = new Merge()
  const s = CRATE_S
  m.box(PALETTE.wood, [0, s / 2, 0], [s, s, s])
  // darker frame planks on every side
  const f = 0.12
  const o = s / 2 + 0.012
  for (const [x, z] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) m.box(PALETTE.woodDark, [x * (s / 2 - f / 2 + 0.012), s / 2, z * (s / 2 - f / 2 + 0.012)], [f, s + 0.02, f])
  for (const y of [f / 2, s - f / 2]) {
    m.box(PALETTE.woodDark, [0, y, o], [s, f, 0.03])
    m.box(PALETTE.woodDark, [0, y, -o], [s, f, 0.03])
    m.box(PALETTE.woodDark, [o, y, 0], [0.03, f, s])
    m.box(PALETTE.woodDark, [-o, y, 0], [0.03, f, s])
  }
  m.box(PALETTE.woodDark, [0, s / 2, o], [s * 1.2, f, 0.03], [0, 0, Math.PI / 4])
  m.box(PALETTE.woodDark, [0, s / 2, -o], [s * 1.2, f, 0.03], [0, 0, -Math.PI / 4])
  return m.build()!
}

/** Body transform: spin, then tip around the bottom edge it falls over, then place. Optional pop scale. */
function bodyMatrix(b: Body, scale: number, out: THREE.Matrix4) {
  // edge to tip around, in world space
  const lz = b.side * b.hz
  const ex = Math.sin(b.yaw) * lz
  const ez = Math.cos(b.yaw) * lz
  out.makeRotationY(b.yaw)
  if (b.tilt > 1e-4) {
    _ax.set(Math.cos(b.yaw) * b.side, 0, -Math.sin(b.yaw) * b.side) // local +x times side: tips the top towards side * local z
    _r.makeRotationFromQuaternion(_q.setFromAxisAngle(_ax, b.tilt))
    _t.makeTranslation(-ex, 0, -ez)
    out.premultiply(_t).premultiply(_r)
    _t.makeTranslation(ex, 0, ez)
    out.premultiply(_t)
  }
  if (scale !== 1) out.premultiply(_m.makeScale(scale, scale, scale))
  _t.makeTranslation(b.x, 0, b.z)
  out.premultiply(_t)
  return out
}

/** Ground footprint right now: centre, local axes and half extents (it grows along the fall direction). */
function footprint(b: Body) {
  const c = Math.sin(b.tilt)
  const lzOff = b.side * (b.hz + b.h / 2) * c
  const ux = Math.cos(b.yaw)
  const uz = -Math.sin(b.yaw)
  const fx = Math.sin(b.yaw)
  const fz = Math.cos(b.yaw)
  return {
    cx: b.x + fx * lzOff,
    cz: b.z + fz * lzOff,
    ux, uz, fx, fz,
    hx: b.hx,
    hz: b.hz + (b.h / 2 - b.hz) * c,
  }
}


export interface PlaygroundProps {
  pet: PetBody
  /** Seconds since the reveal started (null = not started; the toys stay hidden). Infinity = fully shown. */
  revealAt: () => number | null
  /** The bot is driving (play mode, hatched). Otherwise toys only settle. */
  active: () => boolean
  rm: boolean
  onReady?: () => void
}

export default function Playground({ pet, revealAt, active, rm, onReady }: PlaygroundProps) {
  const [fontReady, setFontReady] = useState(false)
  useEffect(() => {
    let live = true
    void loadFont().then(() => live && setFontReady(true))
    return () => {
      live = false
    }
  }, [])

  // letters (one mesh each; they move on their own)
  const letters = useMemo(() => {
    if (!fontReady) return null
    const chars = BRAND.toUpperCase().split('')
    const out: { mesh: THREE.Mesh; w: number; ch: string }[] = []
    const mat = toonMat({ color: PALETTE.cream })
    for (const ch of chars) {
      if (ch === ' ') {
        out.push({ mesh: new THREE.Mesh(), w: 0.5, ch })
        continue
      }
      const gg = glyphGeometry(ch, LETTER_H, LETTER_D)
      if (!gg) continue
      const mesh = toonMesh(gg.geo, { color: PALETTE.cream, outline: 0.03 })
      ;(mesh.material as THREE.Material).dispose()
      mesh.material = mat
      mesh.castShadow = true
      mesh.matrixAutoUpdate = false
      mesh.raycast = () => {}
      out.push({ mesh, w: gg.width, ch })
    }
    return out
  }, [fontReady])

  const crates = useMemo(() => {
    const im = new THREE.InstancedMesh(crateGeo(), toonMat({ vertexColors: true }), CRATES.length)
    im.castShadow = true
    im.frustumCulled = false
    im.raycast = () => {}
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    toonify(im, { outline: 0.03, minSize: 0 })
    return im
  }, [])
  const lanterns = useMemo(() => {
    const im = new THREE.InstancedMesh(lanternGeo(), toonMat({ vertexColors: true, emissive: '#3a2400' }), LANTERNS.length)
    im.castShadow = true
    im.frustumCulled = false
    im.raycast = () => {}
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    toonify(im, { outline: 0.025, minSize: 0 })
    return im
  }, [])

  const bodies = useMemo(() => {
    const list: Body[] = []
    const base = (kind: Kind, x: number, z: number, yaw: number, hx: number, hz: number, h: number, mass: number, tip: boolean, idx: number): Body => ({
      kind, x, z, vx: 0, vz: 0, yaw, w: 0, hx, hz, h, mass, tip, tilt: 0, tiltV: 0, side: 1, delay: 0, idx,
    })
    if (letters) {
      const gap = 0.16
      const total = letters.reduce((a, l) => a + l.w, 0) + gap * (letters.length - 1)
      const ax = Math.cos(WORD_YAW)
      const az = -Math.sin(WORD_YAW)
      let u = -total / 2
      letters.forEach((l, i) => {
        const along = u + l.w / 2
        u += l.w + gap
        if (l.ch === ' ') return
        // a slight bow so the ends turn in towards the viewer
        const n = along / (total / 2)
        const bow = n * n * 0.35
        const x = WORD_C[0] + ax * along + Math.sin(WORD_YAW) * bow
        const z = WORD_C[1] + az * along + Math.cos(WORD_YAW) * bow
        list.push(base('letter', x, z, WORD_YAW - n * 0.1, l.w / 2, LETTER_D / 2 + 0.04, LETTER_H, 1.6, true, i))
      })
    }
    CRATES.forEach(([x, z, yaw], i) => list.push(base('crate', x, z, yaw, CRATE_S / 2, CRATE_S / 2, CRATE_S, 1.3, false, i)))
    LANTERNS.forEach(([x, z], i) => list.push(base('lantern', x, z, 0, 0.3, 0.3, 1.75, 0.7, true, i)))
    // reveal stagger: nearest to spawn first
    const far = Math.max(...list.map((b) => Math.hypot(b.x, b.z)))
    for (const b of list) b.delay = 0.12 + (Math.hypot(b.x, b.z) / far) * 0.45
    return list
  }, [letters])

  useEffect(() => {
    if (!letters) return
    onReady?.()
    return () => {
      for (const l of letters) {
        l.mesh.geometry.dispose()
        ;(l.mesh.material as THREE.Material).dispose()
      }
    }
  }, [letters]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      crates.geometry.dispose()
      lanterns.geometry.dispose()
    },
    [crates, lanterns],
  )

  useFrame((_, delta) => {
    const dt = Math.min(delta, 1 / 30)
    const go = active()
    const vpx = Math.sin(pet.heading) * pet.speed
    const vpz = Math.cos(pet.heading) * pet.speed
    const MP = 3

    for (const b of bodies) {
      // ---- bot contact: box footprint vs circle ----
      if (go) {
        const f = footprint(b)
        const rx = pet.x - f.cx
        const rz = pet.z - f.cz
        const lx = THREE.MathUtils.clamp(rx * f.ux + rz * f.uz, -f.hx, f.hx)
        const lz = THREE.MathUtils.clamp(rx * f.fx + rz * f.fz, -f.hz, f.hz)
        const px = f.cx + f.ux * lx + f.fx * lz
        const pz = f.cz + f.uz * lx + f.fz * lz
        let nx = pet.x - px
        let nz = pet.z - pz
        let d = Math.hypot(nx, nz)
        if (d < BOT_R) {
          if (d < 1e-4) {
            nx = rx
            nz = rz
            d = Math.hypot(nx, nz) || 1
          }
          nx /= d
          nz /= d
          const pen = BOT_R - Math.min(d, BOT_R)
          const share = pet.target ? 1 : MP / (MP + b.mass)
          b.x -= nx * pen * share
          b.z -= nz * pen * share
          pet.x += nx * pen * (1 - share)
          pet.z += nz * pen * (1 - share)
          const vn = (vpx - b.vx) * -nx + (vpz - b.vz) * -nz // closing speed
          if (vn > 0) {
            const J = vn * 1.25 * share
            const jx = -nx * J
            const jz = -nz * J
            b.vx += jx
            b.vz += jz
            const ox = px - b.x
            const oz = pz - b.z
            b.w += ((oz * jx - ox * jz) * 0.9) / b.mass
            if (!pet.target) pet.speed *= 1 - 0.12 * (b.mass / (MP + b.mass))
            if (b.tip && b.tilt < 0.05 && vn > 1.1) {
              if (b.kind === 'lantern') {
                b.yaw = Math.atan2(jx, jz)
                b.side = 1
                b.tiltV += vn * 1.0
              } else {
                const along = jx * f.fx + jz * f.fz
                if (Math.abs(along) > 0.35 * J) {
                  b.side = along > 0 ? 1 : -1
                  b.tiltV += vn * 0.95
                }
              }
            }
          }
        }
      }

      // ---- integrate ----
      b.x += b.vx * dt
      b.z += b.vz * dt
      b.yaw += b.w * dt
      const fric = b.tilt > 0.6 ? 5 : 3.2
      const k = Math.exp(-fric * dt)
      b.vx *= k
      b.vz *= k
      b.w *= Math.exp(-4.5 * dt)
      if (Math.hypot(b.vx, b.vz) < 0.02) b.vx = b.vz = 0

      // tip: past the balance point gravity pulls it down, before it it rocks back
      if (b.tip && (b.tilt > 0 || b.tiltV !== 0)) {
        const crit = Math.atan2(b.hz * 2, b.h)
        b.tiltV += (b.tilt > crit ? 16 : -12) * dt
        b.tilt += b.tiltV * dt
        if (b.tilt >= Math.PI / 2) {
          b.tilt = Math.PI / 2
          b.tiltV = Math.abs(b.tiltV) > 1.2 ? -b.tiltV * 0.22 : 0
        } else if (b.tilt <= 0) {
          b.tilt = 0
          b.tiltV = Math.abs(b.tiltV) > 0.6 ? -b.tiltV * 0.3 : 0
        }
      }
    }

    // ---- body vs body (circle approx), static obstacles, yard edge ----
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]
      const fa = footprint(a)
      const ra = (fa.hx + fa.hz) / 2
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]
        const fb = footprint(b)
        const rb = (fb.hx + fb.hz) / 2
        const dx = fb.cx - fa.cx
        const dz = fb.cz - fa.cz
        const d = Math.hypot(dx, dz)
        const m = ra + rb
        if (d >= m || d < 1e-4) continue
        const nx = dx / d
        const nz = dz / d
        const pen = m - d
        const sa = b.mass / (a.mass + b.mass)
        a.x -= nx * pen * sa
        a.z -= nz * pen * sa
        b.x += nx * pen * (1 - sa)
        b.z += nz * pen * (1 - sa)
        const vn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz
        if (vn < 0) {
          const J = (-vn * 1.2) / (1 / a.mass + 1 / b.mass)
          a.vx -= (nx * J) / a.mass
          a.vz -= (nz * J) / a.mass
          b.vx += (nx * J) / b.mass
          b.vz += (nz * J) / b.mass
        }
      }
      const r = ra
      for (const o of OBSTACLES) {
        const dx = fa.cx - o.x
        const dz = fa.cz - o.z
        const d = Math.hypot(dx, dz)
        const m = o.r + r
        if (d >= m || d < 1e-4) continue
        const nx = dx / d
        const nz = dz / d
        a.x += nx * (m - d)
        a.z += nz * (m - d)
        const vn = a.vx * nx + a.vz * nz
        if (vn < 0) {
          a.vx -= nx * vn * 1.4
          a.vz -= nz * vn * 1.4
        }
      }
      const rr = Math.hypot(fa.cx, fa.cz)
      if (rr > YARD_R - r) {
        const k = (YARD_R - r) / rr
        a.x -= fa.cx * (1 - k)
        a.z -= fa.cz * (1 - k)
        a.vx *= -0.3
        a.vz *= -0.3
      }
    }

    // ---- draw ----
    const since = revealAt()
    let crateDirty = false
    let lanternDirty = false
    for (const b of bodies) {
      const t = since === null ? -1 : since - b.delay
      const s = since === null ? 0 : !Number.isFinite(since) || rm ? 1 : popScale(t)
      if (b.kind === 'letter') {
        const l = letters?.[b.idx]
        if (!l) continue
        l.mesh.visible = s > 0.001
        bodyMatrix(b, Math.max(s, 0.001), l.mesh.matrix)
        l.mesh.matrixWorldNeedsUpdate = true
      } else if (b.kind === 'crate') {
        crates.setMatrixAt(b.idx, bodyMatrix(b, Math.max(s, 0.0001), _o))
        crateDirty = true
      } else {
        lanterns.setMatrixAt(b.idx, bodyMatrix(b, Math.max(s, 0.0001), _o))
        lanternDirty = true
      }
    }
    if (crateDirty) crates.instanceMatrix.needsUpdate = true
    if (lanternDirty) lanterns.instanceMatrix.needsUpdate = true
  })

  return (
    <group name="playground">
      {letters?.map((l, i) => (l.ch === ' ' ? null : <primitive key={i} object={l.mesh} />))}
      <primitive object={crates} />
      <primitive object={lanterns} />
    </group>
  )
}
