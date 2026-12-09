import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { STANDS, ZONES } from './layout'

export function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()
const _c = new THREE.Color()

type V3 = [number, number, number]

/** Collects many static pieces with vertex colors into one geometry (one draw call per material). */
export class Merge {
  geos: THREE.BufferGeometry[] = []
  add(geo: THREE.BufferGeometry, color: string | THREE.Color | null, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scl: V3 | number = 1) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone()
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && !(k === 'color' && color === null)) g.deleteAttribute(k)
    const s = typeof scl === 'number' ? [scl, scl, scl] : scl
    _m.compose(_p.set(...pos), _q.setFromEuler(_e.set(...rot)), _s.set(s[0], s[1], s[2]))
    g.applyMatrix4(_m)
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2))
    if (color === null) {
      this.geos.push(g)
      return this
    }
    const n = g.attributes.position.count
    const col = new Float32Array(n * 3)
    _c.set(color)
    for (let i = 0; i < n; i++) {
      col[i * 3] = _c.r
      col[i * 3 + 1] = _c.g
      col[i * 3 + 2] = _c.b
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    this.geos.push(g)
    return this
  }
  box(color: string, pos: V3, size: V3, rot: V3 = [0, 0, 0]) {
    return this.add(BOX, color, pos, rot, size)
  }
  cyl(color: string, pos: V3, r: number, h: number, rot: V3 = [0, 0, 0], seg = 10) {
    return this.add(cylGeo(seg), color, pos, rot, [r, h, r])
  }
  /** A straight beam between two points. */
  beam(color: string, a: V3, b: V3, thick: number, round = false) {
    const va = new THREE.Vector3(...a)
    const vb = new THREE.Vector3(...b)
    const len = va.distanceTo(vb)
    const mid = va.clone().add(vb).multiplyScalar(0.5)
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize())
    const g = (round ? cylGeo(6) : BOX).clone()
    g.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(thick, len, thick)))
    return this.add(g, color)
  }
  build(): THREE.BufferGeometry | null {
    if (!this.geos.length) return null
    const g = mergeGeometries(this.geos, false)
    this.geos.forEach((x) => x.dispose())
    this.geos = []
    g.morphAttributes = {}
    g.computeBoundingSphere()
    return g
  }
}

export const BOX = new THREE.BoxGeometry(1, 1, 1)
const cylCache = new Map<number, THREE.BufferGeometry>()
export function cylGeo(seg: number) {
  let g = cylCache.get(seg)
  if (!g) {
    g = new THREE.CylinderGeometry(1, 1, 1, seg)
    cylCache.set(seg, g)
  }
  return g
}

// ---------- canvas textures ----------
function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
}
function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

export const GROUND_SIZE = 48

/** Packed dirt + concrete yard with driven paths, oil stains and tyre tracks. */
export function makeGroundTexture() {
  const N = 1024
  const S = N / GROUND_SIZE
  const [c, g] = canvas(N, N)
  const r = rng(11)
  const P = (x: number, z: number) => [(x + GROUND_SIZE / 2) * S, (z + GROUND_SIZE / 2) * S] as const
  g.fillStyle = '#1b1815'
  g.fillRect(0, 0, N, N)
  // soft mottling
  for (let i = 0; i < 900; i++) {
    const v = 20 + Math.floor(r() * 22)
    g.fillStyle = `rgba(${v + 6},${v + 2},${v - 2},${0.12 + r() * 0.2})`
    g.beginPath()
    g.ellipse(r() * N, r() * N, 4 + r() * 30, 3 + r() * 20, r() * 3, 0, Math.PI * 2)
    g.fill()
  }
  // compacted paths from the plaza to each zone
  g.lineCap = 'round'
  for (const z of ZONES) {
    const [sx, sz] = STANDS[z.id]
    const [ax, ay] = P(0, 0)
    const [bx, by] = P(sx, sz)
    g.strokeStyle = 'rgba(70,60,50,0.55)'
    g.lineWidth = 3.2 * S
    g.beginPath()
    g.moveTo(ax, ay)
    g.lineTo(bx, by)
    g.stroke()
    // tyre tracks
    g.strokeStyle = 'rgba(12,10,9,0.35)'
    g.lineWidth = 0.18 * S
    const dx = bx - ax
    const dy = by - ay
    const l = Math.hypot(dx, dy) || 1
    const nx = (-dy / l) * 0.45 * S
    const ny = (dx / l) * 0.45 * S
    for (const s of [-1, 1]) {
      g.beginPath()
      g.moveTo(ax + nx * s, ay + ny * s)
      g.lineTo(bx + nx * s, by + ny * s)
      g.stroke()
    }
  }
  // central plaza
  {
    const [x, y] = P(0, 0)
    g.fillStyle = 'rgba(60,54,47,0.75)'
    g.beginPath()
    g.arc(x, y, 5.2 * S, 0, Math.PI * 2)
    g.fill()
    g.strokeStyle = 'rgba(255,179,71,0.25)'
    g.lineWidth = 0.12 * S
    g.setLineDash([0.6 * S, 0.5 * S])
    g.beginPath()
    g.arc(x, y, 4.6 * S, 0, Math.PI * 2)
    g.stroke()
    g.setLineDash([])
  }
  // concrete slabs with seams around landmarks
  for (const z of ZONES) {
    const [x, y] = P(z.pos[0], z.pos[1])
    g.fillStyle = 'rgba(58,53,48,0.7)'
    g.beginPath()
    g.arc(x, y, (z.slab ?? 4.5) * S, 0, Math.PI * 2)
    g.fill()
  }
  // oil stains and puddles
  for (let i = 0; i < 40; i++) {
    const x = r() * N
    const y = r() * N
    const rad = 0.4 * S + r() * 1.4 * S
    const gr = g.createRadialGradient(x, y, 0, x, y, rad)
    gr.addColorStop(0, `rgba(6,6,8,${0.35 + r() * 0.3})`)
    gr.addColorStop(1, 'rgba(6,6,8,0)')
    g.fillStyle = gr
    g.beginPath()
    g.ellipse(x, y, rad, rad * (0.5 + r() * 0.5), r() * 3, 0, Math.PI * 2)
    g.fill()
  }
  // grit specks
  for (let i = 0; i < 5000; i++) {
    const v = r() > 0.5 ? 70 + r() * 50 : 8
    g.fillStyle = `rgba(${v},${v * 0.92},${v * 0.85},${0.25 + r() * 0.35})`
    g.fillRect(r() * N, r() * N, 1 + r() * 1.5, 1 + r() * 1.5)
  }
  const t = tex(c)
  t.anisotropy = 8
  return t
}

/** Soft dark blob for fake contact shadows. */
export function makeBlobTexture() {
  const [c, g] = canvas(64, 64)
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  gr.addColorStop(0, 'rgba(0,0,0,0.85)')
  gr.addColorStop(0.5, 'rgba(0,0,0,0.45)')
  gr.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = gr
  g.fillRect(0, 0, 64, 64)
  return tex(c, false)
}

/** White radial falloff, tinted per light pool through vertex colors (additive). */
export function makeGlowTexture() {
  const [c, g] = canvas(128, 128)
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  gr.addColorStop(0, 'rgba(255,255,255,1)')
  gr.addColorStop(0.25, 'rgba(255,255,255,0.55)')
  gr.addColorStop(0.6, 'rgba(255,255,255,0.14)')
  gr.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = gr
  g.fillRect(0, 0, 128, 128)
  return tex(c)
}

/** Chain-link fence: diagonal wire grid with alpha. */
export function makeFenceTexture() {
  const [c, g] = canvas(128, 128)
  g.clearRect(0, 0, 128, 128)
  g.strokeStyle = 'rgba(190,180,165,0.95)'
  g.lineWidth = 2.2
  for (let i = -128; i < 256; i += 16) {
    g.beginPath()
    g.moveTo(i, 0)
    g.lineTo(i + 128, 128)
    g.stroke()
    g.beginPath()
    g.moveTo(i, 128)
    g.lineTo(i + 128, 0)
    g.stroke()
  }
  const t = tex(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

/** Far city skyline with a few lit windows, wrapped on a cylinder. */
export function makeSkylineTexture() {
  const W = 2048
  const H = 160
  const [c, g] = canvas(W, H)
  const r = rng(5)
  g.clearRect(0, 0, W, H)
  let x = 0
  while (x < W) {
    const w = 20 + r() * 70
    const h = 18 + r() * r() * 120
    g.fillStyle = r() > 0.5 ? '#0b0a0a' : '#0e0c0b'
    g.fillRect(x, H - h, w, h)
    // windows
    for (let wy = H - h + 6; wy < H - 4; wy += 7) {
      for (let wx = x + 4; wx < x + w - 4; wx += 6) {
        if (r() > 0.9) {
          g.fillStyle = r() > 0.8 ? 'rgba(59,226,255,0.7)' : 'rgba(255,179,71,0.75)'
          g.fillRect(wx, wy, 2, 3)
        }
      }
    }
    if (h > 90 && r() > 0.4) {
      g.fillStyle = '#ff3b2f'
      g.fillRect(x + w / 2 - 1.5, H - h - 3, 3, 3)
    }
    x += w + r() * 6
  }
  const t = tex(c)
  t.wrapS = THREE.RepeatWrapping
  t.repeat.set(2, 1)
  return t
}

/** Name sign for zones, statues. */
export function makeLabelTexture(title: string, sub: string | null, color: string, w = 512, h = 128) {
  const [c, g] = canvas(w, h)
  g.clearRect(0, 0, w, h)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const font = '"SF Pro Display", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif'
  g.font = `700 ${Math.round(h * 0.34)}px ${font}`
  // glow
  g.shadowColor = color
  g.shadowBlur = h * 0.18
  g.fillStyle = '#fff6ea'
  const titleY = sub ? h * 0.38 : h * 0.5
  if ('letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = `${Math.round(h * 0.03)}px`
  g.fillText(title.toUpperCase(), w / 2, titleY, w * 0.94)
  if (sub) {
    g.shadowBlur = 0
    g.font = `600 ${Math.round(h * 0.2)}px ${font}`
    g.fillStyle = color
    g.fillText(sub, w / 2, h * 0.76, w * 0.94)
  }
  const t = tex(c)
  return t
}
