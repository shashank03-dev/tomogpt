import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { STANDS, ZONES } from './layout'
import { FONT } from './toon'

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

/** Winding dirt path from the plaza to a point (control point pushed sideways for a lazy S). */
function pathPts(bx: number, bz: number, bend: number): [number, number][] {
  const l = Math.hypot(bx, bz) || 1
  const nx = -bz / l
  const nz = bx / l
  const out: [number, number][] = []
  for (let i = 0; i <= 24; i++) {
    const t = i / 24
    const w = Math.sin(t * Math.PI) * bend * l * 0.16 + Math.sin(t * Math.PI * 2) * l * 0.05
    out.push([bx * t + nx * w, bz * t + nz * w])
  }
  return out
}
export const PATHS: [number, number][][] = [
  ...ZONES.map((z, i) => pathPts(STANDS[z.id][0], STANDS[z.id][1], i % 2 ? 1 : -1)),
  [[0, 3], [0, 24]], // out through the gate onto the trail
]

let groundCache: { tex: THREE.CanvasTexture; dirt: (x: number, z: number) => number } | null = null
/** Meadow ground: mottled grass with winding dirt paths, a plaza and a patch at every zone. */
export function makeGround() {
  if (groundCache) return groundCache
  const N = 1024
  const S = N / GROUND_SIZE
  const [c, g] = canvas(N, N)
  const r = rng(11)
  const P = (x: number, z: number) => [(x + GROUND_SIZE / 2) * S, (z + GROUND_SIZE / 2) * S] as const
  g.fillStyle = '#b3a43a'
  g.fillRect(0, 0, N, N)
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(130,120,40,0.35)' : 'rgba(214,196,80,0.3)'
    g.beginPath()
    g.ellipse(r() * N, r() * N, 20 + r() * 60, 14 + r() * 40, r() * 3, 0, Math.PI * 2)
    g.fill()
  }
  const strokePaths = (w: number, col: string) => {
    g.strokeStyle = col
    g.fillStyle = col
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.lineWidth = w * S
    for (const pts of PATHS) {
      g.beginPath()
      pts.forEach(([x, z], i) => (i ? g.lineTo(...P(x, z)) : g.moveTo(...P(x, z))))
      g.stroke()
    }
    const disc = (x: number, z: number, rad: number) => {
      g.beginPath()
      g.arc(...P(x, z), rad * S + (w - 1.6) * S * 0.5, 0, Math.PI * 2)
      g.fill()
    }
    disc(0, 0, 3.4)
    for (const z of ZONES) disc(STANDS[z.id][0], STANDS[z.id][1], 2.1)
  }
  strokePaths(2.0, '#e07a45')
  strokePaths(1.6, '#f6a463')
  // pebbles + worn centre line
  for (let i = 0; i < 3200; i++) {
    const x = r() * N
    const y = r() * N
    g.fillStyle = r() > 0.5 ? 'rgba(110,100,30,0.25)' : 'rgba(230,210,110,0.25)'
    g.fillRect(x, y, 2, 4 + r() * 4)
  }
  const data = g.getImageData(0, 0, N, N).data
  // sample: 1 when the pixel is path-colored
  const dirt = (x: number, z: number) => {
    const [px, py] = P(x, z)
    const ix = Math.floor(px)
    const iy = Math.floor(py)
    if (ix < 0 || iy < 0 || ix >= N || iy >= N) return 0
    const k = (iy * N + ix) * 4
    // paths are orange (red well above green); grass is olive (red close to green)
    return data[k] - data[k + 1] > 60 ? (data[k + 1] > 140 ? 1 : 0.5) : 0
  }
  const t = tex(c)
  t.anisotropy = 8
  groundCache = { tex: t, dirt }
  return groundCache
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

/** Hand-lettered wooden plank sign (cream letters with an ink edge). Optional arrow tip on one side. */
export function makeSignTexture(title: string, sub: string | null, o: { w?: number; h?: number; arrow?: 'left' | 'right' | null; board?: string; ink?: string } = {}) {
  const w = o.w ?? 512
  const h = o.h ?? 128
  const [c, g] = canvas(w, h)
  const ink = o.ink ?? '#2b1d14'
  const lw = h * 0.05
  const tip = o.arrow ? h * 0.42 : 0
  const x0 = lw + (o.arrow === 'left' ? tip : 0)
  const x1 = w - lw - (o.arrow === 'right' ? tip : 0)
  const y0 = lw
  const y1 = h - lw
  const rr = h * 0.12
  g.beginPath()
  g.moveTo(x0 + rr, y0)
  g.lineTo(x1 - rr, y0)
  if (o.arrow === 'right') {
    g.lineTo(x1, y0)
    g.lineTo(w - lw, h / 2)
    g.lineTo(x1, y1)
  } else {
    g.quadraticCurveTo(x1, y0, x1, y0 + rr)
    g.lineTo(x1, y1 - rr)
    g.quadraticCurveTo(x1, y1, x1 - rr, y1)
  }
  g.lineTo(x0 + rr, y1)
  if (o.arrow === 'left') {
    g.lineTo(x0, y1)
    g.lineTo(lw, h / 2)
    g.lineTo(x0, y0)
  } else {
    g.quadraticCurveTo(x0, y1, x0, y1 - rr)
    g.lineTo(x0, y0 + rr)
    g.quadraticCurveTo(x0, y0, x0 + rr, y0)
  }
  g.closePath()
  g.fillStyle = o.board ?? '#b98a5a'
  g.fill()
  // wood grain
  g.save()
  g.clip()
  g.strokeStyle = 'rgba(80,45,20,0.22)'
  g.lineWidth = h * 0.02
  for (let i = 1; i < 4; i++) {
    g.beginPath()
    g.moveTo(0, (h * i) / 4 + Math.sin(i) * 3)
    g.bezierCurveTo(w * 0.3, (h * i) / 4 - 4, w * 0.6, (h * i) / 4 + 5, w, (h * i) / 4)
    g.stroke()
  }
  g.restore()
  g.lineWidth = lw * 1.6
  g.strokeStyle = ink
  g.lineJoin = 'round'
  g.stroke()
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const cx = (x0 + x1) / 2
  const fit = (x1 - x0) * 0.8
  g.font = `700 ${Math.round(h * (sub ? 0.4 : 0.5))}px ${FONT}`
  g.lineWidth = h * 0.07
  g.strokeStyle = ink
  const ty = sub ? h * 0.4 : h * 0.53
  g.strokeText(title, cx, ty, fit)
  g.fillStyle = '#fbf3dc'
  g.fillText(title, cx, ty, fit)
  if (sub) {
    g.font = `600 ${Math.round(h * 0.2)}px ${FONT}`
    g.fillStyle = '#fbe3a8'
    g.fillText(sub, cx, h * 0.76, fit)
  }
  return tex(c)
}

/** Flat cartoon cloud: white puffs with an ink rim and a soft cream belly. */
export function makeCloudTexture(seed: number) {
  const [c, g] = canvas(512, 256)
  const r = rng(seed)
  const puffs: [number, number, number][] = []
  const n = 5 + Math.floor(r() * 3)
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const x = 70 + t * 372
    const rad = 46 + Math.sin(t * Math.PI) * 50 + r() * 18
    puffs.push([x, 175 - rad * 0.55 - r() * 10, rad])
  }
  const draw = (grow: number, fill: string) => {
    g.fillStyle = fill
    for (const [x, y, rad] of puffs) {
      g.beginPath()
      g.arc(x, y, rad + grow, 0, Math.PI * 2)
      g.fill()
    }
    g.beginPath()
    g.roundRect(70 - 46 - grow, 150 - grow, 372 + 92 + grow * 2, 50 + grow * 2, 25 + grow)
    g.fill()
  }
  g.save()
  g.beginPath()
  g.rect(0, 0, 512, 210)
  g.clip()
  draw(7, '#2b1d14')
  draw(0, '#fffaf0')
  // cream belly shade
  g.globalCompositeOperation = 'source-atop'
  g.fillStyle = 'rgba(232,214,170,0.75)'
  g.fillRect(0, 168, 512, 60)
  g.restore()
  return tex(c)
}

/** Big soft sun: warm core with a hazy halo. */
export function makeSunTexture() {
  const [c, g] = canvas(256, 256)
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128)
  gr.addColorStop(0, 'rgba(255,240,170,1)')
  gr.addColorStop(0.36, 'rgba(255,214,110,1)')
  gr.addColorStop(0.42, 'rgba(255,214,110,0.55)')
  gr.addColorStop(1, 'rgba(255,214,110,0)')
  g.fillStyle = gr
  g.fillRect(0, 0, 256, 256)
  return tex(c)
}
