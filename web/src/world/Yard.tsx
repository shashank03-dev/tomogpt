import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { BOX, GROUND_SIZE, Merge, cylGeo, makeCloudTexture, makeGround, makeSignTexture, makeSunTexture, rng } from './art'
import {
  BUSHES, FENCE_R, GATE_A, LOOKOUT, TRAIL_W, trailNearest, JUNK, NEST_R, OBSTACLES, PALETTE, PINES, POND, SIGNPOST, STANDS, TREES, ZONES, ZONE_BY_ID,
} from './layout'
import { loadFont, toonMat, toonMesh } from './toon'
import { ZONE_LABEL } from './types'

type V3 = [number, number, number]

const SKY_TOP = '#6b4fb3'
const SKY_HORIZON = '#ffb38a'
export const FOG_COLOR = '#f2a27e'
export const SUN_DIR = new THREE.Vector3(-0.55, 0.62, -0.56).normalize()

/** Local->world helper for a landmark that faces the plaza. */
function facing(x: number, z: number) {
  const a = Math.atan2(-x, -z) // rotation.y that points local +z at the plaza centre
  const c = Math.cos(a)
  const s = Math.sin(a)
  return {
    a,
    p: (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, ly, z - lx * s + lz * c],
  }
}

export const PODIUM = (() => {
  const z = ZONE_BY_ID.leaderboard
  const f = facing(z.pos[0], z.pos[1])
  // [x offset, top height] for ranks 1..3, on a 0.5 tall stage
  const spots: [number, number][] = [
    [0, 1.45],
    [-1.75, 1.1],
    [1.75, 0.85],
  ]
  return { f, spots: spots.map(([lx, h]) => ({ pos: f.p(lx, h, 0), h, lx })) }
})()

export const SCREEN = (() => {
  const z = ZONE_BY_ID.live
  return { center: [z.pos[0], 4.7, z.pos[1] + 0.2] as V3, w: 7.2, h: 4.05 }
})()

export const PLAY = (() => {
  const z = ZONE_BY_ID.play
  const f = facing(z.pos[0], z.pos[1])
  return { f, top: 0.3, tramp: f.p(0.6, 0.3, -0.4) }
})()

export const CHARGE = (() => {
  const z = ZONE_BY_ID.charge
  const f = facing(z.pos[0], z.pos[1])
  return { f, pad: STANDS.charge, top: f.p(0, 5.6, 0) }
})()

// ---------- sky ----------
function Sky() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { top: { value: new THREE.Color(SKY_TOP) }, hor: { value: new THREE.Color(SKY_HORIZON) }, sun: { value: SUN_DIR } },
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 sun; varying vec3 vP;
          void main(){
            vec3 c = mix(hor, top, smoothstep(-0.05, 0.6, vP.y));
            c += vec3(0.12, 0.08, 0.0) * pow(max(dot(vP, sun), 0.0), 6.0);
            gl_FragColor = vec4(c, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  )
  const sun = useMemo(makeSunTexture, [])
  const clouds = useMemo(() => {
    const r = rng(77)
    return Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * Math.PI * 2 + r() * 0.5
      const d = 105 + r() * 25
      const w = 26 + r() * 16
      return { pos: [Math.sin(a) * d, 30 + r() * 22, Math.cos(a) * d] as V3, w, tex: makeCloudTexture(i * 13 + 5) }
    })
  }, [])
  const sp = SUN_DIR.clone().multiplyScalar(130)
  return (
    <group>
      <mesh material={mat} renderOrder={-10} frustumCulled={false}>
        <sphereGeometry args={[150, 24, 16]} />
      </mesh>
      <sprite position={sp} scale={[34, 34, 1]} renderOrder={-9}>
        <spriteMaterial map={sun} transparent depthWrite={false} fog={false} toneMapped={false} />
      </sprite>
      {clouds.map((c, i) => (
        <sprite key={i} position={c.pos} scale={[c.w, c.w / 2, 1]} renderOrder={-8}>
          <spriteMaterial map={c.tex} transparent depthWrite={false} fog={false} />
        </sprite>
      ))}
    </group>
  )
}

// ---------- the meadow ----------
const SPH = new THREE.SphereGeometry(1, 12, 8)
const CONE = new THREE.ConeGeometry(1, 1, 9)
const TORUS = new THREE.TorusGeometry(1, 0.42, 8, 16)

const TREE_COLS = [
  ['#ff8fa3', '#f2709c', '#ffa07a'],
  ['#b07ae0', '#9466d6', '#c99af0'],
  ['#ffd25a', '#f2b33d', '#e8c84a'],
]
export function tree(m: Merge, fl: Merge, x: number, z: number, s: number, r: () => number, apples = false) {
  m.add(new THREE.CylinderGeometry(0.16, 0.26, 1, 7), PALETTE.woodDark, [x, 1.1 * s, z], [0, 0, 0], [s, 2.2 * s, s])
  const cols = TREE_COLS[Math.floor(r() * TREE_COLS.length)]
  const blobs: [number, number, number, number][] = [
    [0, 3.0, 0, 1.35],
    [0.8, 2.6, 0.3, 0.95],
    [-0.75, 2.7, -0.2, 1.0],
    [0.1, 2.5, -0.8, 0.9],
    [-0.2, 3.7, 0.2, 0.85],
  ]
  for (const [bx, by, bz, br] of blobs) {
    const k = br * s * (0.9 + r() * 0.2)
    m.add(SPH, cols[Math.floor(r() * 3)], [x + bx * s, by * s, z + bz * s], [0, r() * 3, 0], [k, k * 0.9, k])
  }
  if (apples) for (let i = 0; i < 6; i++) {
    const a = r() * Math.PI * 2
    fl.add(SPH, PALETTE.tomato, [x + Math.sin(a) * 1.25 * s, (2.5 + r() * 0.9) * s, z + Math.cos(a) * 1.25 * s], [0, 0, 0], 0.11 * s)
  }
}
export function pine(m: Merge, x: number, z: number, s: number) {
  m.add(cylGeo(6), PALETTE.woodDark, [x, 0.5 * s, z], [0, 0, 0], [0.18 * s, 1 * s, 0.18 * s])
  const col = ['#7a4fb8', '#9466d6', '#6a43a3']
  for (let i = 0; i < 3; i++) m.add(CONE, col[i], [x, (1.6 + i * 1.05) * s, z], [0, i, 0], [(1.45 - i * 0.33) * s, (1.9 - i * 0.2) * s, (1.45 - i * 0.33) * s])
}
export function bush(m: Merge, fl: Merge, x: number, z: number, s: number, r: () => number) {
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + r()
    const d = i === 0 ? 0 : 0.55 * s
    const k = (i === 0 ? 0.85 : 0.6 + r() * 0.15) * s
    m.add(SPH, i % 2 ? '#c7c23f' : '#a9a634', [x + Math.sin(a) * d, k * 0.7, z + Math.cos(a) * d], [0, 0, 0], [k, k * 0.85, k])
  }
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI * 2
    fl.add(SPH, [PALETTE.pink, '#fff', PALETTE.sun][i], [x + Math.sin(a) * 0.8 * s, (0.7 + r() * 0.4) * s, z + Math.cos(a) * 0.8 * s], [0, 0, 0], 0.08)
  }
}
function gear(m: Merge, col: string, p: V3, rad: number, rot: V3) {
  const g = new Merge()
  g.cyl(col, [0, 0, 0], rad, rad * 0.4, [0, 0, 0], 12)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    g.box(col, [Math.sin(a) * rad * 1.08, 0, Math.cos(a) * rad * 1.08], [rad * 0.35, rad * 0.4, rad * 0.35], [0, a, 0])
  }
  const geo = g.build()!
  m.add(geo, null, p, rot)
}
/** Cartoon junk pile: tyres, crates, cans and a gear. */
function junk(m: Merge, x: number, z: number, s: number, r: () => number) {
  const cans = [PALETTE.tomato, PALETTE.sky, PALETTE.sun, PALETTE.pink, '#f4ead2']
  m.add(TORUS, '#4b4650', [x - 0.5 * s, 0.25 * s, z + 0.2 * s], [Math.PI / 2, 0, 0], [0.55 * s, 0.55 * s, 0.55 * s])
  m.add(TORUS, '#57515c', [x - 0.45 * s, 0.68 * s, z + 0.15 * s], [Math.PI / 2 + 0.15, 0, 0.1], [0.52 * s, 0.52 * s, 0.55 * s])
  m.box(PALETTE.wood, [x + 0.55 * s, 0.4 * s, z - 0.3 * s], [0.8 * s, 0.8 * s, 0.8 * s], [0, r(), 0])
  m.box('#d7a66e', [x + 0.55 * s, 0.4 * s, z - 0.3 * s], [0.84 * s, 0.14 * s, 0.84 * s], [0, r(), 0])
  m.box(PALETTE.woodDark, [x + 0.4 * s, 1.05 * s, z - 0.2 * s], [0.5 * s, 0.5 * s, 0.5 * s], [0, r() * 2, 0])
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI * 2
    m.cyl(cans[Math.floor(r() * cans.length)], [x + Math.sin(a) * 1.0 * s, 0.22 * s, z + Math.cos(a) * 1.0 * s], 0.18 * s, 0.44 * s, i === 2 ? [Math.PI / 2, a, 0] : [0, 0, 0], 10)
  }
  gear(m, PALETTE.sun, [x + 0.1 * s, 0.32 * s, z + 0.9 * s], 0.38 * s, [0.5, r(), 0.2])
}

/** Scenery must keep clear of the trail and the lookout so the camera never ends up inside it. */
const nearTrail = (x: number, z: number, pad: number) => trailNearest(x, z).d < TRAIL_W + pad || Math.hypot(x - LOOKOUT.x, z - LOOKOUT.z) < LOOKOUT.r + pad

function buildMeadow() {
  const M = new Merge() // outlined
  const F = new Merge() // small bits, no outline
  const r = rng(42)

  // ---------- fence: posts and two cream rails ----------
  const posts = 76
  for (let i = 0; i < posts; i++) {
    const a0 = (i / posts) * Math.PI * 2
    const a1 = ((i + 1) / posts) * Math.PI * 2
    const gate = (a: number) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < GATE_A + 0.03
    const p0: V3 = [Math.sin(a0) * FENCE_R, 0, Math.cos(a0) * FENCE_R]
    if (Math.abs(Math.atan2(Math.sin(a0), Math.cos(a0))) > GATE_A + 0.02) M.box(PALETTE.woodDark, [p0[0], 0.75, p0[2]], [0.2, 1.5, 0.2], [0, a0, 0])
    if (gate((a0 + a1) / 2)) continue
    const p1: V3 = [Math.sin(a1) * FENCE_R, 0, Math.cos(a1) * FENCE_R]
    for (const y of [0.62, 1.15]) M.beam('#f4ead2', [p0[0], y, p0[2]], [p1[0], y, p1[2]], 0.11)
  }
  // gate arch
  for (const sgn of [-1, 1]) {
    const a = sgn * GATE_A
    M.box(PALETTE.wood, [Math.sin(a) * FENCE_R, 1.6, Math.cos(a) * FENCE_R], [0.36, 3.2, 0.36])
  }
  M.box(PALETTE.wood, [0, 3.25, FENCE_R * Math.cos(GATE_A)], [2 * FENCE_R * Math.sin(GATE_A) + 0.6, 0.42, 0.42])

  // ---------- nest in the plaza ----------
  M.cyl(PALETTE.wood, [0, 0, 0], NEST_R, 0.12, [0, 0, 0], 32)
  M.cyl('#d7a66e', [0, 0.062, 0], NEST_R - 0.25, 0.01, [0, 0, 0], 32)
  M.add(new THREE.TorusGeometry(NEST_R - 0.05, 0.16, 6, 28), '#e7c16c', [0, 0.1, 0], [-Math.PI / 2, 0, 0])
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2
    F.box('#c99a45', [Math.sin(a) * (NEST_R - 0.05), 0.2, Math.cos(a) * (NEST_R - 0.05)], [0.04, 0.04, 0.5], [0.3, a + 0.6, 0])
  }

  // ---------- trees, pines, bushes inside ----------
  TREES.forEach(([x, z, s], i) => tree(M, F, x, z, s, r, i % 2 === 0))
  PINES.forEach(([x, z, s]) => pine(M, x, z, s))
  BUSHES.forEach(([x, z, s]) => bush(M, F, x, z, s, r))
  JUNK.forEach(([x, z, s]) => junk(M, x, z, s, r))

  // ---------- pond with lily pads ----------
  M.cyl('#9ff0e0', [POND.x, 0.0, POND.z], POND.r + 0.3, 0.1, [0, 0, 0], 28)
  M.cyl(PALETTE.sky, [POND.x, 0.03, POND.z], POND.r, 0.1, [0, 0, 0], 28)
  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2
    F.cyl('#a9a634', [POND.x + Math.sin(a) * 1.4, 0.1, POND.z + Math.cos(a) * 1.4], 0.32, 0.02, [0, 0, 0], 10)
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2
    M.add(SPH, '#d9cfff', [POND.x + Math.sin(a) * (POND.r + 0.35), 0.12, POND.z + Math.cos(a) * (POND.r + 0.35)], [0, a, 0], [0.38, 0.22, 0.3])
  }

  // ---------- forest + hills + cliffs outside the fence ----------
  const free = (x: number, z: number, rad: number) => trailNearest(x, z).d > TRAIL_W + 2 + rad && OBSTACLES.every((o) => Math.hypot(x - o.x, z - o.z) > o.r + rad)
  for (let i = 0; i < 70; i++) {
    const a = r() * Math.PI * 2
    const d = FENCE_R + 2.2 + r() * 13
    const x = Math.sin(a) * d
    const z = Math.cos(a) * d
    if (!free(x, z, 1.5)) continue
    const s = 0.9 + r() * 0.6
    if (r() > 0.45) tree(M, F, x, z, s, r, r() > 0.7)
    else pine(M, x, z, s * 1.1)
    if (r() > 0.6) bush(M, F, x + 1.8, z + 0.6, 0.8, r)
  }
  // rolling hills
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + r() * 0.2
    const d = 42 + r() * 8
    if (nearTrail(Math.sin(a) * d, Math.cos(a) * d, 15)) continue
    M.add(SPH, i % 2 ? '#a55aa8' : '#c46a9a', [Math.sin(a) * d, -2, Math.cos(a) * d], [0, a, 0], [10 + r() * 6, 6 + r() * 4, 7])
  }
  // low tan cliffs with green caps
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2
    const d = 58 + r() * 6
    const h = 5 + r() * 4
    const w = 7 + r() * 3
    const x = Math.sin(a) * d
    const z = Math.cos(a) * d
    if (nearTrail(x, z, w + 6)) continue
    M.add(new THREE.CylinderGeometry(w, w * 1.12, h, 7), i % 2 ? '#8a5bb8' : '#7347a3', [x, h / 2 - 0.5, z], [0, r() * 3, 0])
    M.add(new THREE.CylinderGeometry(w * 1.02, w, 1.1, 7), '#b3a43a', [x, h, z], [0, r() * 3, 0])
  }

  // ---------- landmarks ----------
  // snack stall with a striped awning and a junk heap
  {
    const f = facing(...ZONE_BY_ID.snack.pos)
    const rot: V3 = [0, f.a, 0]
    M.box(PALETTE.wood, f.p(0, 0.6, -0.2), [3, 1.2, 1.3], rot)
    M.box('#d7a66e', f.p(0, 1.24, -0.1), [3.2, 0.12, 1.5], rot)
    M.box(PALETTE.tomato, f.p(0, 0.62, 0.47), [2.6, 0.5, 0.04], rot)
    for (const [lx, lz] of [[-1.45, -0.8], [1.45, -0.8], [-1.45, 0.4], [1.45, 0.4]]) M.box(PALETTE.woodDark, f.p(lx, 1.5, lz), [0.16, 3, 0.16], rot)
    const N = 7
    for (let i = 0; i < N; i++) {
      const lx = -1.65 + (i + 0.5) * (3.3 / N)
      M.box(i % 2 ? '#fbf3dc' : PALETTE.tomato, f.p(lx, 3.0, -0.15), [3.3 / N, 0.1, 1.9], [0.32, f.a, 0])
      // scalloped hem
      M.add(SPH, i % 2 ? '#fbf3dc' : PALETTE.tomato, f.p(lx, 2.66, 0.8), [0, f.a, 0], [3.3 / N / 2, 0.2, 0.06])
    }
    // snacks on the counter
    for (let i = 0; i < 4; i++) F.cyl([PALETTE.sun, PALETTE.sky, PALETTE.pink, PALETTE.tomato][i], f.p(-1 + i * 0.66, 1.45, -0.1), 0.14, 0.32, [0, 0, 0], 10)
    const jp = f.p(-2.6, 0, -0.6)
    junk(M, jp[0], jp[2], 0.85, r)
    // a bigger heap behind
    for (let i = 0; i < 9; i++) {
      const a = r() * Math.PI * 2
      const d = r() * 1.2
      const p = f.p(1.8 + Math.sin(a) * d, 0, -1.6 + Math.cos(a) * d)
      if (i % 3 === 0) M.add(TORUS, '#4b4650', [p[0], 0.25 + r() * 0.3, p[2]], [Math.PI / 2 + r() * 0.4, 0, r()], 0.45)
      else if (i % 3 === 1) M.box([PALETTE.wood, '#d7a66e', PALETTE.sky][i % 3], [p[0], 0.35, p[2]], [0.7, 0.7, 0.7], [0, r() * 3, r() * 0.3])
      else gear(M, PALETTE.sun, [p[0], 0.25, p[2]], 0.3, [r(), r(), r()])
    }
  }

  // charging pole with a battery sign and a big plug on a cable
  {
    const f = CHARGE.f
    const rot: V3 = [0, f.a, 0]
    M.cyl('#f4ead2', f.p(0, 2.3, 0), 0.2, 4.6, [0, 0, 0], 10)
    for (const y of [1.0, 2.2, 3.4]) M.cyl(PALETTE.sky, f.p(0, y, 0), 0.23, 0.25, [0, 0, 0], 10)
    M.cyl(PALETTE.woodDark, f.p(0, 0.15, 0), 0.6, 0.3, [0, 0, 0], 12)
    // battery
    M.box('#fbf3dc', f.p(0, 5.4, 0), [1.4, 1.9, 0.5], rot)
    M.box(PALETTE.sky, f.p(0, 6.48, 0), [0.6, 0.26, 0.36], rot)
    for (let i = 0; i < 3; i++) M.box(i === 2 ? '#a8d98c' : PALETTE.leafLight, f.p(0, 4.85 + i * 0.52, 0.26), [1.0, 0.38, 0.06], rot)
    // cable to the plug next to the pad
    const [px, pz] = STANDS.charge
    const to = new THREE.Vector2(px - ZONE_BY_ID.charge.pos[0], pz - ZONE_BY_ID.charge.pos[1]).normalize()
    const plugX = px + to.y * 1.9
    const plugZ = pz - to.x * 1.9
    const base = f.p(0.25, 0.9, 0.15)
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(...base),
      new THREE.Vector3(base[0] + to.x * 0.6, 0.12, base[2] + to.y * 0.6),
      new THREE.Vector3((base[0] + plugX) / 2 + to.y * 0.8, 0.12, (base[2] + plugZ) / 2 - to.x * 0.8),
      new THREE.Vector3(plugX, 0.12, plugZ),
    ])
    M.add(new THREE.TubeGeometry(curve, 40, 0.09, 6, false), '#3d3a44')
    const pa = Math.atan2(to.x, to.y)
    M.box(PALETTE.tomato, [plugX, 0.35, plugZ], [0.7, 0.6, 0.8], [0, pa, 0])
    for (const s of [-1, 1]) M.box('#e8e2d6', [plugX + Math.cos(pa) * 0.17 * s + Math.sin(pa) * 0.55, 0.4, plugZ - Math.sin(pa) * 0.17 * s + Math.cos(pa) * 0.55], [0.08, 0.16, 0.36], [0, pa, 0])
    // pad the bot parks on
    M.cyl(PALETTE.sky, [px, 0.04, pz], 1.55, 0.08, [0, 0, 0], 32)
    M.cyl('#bfe0f4', [px, 0.085, pz], 1.15, 0.02, [0, 0, 0], 32)
  }

  // play pad with a ramp and cones
  {
    const f = PLAY.f
    const z = ZONE_BY_ID.play
    M.cyl('#fbf3dc', [z.pos[0], 0.12, z.pos[1]], 2.4, 0.24, [0, 0, 0], 28)
    M.cyl(PALETTE.pink, [z.pos[0], 0.26, z.pos[1]], 2.15, 0.06, [0, 0, 0], 28)
    const rampLen = 2.4
    const rampAng = Math.atan2(0.7, rampLen)
    M.box(PALETTE.sun, f.p(-1.0, 0.3, -0.6), [1.5, 0.12, Math.hypot(rampLen, 0.7)], [rampAng, f.a, 0])
    M.box(PALETTE.wood, f.p(-1.0, 0.36, -1.75), [1.5, 0.72, 0.12], [0, f.a, 0])
    for (const lx of [-2.6, 2.4]) {
      const p = f.p(lx, 0, 1.2)
      M.add(CONE, PALETTE.tomato, [p[0], 0.45, p[2]], [0, 0, 0], [0.28, 0.9, 0.28])
      F.cyl('#fbf3dc', [p[0], 0.5, p[2]], 0.17, 0.12, [0, 0, 0], 9)
      M.box(PALETTE.tomato, [p[0], 0.04, p[2]], [0.6, 0.08, 0.6])
    }
  }

  // wooden billboard on posts
  {
    const [x0, z0] = ZONE_BY_ID.live.pos
    const [, cy] = SCREEN.center
    for (const lx of [-3.85, 3.85]) {
      M.box(PALETTE.woodDark, [x0 + lx, 3.6, z0], [0.4, 7.2, 0.4])
      M.beam(PALETTE.woodDark, [x0 + lx, 0, z0 - 1.4], [x0 + lx, 3.2, z0 - 0.05], 0.22)
    }
    M.box(PALETTE.wood, [x0, cy, z0], [SCREEN.w + 0.7, SCREEN.h + 0.7, 0.3])
    M.box('#d7a66e', [x0, cy + SCREEN.h / 2 + 0.5, z0 + 0.05], [SCREEN.w + 1.2, 0.3, 0.6])
    M.box('#d7a66e', [x0, cy - SCREEN.h / 2 - 0.45, z0 + 0.05], [SCREEN.w + 1.0, 0.24, 0.6])
  }

  // hall of bots: wooden stage, three podium blocks and a bunting arch
  {
    const f = PODIUM.f
    const rot: V3 = [0, f.a, 0]
    M.box(PALETTE.wood, f.p(0, 0.25, -0.2), [6.2, 0.5, 3.4], rot)
    for (let i = 0; i < 6; i++) F.box('#9b6f45', f.p(-2.6 + i * 1.04, 0.505, -0.2), [0.03, 0.01, 3.3], rot)
    M.box('#d7a66e', f.p(0, 0.15, 1.75), [3.2, 0.3, 0.7], rot) // front step
    const tops = [PALETTE.sun, '#cfd8e3', '#e39a5a']
    PODIUM.spots.forEach((s, i) => {
      M.box(tops[i], f.p(s.lx, (0.5 + s.h) / 2, 0), [1.5, s.h - 0.5, 1.5], rot)
      M.box('#fbf3dc', f.p(s.lx, s.h - 0.08, 0), [1.56, 0.12, 1.56], rot)
    })
    for (const sx of [-1, 1]) M.box(PALETTE.woodDark, f.p(sx * 3.0, 2.4, -1.6), [0.3, 4.8, 0.3], rot)
    M.box(PALETTE.wood, f.p(0, 4.7, -1.6), [6.5, 0.34, 0.34], rot)
    const flags = [PALETTE.tomato, PALETTE.sun, PALETTE.sky, PALETTE.pink, PALETTE.leafLight]
    const tri = new THREE.ConeGeometry(0.22, 0.45, 3)
    for (let i = 0; i < 11; i++) {
      const lx = -2.6 + i * 0.52
      const sag = Math.sin((i / 10) * Math.PI) * 0.35
      F.add(tri, flags[i % 5], f.p(lx, 4.3 - sag, -1.55), [Math.PI, f.a, 0], [1, 1, 0.15])
    }
  }

  // signpost in the plaza (boards are drawn by <Signpost/>)
  M.box(PALETTE.woodDark, [SIGNPOST[0], 1.55, SIGNPOST[1]], [0.22, 3.1, 0.22])

  return { outlined: M.build()!, flat: F.build()! }
}

/** Instanced grass tufts and tulips, kept off the paths and props. */
function buildGrass() {
  const { dirt } = makeGround()
  const r = rng(8)
  const blade = new Merge()
  for (let i = 0; i < 4; i++) blade.add(new THREE.ConeGeometry(0.05, 0.55, 3), null, [Math.sin(i * 1.7) * 0.07, 0.25, Math.cos(i * 1.7) * 0.07], [Math.sin(i * 2.3) * 0.35, i, Math.cos(i * 2.3) * 0.35])
  const bladeGeo = blade.build()!
  const tulip = new Merge()
  tulip.add(new THREE.CylinderGeometry(0.11, 0.06, 0.2, 6), null, [0, 0.42, 0])
  const tulipGeo = tulip.build()!
  const stem = new Merge()
  stem.add(cylGeo(4), null, [0, 0.16, 0], [0, 0, 0], [0.018, 0.34, 0.018])
  const stemGeo = stem.build()!

  const ok = (x: number, z: number) => dirt(x, z) === 0 && OBSTACLES.every((o) => Math.hypot(x - o.x, z - o.z) > o.r * 0.8) && Math.hypot(x, z) > NEST_R + 0.4 && Math.abs(Math.hypot(x, z) - FENCE_R) > 0.3 && trailNearest(x, z).d > TRAIL_W + 0.9
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const c = new THREE.Color()
  const G = 2600
  const grass = new THREE.InstancedMesh(bladeGeo, toonMat({ hole: false }), G)
  let n = 0
  for (let k = 0; k < G * 3 && n < G; k++) {
    const a = r() * Math.PI * 2
    const d = Math.sqrt(r()) * (FENCE_R + 6)
    const x = Math.sin(a) * d
    const z = Math.cos(a) * d
    if (!ok(x, z)) continue
    const s = 0.5 + r() * 0.45
    m.compose(new THREE.Vector3(x, 0, z), q.setFromEuler(e.set(0, r() * 6, 0)), new THREE.Vector3(s, s * (0.7 + r() * 0.5), s))
    grass.setMatrixAt(n, m)
    grass.setColorAt(n, c.set(r() > 0.5 ? '#a9a634' : r() > 0.5 ? '#c7b83f' : '#8f9a2e'))
    n++
  }
  grass.count = n
  const T = 420
  const tulips = new THREE.InstancedMesh(tulipGeo, toonMat({ hole: false }), T)
  const stems = new THREE.InstancedMesh(stemGeo, toonMat({ color: '#7d8a2a', hole: false }), T)
  const cols = [PALETTE.tomato, PALETTE.sun, '#a46fd6', '#ffffff', PALETTE.pink]
  n = 0
  for (let k = 0; k < T * 4 && n < T; k++) {
    // flowers come in little patches
    const a = r() * Math.PI * 2
    const d = Math.sqrt(r()) * (FENCE_R + 3)
    const col = cols[Math.floor(r() * cols.length)]
    for (let j = 0; j < 5 && n < T; j++) {
      const x = Math.sin(a) * d + (r() - 0.5) * 1.4
      const z = Math.cos(a) * d + (r() - 0.5) * 1.4
      if (!ok(x, z)) continue
      const s = 0.8 + r() * 0.5
      m.compose(new THREE.Vector3(x, 0, z), q.setFromEuler(e.set((r() - 0.5) * 0.3, r() * 6, (r() - 0.5) * 0.3)), new THREE.Vector3(s, s, s))
      tulips.setMatrixAt(n, m)
      stems.setMatrixAt(n, m)
      tulips.setColorAt(n, c.set(col))
      n++
    }
  }
  tulips.count = stems.count = n
  for (const im of [grass, tulips, stems]) {
    im.computeBoundingSphere()
    im.raycast = () => {}
  }
  return [grass, tulips, stems]
}

function Meadow() {
  const group = useMemo(() => {
    const g = new THREE.Group()
    const { outlined, flat } = buildMeadow()
    const o = toonMesh(outlined, { vertexColors: true, outline: 0.03 })
    o.castShadow = true
    o.receiveShadow = true
    g.add(o)
    const fl = new THREE.Mesh(flat, toonMat({ vertexColors: true }))
    g.add(fl)
    for (const im of buildGrass()) g.add(im)
    g.traverse((c) => {
      if (c !== g) c.raycast = () => {}
    })
    return g
  }, [])
  const groundMat = useMemo(() => toonMat({ map: makeGround().tex, hole: false }), [])
  const farMat = useMemo(() => toonMat({ color: '#b3a43a', hole: false }), [])
  useEffect(
    () => () =>
      group.traverse((c) => {
        const m = c as THREE.Mesh
        if (m.isMesh) m.geometry.dispose()
      }),
    [group],
  )
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow material={groundMat}>
        <planeGeometry args={[GROUND_SIZE, GROUND_SIZE]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow material={farMat}>
        <circleGeometry args={[150, 40]} />
      </mesh>
      <primitive object={group} />
    </group>
  )
}

/** Arrow boards on the plaza signpost, one per zone, in one draw call from a canvas atlas. */
function Signpost({ ready }: { ready: number }) {
  const built = useMemo(() => {
    const W = 512
    const H = 128
    const c = document.createElement('canvas')
    c.width = W
    const ROWS = ZONES.length * 2
    c.height = H * ROWS
    const g = c.getContext('2d')!
    const m = new Merge()
    const [px, pz] = SIGNPOST
    ZONES.forEach((z, i) => {
      for (const [k, arrow] of [[0, 'right'], [1, 'left']] as const) {
        const t = makeSignTexture(ZONE_LABEL[z.id], null, { w: W, h: H, arrow })
        g.drawImage(t.image as HTMLCanvasElement, 0, (i * 2 + k) * H)
        t.dispose()
      }
      const ang = Math.atan2(z.pos[0] - px, z.pos[1] - pz) // direction to the zone
      const box = BOX.clone()
      // front face: right-pointing row; back face: left-pointing row (so the tip points at the zone from both sides)
      const uv = box.attributes.uv
      const nz = box.attributes.normal
      for (let k = 0; k < uv.count; k++) {
        const row = i * 2 + (nz.getZ(k) < -0.5 ? 1 : 0)
        uv.setY(k, (ROWS - 1 - row + uv.getY(k)) / ROWS)
      }
      const len = 1.7
      const y = 2.85 - i * 0.4
      // board extends from the post towards the zone; text reads along +x of the box
      m.add(box, null, [px + Math.sin(ang) * (len * 0.5 + 0.14), y, pz + Math.cos(ang) * (len * 0.5 + 0.14)], [0, ang - Math.PI / 2, 0], [len, 0.34, 0.06])
    })
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    const mat = toonMat({ map: tex })
    mat.alphaTest = 0.5
    mat.transparent = false
    return { geo: m.build()!, mat, tex }
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    built.geo.dispose()
    built.tex.dispose()
    built.mat.dispose()
  }, [built])
  return <mesh geometry={built.geo} material={built.mat} castShadow raycast={() => {}} />
}

export default function Yard() {
  // redraw lettered textures once Fredoka is in
  const [ready, setReady] = useState(0)
  useEffect(() => {
    let live = true
    void loadFont().then(() => live && setReady(1))
    return () => {
      live = false
    }
  }, [])
  return (
    <group>
      <Sky />
      <Meadow />
      <Signpost ready={ready} />
    </group>
  )
}
