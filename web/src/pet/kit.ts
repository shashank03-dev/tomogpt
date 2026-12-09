import * as THREE from 'three'

// ---------- math ----------
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3)
export const easeInOutCubic = (t: number) => {
  const x = clamp(t, 0, 1)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}
export const wrapPi = (a: number) => {
  const t = (a + Math.PI) % (Math.PI * 2)
  return (t < 0 ? t + Math.PI * 2 : t) - Math.PI
}
export const damp = THREE.MathUtils.damp

/** Damped spring that keeps its velocity when the target changes (interruptible). */
export class Spring {
  x: number
  v = 0
  k: number
  c: number
  constructor(x = 0, k = 170, c = 26) {
    this.x = x
    this.k = k
    this.c = c
  }
  step(target: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt / (1 / 120)))
    const h = dt / n
    for (let i = 0; i < n; i++) {
      const a = -this.k * (this.x - target) - this.c * this.v
      this.v += a * h
      this.x += this.v * h
    }
    return this.x
  }
}

// ---------- color ----------
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
export function safeColor(hex: string | undefined, fallback: string): string {
  return hex && HEX.test(hex.trim()) ? hex.trim() : fallback
}
/** A version of the color bright enough to read as a glow (dark objects still light up). */
export function glowColor(hex: string, minL = 0.58): THREE.Color {
  const c = new THREE.Color(hex)
  const hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl)
  c.setHSL(hsl.h, Math.max(hsl.s, 0.35), Math.max(hsl.l, minL))
  return c
}

// ---------- procedural textures ----------
export function makeStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 32
  const g = c.getContext('2d')!
  g.fillStyle = '#2b1d14'
  g.fillRect(0, 0, 256, 32)
  g.fillStyle = '#e8b64c'
  for (let x = -32; x < 288; x += 32) {
    g.beginPath()
    g.moveTo(x, 32)
    g.lineTo(x + 16, 32)
    g.lineTo(x + 32, 0)
    g.lineTo(x + 16, 0)
    g.closePath()
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = THREE.RepeatWrapping
  t.repeat.set(6, 1)
  return t
}

// ---------- geometry ----------
export function makeHeartGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape()
  s.moveTo(0, -0.5)
  s.bezierCurveTo(-0.15, -0.3, -0.6, -0.15, -0.5, 0.2)
  s.bezierCurveTo(-0.42, 0.48, -0.08, 0.5, 0, 0.22)
  s.bezierCurveTo(0.08, 0.5, 0.42, 0.48, 0.5, 0.2)
  s.bezierCurveTo(0.6, -0.15, 0.15, -0.3, 0, -0.5)
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: false, curveSegments: 6 })
  g.translate(0, 0, -0.09)
  return g
}

export function makeStarGeometry(points = 5, outer = 1, inner = 0.45): THREE.BufferGeometry {
  const s = new THREE.Shape()
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer
    const a = Math.PI / 2 + (i * Math.PI) / points
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r)
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  s.closePath()
  return new THREE.ShapeGeometry(s)
}

/** Folded paper fan: pleats alternate in z so flat shading shows the folds. */
export function makeWingGeometry(pleats = 7): THREE.BufferGeometry {
  const pos: number[] = []
  const pts: THREE.Vector3[] = []
  for (let i = 0; i <= pleats; i++) {
    const a = THREE.MathUtils.lerp(-0.25, 1.45, i / pleats)
    const r = 0.62 + 0.12 * Math.sin((i / pleats) * Math.PI)
    pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, i % 2 ? 0.07 : -0.07))
  }
  for (let i = 0; i < pleats; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    pos.push(0, 0, 0, a.x, a.y, a.z, b.x, b.y, b.z)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

export function makeEggProfile(from: number, to: number, seg = 18): THREE.Vector2[] {
  const out: THREE.Vector2[] = []
  for (let i = 0; i <= seg; i++) {
    const t = THREE.MathUtils.lerp(from, to, i / seg) * Math.PI
    const r = Math.sin(t) * 0.5 * (1 + 0.12 * Math.cos(t))
    const y = (1 - Math.cos(t)) * 0.66
    out.push(new THREE.Vector2(Math.max(r, 0.0001), y))
  }
  return out
}

// ---------- particles ----------
interface Particle {
  alive: boolean
  age: number
  life: number
  size: number
  p: THREE.Vector3
  v: THREE.Vector3
  g: number
  spin: number
  // homing (flies from p0 to target along an arc)
  home: boolean
  p0: THREE.Vector3
  t: THREE.Vector3
  delay: number
}

export interface SpawnOpts {
  at: THREE.Vector3
  vel?: THREE.Vector3
  spread?: number
  gravity?: number
  life?: number
  size?: number
  color: THREE.Color | string
  home?: THREE.Vector3
  delay?: number
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _s = new THREE.Vector3()
const _c = new THREE.Color()

export class ParticlePool {
  mesh: THREE.InstancedMesh
  list: Particle[]
  constructor(geo: THREE.BufferGeometry, max: number) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
    this.mesh = new THREE.InstancedMesh(geo, mat, max)
    this.mesh.frustumCulled = false
    this.list = []
    for (let i = 0; i < max; i++) {
      this.list.push({
        alive: false, age: 0, life: 1, size: 1, p: new THREE.Vector3(), v: new THREE.Vector3(), g: 0, spin: 0,
        home: false, p0: new THREE.Vector3(), t: new THREE.Vector3(), delay: 0,
      })
      _m.makeScale(0, 0, 0)
      this.mesh.setMatrixAt(i, _m)
      this.mesh.setColorAt(i, _c.set(0xffffff))
    }
  }
  spawn(o: SpawnOpts) {
    const i = this.list.findIndex((q) => !q.alive)
    if (i < 0) return
    const q = this.list[i]
    const sp = o.spread ?? 0
    q.alive = true
    q.age = 0
    q.life = o.life ?? 0.8
    q.size = o.size ?? 0.06
    q.g = o.gravity ?? 0
    q.spin = (Math.random() - 0.5) * 8
    q.delay = o.delay ?? 0
    q.p.copy(o.at).add(new THREE.Vector3((Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp))
    q.v.copy(o.vel ?? new THREE.Vector3())
    q.home = !!o.home
    if (o.home) {
      q.p0.copy(q.p)
      q.t.copy(o.home)
    }
    this.mesh.setColorAt(i, _c.set(o.color))
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }
  clear() {
    for (const q of this.list) q.alive = false
  }
  update(dt: number, now: number) {
    let any = false
    this.list.forEach((q, i) => {
      if (!q.alive) {
        return
      }
      any = true
      if (q.delay > 0) {
        q.delay -= dt
        _m.makeScale(0, 0, 0)
        this.mesh.setMatrixAt(i, _m)
        return
      }
      q.age += dt
      const k = q.age / q.life
      if (k >= 1) {
        q.alive = false
        _m.makeScale(0, 0, 0)
        this.mesh.setMatrixAt(i, _m)
        return
      }
      let scale = q.size
      if (q.home) {
        // accelerate into the target like being sucked in
        const e = k * k
        q.p.lerpVectors(q.p0, q.t, e)
        q.p.y += Math.sin(k * Math.PI) * 0.25
        scale *= 1 - 0.6 * e
      } else {
        q.v.y += q.g * dt
        q.p.addScaledVector(q.v, dt)
        q.v.multiplyScalar(Math.exp(-1.6 * dt))
        scale *= k < 0.15 ? k / 0.15 : 1 - smooth(0.55, 1, k)
      }
      _e.set(now * q.spin * 0.3, now * q.spin * 0.2, q.spin > 0 ? 0 : 0.3)
      _q.setFromEuler(_e)
      _s.setScalar(Math.max(scale, 0.0001))
      _m.compose(q.p, _q, _s)
      this.mesh.setMatrixAt(i, _m)
    })
    if (any) this.mesh.instanceMatrix.needsUpdate = true
  }
}
