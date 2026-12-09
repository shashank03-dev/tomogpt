import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { Merge, makeGlowTexture, rng } from './art'
import { BRIDGE, LANTERNS, LOOKOUT, PALETTE, STREAM_Z, TRAIL_LEN, TRAIL_W, trailAt, trailNearest } from './layout'
import { toonMat, toonMesh } from './toon'
import { bush, pine, tree } from './Yard'

type V3 = [number, number, number]

const LAKE = { x: 6, z: 101, r: 17 }

/** Flat strip that follows the trail line. */
function ribbon(half: number, y: number, from = 0, to = TRAIL_LEN, step = 0.6) {
  const pos: number[] = []
  const idx: number[] = []
  let n = 0
  for (let t = from; t <= to + 1e-6; t += step) {
    const p = trailAt(Math.min(t, to))
    const nx = Math.cos(p.a)
    const nz = -Math.sin(p.a)
    pos.push(p.x - nx * half, y, p.z - nz * half, p.x + nx * half, y, p.z + nz * half)
    if (n) idx.push((n - 1) * 2, n * 2, (n - 1) * 2 + 1, (n - 1) * 2 + 1, n * 2, n * 2 + 1)
    n++
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  // wound the other way round: flip so the top faces up
  if (g.attributes.normal.getY(0) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]
    g.setIndex(idx)
    g.computeVertexNormals()
  }
  return g
}

/** A wavy stream band across the trail, running along x. */
function streamGeo(half: number, y: number) {
  const pos: number[] = []
  const idx: number[] = []
  let n = 0
  for (let x = -70; x <= 70; x += 2) {
    const zc = STREAM_Z + Math.sin(x * 0.11) * 2.2 + Math.sin(x * 0.037) * 3 - Math.sin(-0.3 * 0.11) * 2.2 - Math.sin(-0.3 * 0.037) * 3
    const w = half * (1 + Math.max(0, Math.abs(x) - 12) * 0.02)
    pos.push(x, y, zc - w, x, y, zc + w)
    if (n) idx.push((n - 1) * 2, (n - 1) * 2 + 1, n * 2, n * 2, (n - 1) * 2 + 1, n * 2 + 1)
    n++
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function build() {
  const M = new Merge() // outlined props
  const F = new Merge() // flowers etc
  const r = rng(91)
  // lanterns: stone foot, wooden post, glass box (the glow is separate)
  for (const [x, z] of LANTERNS) {
    M.cyl('#5b3a5e', [x, 0.12, z], 0.24, 0.24, [0, 0, 0], 6)
    M.cyl(PALETTE.wood, [x, 0.8, z], 0.07, 1.4, [0, 0, 0], 6)
    M.box('#3b2f6b', [x, 1.52, z], [0.44, 0.08, 0.44])
    M.add(new THREE.ConeGeometry(0.34, 0.26, 4), '#3b2f6b', [x, 2.08, z], [0, Math.PI / 4, 0])
  }
  // bridge: deck planks, side beams and rails
  {
    const { x, z, a, len, w } = BRIDGE
    const f = (lx: number, y: number, lz: number): V3 => [x + Math.sin(a) * lz + Math.cos(a) * lx, y, z + Math.cos(a) * lz - Math.sin(a) * lx]
    for (let i = -6; i <= 6; i++) M.box(i % 2 ? '#c9774a' : '#b8693f', f(0, 0.16, i * (len / 6.5)), [w * 2 + 0.2, 0.14, len / 6.8], [0, a, 0])
    for (const sx of [-1, 1]) {
      M.box('#5b3a5e', f(sx * (w + 0.15), 0.1, 0), [0.22, 0.3, len * 2 + 0.6], [0, a, 0])
      for (const lz of [-len, 0, len]) M.box(PALETTE.wood, f(sx * (w + 0.15), 0.75, lz), [0.16, 1.1, 0.16], [0, a, 0])
      M.beam('#ffcf9a', f(sx * (w + 0.15), 1.25, -len), f(sx * (w + 0.15), 1.25, len), 0.12)
    }
  }
  // lookout: raised round deck, railing, bench, telescope
  {
    const { x, z, r: R } = LOOKOUT
    M.cyl('#7347a3', [x, -0.3, z], R + 0.5, 0.8, [0, 0, 0], 28)
    M.cyl('#f39a55', [x, 0.12, z], R + 0.2, 0.06, [0, 0, 0], 28)
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2
      // leave an opening where the trail comes in
      const toTrail = Math.atan2(2.8 - x, 72.5 - z)
      if (Math.abs(Math.atan2(Math.sin(a - toTrail), Math.cos(a - toTrail))) < 0.42) continue
      const a1 = ((i + 1) / 20) * Math.PI * 2
      const p0: V3 = [x + Math.sin(a) * R, 0, z + Math.cos(a) * R]
      const p1: V3 = [x + Math.sin(a1) * R, 0, z + Math.cos(a1) * R]
      M.box('#5b3a5e', [p0[0], 0.6, p0[2]], [0.16, 1.2, 0.16])
      if (Math.abs(Math.atan2(Math.sin(a1 - toTrail), Math.cos(a1 - toTrail))) >= 0.42) M.beam('#ffcf9a', [p0[0], 1.05, p0[2]], [p1[0], 1.05, p1[2]], 0.12)
    }
    // bench
    M.box(PALETTE.wood, [0.6, 0.5, 79.6], [1.9, 0.12, 0.6], [0, 0.5, 0])
    M.box(PALETTE.wood, [0.45, 0.85, 79.9], [1.9, 0.5, 0.1], [0, 0.5, 0])
    for (const s of [-1, 1]) M.box('#5b3a5e', [0.6 + Math.cos(0.5) * 0.8 * s, 0.25, 79.6 - Math.sin(0.5) * 0.8 * s], [0.12, 0.5, 0.5], [0, 0.5, 0])
    // telescope on a tripod, aimed out over the water
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2
      M.beam('#3b2f6b', [5.4 + Math.sin(a) * 0.45, 0.1, 80.4 + Math.cos(a) * 0.45], [5.4, 1.2, 80.4], 0.08)
    }
    M.add(new THREE.CylinderGeometry(0.14, 0.2, 1.2, 8), PALETTE.sun, [5.6, 1.4, 80.7], [1.1, 0.3, 0])
  }
  // scenic trees and bushes along the trail, off the path
  for (let i = 0; i < 46; i++) {
    const t = 4 + r() * (TRAIL_LEN - 2)
    const p = trailAt(t)
    const side = r() > 0.5 ? 1 : -1
    const off = TRAIL_W + 3.2 + r() * 9
    const x = p.x + Math.cos(p.a) * off * side
    const z = p.z - Math.sin(p.a) * off * side
    if (Math.hypot(x, z) < 23 || trailNearest(x, z).d < TRAIL_W + 2.6 || Math.abs(z - STREAM_Z) < 4.5) continue
    if (Math.hypot(x - LOOKOUT.x, z - LOOKOUT.z) < LOOKOUT.r + 2) continue
    const k = r()
    if (k > 0.45) tree(M, F, x, z, 0.85 + r() * 0.5, r, false)
    else if (k > 0.2) pine(M, x, z, 0.9 + r() * 0.4)
    else bush(M, F, x, z, 0.9, r)
  }
  // stones along the stream banks
  for (let i = 0; i < 30; i++) {
    const x = (r() - 0.5) * 60
    if (Math.abs(x - BRIDGE.x) < 4) continue
    const zc = STREAM_Z + Math.sin(x * 0.11) * 2.2 + Math.sin(x * 0.037) * 3 - Math.sin(-0.3 * 0.11) * 2.2 - Math.sin(-0.3 * 0.037) * 3
    M.add(new THREE.IcosahedronGeometry(0.4, 0), '#d9cfff', [x, 0.08, zc + (r() > 0.5 ? 2.4 : -2.4)], [r(), r(), r()], [1, 0.5, 0.8])
  }
  return { outlined: M.build()!, flat: F.build() }
}

/** Grass tufts on both sides of the trail. */
function trailGrass() {
  const r = rng(17)
  const blade = new Merge()
  for (let i = 0; i < 4; i++) blade.add(new THREE.ConeGeometry(0.05, 0.55, 3), null, [Math.sin(i * 1.7) * 0.07, 0.25, Math.cos(i * 1.7) * 0.07], [Math.sin(i * 2.3) * 0.35, i, Math.cos(i * 2.3) * 0.35])
  const geo = blade.build()!
  const N = 1500
  const im = new THREE.InstancedMesh(geo, toonMat({ hole: false }), N)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const c = new THREE.Color()
  let n = 0
  for (let k = 0; k < N * 3 && n < N; k++) {
    const t = r() * TRAIL_LEN
    const p = trailAt(t)
    const side = r() > 0.5 ? 1 : -1
    const off = TRAIL_W + 1.1 + Math.pow(r(), 1.6) * 10
    const x = p.x + Math.cos(p.a) * off * side
    const z = p.z - Math.sin(p.a) * off * side
    if (Math.hypot(x, z) < 22.5 || trailNearest(x, z).d < TRAIL_W + 1 || Math.abs(z - STREAM_Z) < 3.4) continue
    if (Math.hypot(x - LOOKOUT.x, z - LOOKOUT.z) < LOOKOUT.r + 0.8) continue
    const s = 0.55 + r() * 0.5
    m.compose(new THREE.Vector3(x, 0, z), q.setFromEuler(e.set(0, r() * 6, 0)), new THREE.Vector3(s, s * (0.7 + r() * 0.5), s))
    im.setMatrixAt(n, m)
    im.setColorAt(n, c.set(r() > 0.5 ? '#a9a634' : r() > 0.5 ? '#c7b83f' : '#8f9a2e'))
    n++
  }
  im.count = n
  im.computeBoundingSphere()
  im.raycast = () => {}
  return im
}

/**
 * The long trail north of the yard: a winding orange path with a lantern row, a wooden bridge over a teal
 * stream, and a lookout deck at the end. Collision for it lives in layout.ts (clampWalkable).
 */
export default function Trail({ rm }: { rm: boolean }) {
  const built = useMemo(() => {
    const g = new THREE.Group()
    const { outlined, flat } = build()
    const o = toonMesh(outlined, { vertexColors: true, outline: 0.03 })
    o.castShadow = true
    o.receiveShadow = true
    g.add(o)
    if (flat) g.add(new THREE.Mesh(flat, toonMat({ vertexColors: true })))
    g.add(trailGrass())
    const edge = new THREE.Mesh(ribbon(TRAIL_W + 0.75, 0.012, 3), toonMat({ color: '#e07a45', hole: false }))
    const path = new THREE.Mesh(ribbon(TRAIL_W + 0.4, 0.02, 3), toonMat({ color: '#f6a463', hole: false }))
    for (const m of [edge, path]) {
      m.receiveShadow = true
      const mat = m.material as THREE.Material
      mat.polygonOffset = true
      mat.polygonOffsetFactor = -1
      mat.polygonOffsetUnits = -1
    }
    g.add(edge, path)
    const bank = new THREE.Mesh(streamGeo(2.6, 0.03), toonMat({ color: '#9ff0e0', hole: false }))
    // a lake past the lookout, with a pale shore
    const shore = new THREE.Mesh(new THREE.CircleGeometry(LAKE.r + 1.2, 40), toonMat({ color: '#9ff0e0', hole: false }))
    shore.rotation.x = -Math.PI / 2
    shore.position.set(LAKE.x, 0.025, LAKE.z)
    g.add(bank, shore)
    g.traverse((c) => {
      if (c !== g) c.raycast = () => {}
    })
    return g
  }, [])
  const water = useMemo(() => {
    const mat = new THREE.MeshToonMaterial({ color: '#2ec4b6', transparent: true, opacity: 0.92 })
    const m = new THREE.Mesh(streamGeo(1.9, 0.06), mat)
    const lake = new THREE.Mesh(new THREE.CircleGeometry(LAKE.r, 40), mat)
    lake.rotation.x = -Math.PI / 2
    lake.position.set(LAKE.x, 0.06, LAKE.z)
    const g = new THREE.Group()
    g.add(m, lake)
    g.traverse((c) => (c.raycast = () => {}))
    return { g, mat, geos: [m.geometry, lake.geometry] }
  }, [])
  const glow = useMemo(makeGlowTexture, [])
  const bulbMat = useMemo(() => toonMat({ color: '#ffe0a0', emissive: '#ffb347' }), [])
  useEffect(
    () => () => {
      built.traverse((c) => {
        const m = c as THREE.Mesh
        if (m.isMesh) m.geometry.dispose()
      })
      water.geos.forEach((x) => x.dispose())
    },
    [built, water],
  )
  useFrame((state) => {
    if (rm) return
    const t = state.clock.elapsedTime
    water.mat.color.setHSL(0.48, 0.62, 0.47 + Math.sin(t * 1.3) * 0.02)
  })
  return (
    <group>
      <primitive object={built} />
      <primitive object={water.g} />
      {LANTERNS.map(([x, z], i) => (
        <group key={i} position={[x, 1.78, z]}>
          <mesh material={bulbMat} raycast={() => {}}>
            <boxGeometry args={[0.34, 0.46, 0.34]} />
          </mesh>
          <sprite scale={[2.2, 2.2, 1]} raycast={() => {}}>
            <spriteMaterial map={glow} color="#ffb347" transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
          </sprite>
        </group>
      ))}
    </group>
  )
}
