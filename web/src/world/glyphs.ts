import * as THREE from 'three'
import { FONT } from './toon'

/**
 * Chunky 3D letter from the loaded web font: draw the glyph on a canvas, trace its outline with
 * marching squares, extrude it. No font JSON needed, so the letters match the hand-lettered signs.
 * Returns a geometry standing on y = 0, centred on x and z, `height` tall (cap height).
 */
export function glyphGeometry(ch: string, height: number, depth: number): { geo: THREE.BufferGeometry; width: number } | null {
  if (typeof document === 'undefined') return null
  const S = 120
  const c = document.createElement('canvas')
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  const font = `700 ${S}px ${FONT}`
  g.font = font
  const m = g.measureText(ch)
  const cap = g.measureText('H').actualBoundingBoxAscent || S * 0.7
  const left = Math.ceil(m.actualBoundingBoxLeft)
  const W = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + 6
  const asc = Math.ceil(m.actualBoundingBoxAscent)
  const H = asc + Math.ceil(m.actualBoundingBoxDescent) + 6
  if (W < 8 || H < 8) return null
  c.width = W
  c.height = H
  g.font = font
  g.fillStyle = '#000'
  const base = asc + 3
  g.fillText(ch, left + 3, base)
  const px = g.getImageData(0, 0, W, H).data
  const T = 0.5
  const v = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : px[(y * W + x) * 4 + 3] / 255)

  // marching squares -> undirected segments keyed by grid edge
  const pts = new Map<string, [number, number]>()
  const adj = new Map<string, string[]>()
  const pt = (k: string, x0: number, y0: number, x1: number, y1: number) => {
    if (!pts.has(k)) {
      const a = v(x0, y0)
      const b = v(x1, y1)
      const t = Math.abs(b - a) < 1e-6 ? 0.5 : (T - a) / (b - a)
      pts.set(k, [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t])
    }
    return k
  }
  const link = (a: string, b: string) => {
    ;(adj.get(a) ?? adj.set(a, []).get(a)!).push(b)
    ;(adj.get(b) ?? adj.set(b, []).get(b)!).push(a)
  }
  for (let y = -1; y < H; y++) {
    for (let x = -1; x < W; x++) {
      const idx = (v(x, y) > T ? 8 : 0) | (v(x + 1, y) > T ? 4 : 0) | (v(x + 1, y + 1) > T ? 2 : 0) | (v(x, y + 1) > T ? 1 : 0)
      if (idx === 0 || idx === 15) continue
      const e = [
        () => pt(`h${x},${y}`, x, y, x + 1, y), // top
        () => pt(`v${x + 1},${y}`, x + 1, y, x + 1, y + 1), // right
        () => pt(`h${x},${y + 1}`, x, y + 1, x + 1, y + 1), // bottom
        () => pt(`v${x},${y}`, x, y, x, y + 1), // left
      ]
      const S2: Record<number, [number, number][]> = {
        1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[0, 1]], 5: [[3, 2], [0, 1]], 6: [[0, 2]], 7: [[3, 0]],
        8: [[3, 0]], 9: [[0, 2]], 10: [[3, 0], [2, 1]], 11: [[0, 1]], 12: [[3, 1]], 13: [[2, 1]], 14: [[3, 2]],
      }
      for (const [a, b] of S2[idx]) link(e[a](), e[b]())
    }
  }

  // stitch segments into closed loops
  const seen = new Set<string>()
  const loops: [number, number][][] = []
  for (const start of adj.keys()) {
    if (seen.has(start)) continue
    const loop: [number, number][] = []
    let prev = ''
    let cur = start
    for (let guard = 0; guard < 100000; guard++) {
      seen.add(cur)
      loop.push(pts.get(cur)!)
      const n = adj.get(cur)!
      const next = n[0] !== prev ? n[0] : n[1]
      prev = cur
      cur = next
      if (!cur || cur === start) break
    }
    // drop points closer than ~1.4 px to the last kept one
    const out: [number, number][] = []
    for (const p of loop) {
      const l = out[out.length - 1]
      if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 1.4) out.push(p)
    }
    if (out.length >= 4) loops.push(out)
  }
  if (!loops.length) return null

  const k = height / cap
  const toV = (p: [number, number]) => new THREE.Vector2(p[0] * k, (base - p[1]) * k)
  const inside = (p: [number, number], poly: [number, number][]) => {
    let c2 = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]
      const [xj, yj] = poly[j]
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c2 = !c2
    }
    return c2
  }
  const area = (poly: [number, number][]) => Math.abs(THREE.ShapeUtils.area(poly.map((p) => new THREE.Vector2(p[0], p[1]))))
  const depthOf = loops.map((l, i) => loops.reduce((n, o, j) => n + (j !== i && inside(l[0], o) ? 1 : 0), 0))
  const shapes: THREE.Shape[] = []
  const shapeOf = new Map<number, THREE.Shape>()
  loops.forEach((l, i) => {
    if (depthOf[i] % 2) return
    const s = new THREE.Shape(l.map(toV))
    shapes.push(s)
    shapeOf.set(i, s)
  })
  loops.forEach((l, i) => {
    if (!(depthOf[i] % 2)) return
    // the smallest outer loop that contains this hole
    let best = -1
    loops.forEach((o, j) => {
      if (shapeOf.has(j) && inside(l[0], o) && (best < 0 || area(o) < area(loops[best]))) best = j
    })
    if (best >= 0) shapeOf.get(best)!.holes.push(new THREE.Path(l.map(toV)))
  })
  const bevel = Math.min(0.05, depth * 0.12)
  const geo = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 2 })
  geo.computeBoundingBox()
  const bb = geo.boundingBox!
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2)
  geo.deleteAttribute('uv')
  geo.clearGroups()
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return { geo, width: bb.max.x - bb.min.x }
}
