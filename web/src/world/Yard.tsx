import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { makeStripeTexture } from '../pet/kit'
import {
  GROUND_SIZE, Merge, cylGeo, makeBlobTexture, makeFenceTexture, makeGlowTexture, makeGroundTexture, makeSkylineTexture, rng,
} from './art'
import { COVERED_CAR, FENCE_R, LAMPS, NEST_R, PALETTE, STANDS, ZONE_BY_ID, ZONES } from './layout'

type V3 = [number, number, number]

const SKY_TOP = '#05060b'
const SKY_MID = '#121521'
const SKY_HORIZON = '#3a2214'
export const FOG_COLOR = '#16110e'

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
  // [x offset, height] for ranks 1..3
  const spots: [number, number][] = [
    [0, 1.3],
    [-1.75, 0.85],
    [1.75, 0.55],
  ]
  return { f, spots: spots.map(([lx, h]) => ({ pos: f.p(lx, h, 0), h, lx })) }
})()

export const SCREEN = (() => {
  const z = ZONE_BY_ID.live
  return { center: [z.pos[0], 6.1, z.pos[1] + 0.28] as V3, w: 8, h: 4.5 }
})()

export const PLAY = (() => {
  const z = ZONE_BY_ID.play
  const f = facing(z.pos[0], z.pos[1])
  return { f, top: 1.0, tramp: f.p(0.4, 1.0, -0.3) }
})()

export const CHARGE = (() => {
  const z = ZONE_BY_ID.charge
  const f = facing(z.pos[0], z.pos[1])
  return { f, pad: STANDS.charge, top: f.p(0, 10.2, 0) }
})()

function Sky() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          top: { value: new THREE.Color(SKY_TOP) },
          mid: { value: new THREE.Color(SKY_MID) },
          hor: { value: new THREE.Color(SKY_HORIZON) },
        },
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 hor; varying vec3 vP;
          void main(){
            float h = vP.y;
            vec3 c = mix(hor, mid, smoothstep(-0.02, 0.22, h));
            c = mix(c, top, smoothstep(0.2, 0.75, h));
            // faint cyan haze opposite the city glow
            c += vec3(0.0, 0.03, 0.05) * smoothstep(0.3, -0.6, vP.z) * (1.0 - smoothstep(0.0, 0.5, h));
            gl_FragColor = vec4(c, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  )
  const stars = useMemo(() => {
    const r = rng(3)
    const n = 1100
    const pos = new Float32Array(n * 3)
    const col = new Float32Array(n * 3)
    const c = new THREE.Color()
    for (let i = 0; i < n; i++) {
      const u = r()
      const y = 0.08 + Math.pow(u, 0.7) * 0.92
      const a = r() * Math.PI * 2
      const rr = Math.sqrt(1 - y * y)
      pos.set([Math.cos(a) * rr * 140, y * 140, Math.sin(a) * rr * 140], i * 3)
      c.setHSL(r() > 0.85 ? 0.08 : 0.58, 0.4, 0.55 + r() * 0.4)
      col.set([c.r, c.g, c.b], i * 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    return g
  }, [])
  const skyline = useMemo(() => makeSkylineTexture(), [])
  return (
    <group>
      <mesh material={mat} renderOrder={-10} frustumCulled={false}>
        <sphereGeometry args={[150, 24, 16]} />
      </mesh>
      <points geometry={stars} frustumCulled={false} renderOrder={-9}>
        <pointsMaterial vertexColors size={1.7} sizeAttenuation={false} fog={false} transparent opacity={0.9} depthWrite={false} />
      </points>
      <mesh position={[0, 7.5, 0]} renderOrder={-8} frustumCulled={false}>
        <cylinderGeometry args={[110, 110, 26, 48, 1, true]} />
        <meshBasicMaterial map={skyline} side={THREE.BackSide} transparent fog={false} depthWrite={false} toneMapped={false} />
      </mesh>
      {/* moon */}
      <mesh position={[-60, 62, -95]} renderOrder={-7}>
        <circleGeometry args={[4.2, 32]} />
        <meshBasicMaterial color="#f3e6cf" fog={false} toneMapped={false} />
      </mesh>
    </group>
  )
}

/** Everything that never moves, merged into a handful of draw calls. */
function Static() {
  const built = useMemo(() => {
    const solid = new Merge()
    const metal = new Merge()
    const glow = new Merge()
    const hazard = new Merge()
    const blobs = new Merge()
    const pools = new Merge()
    const fence = new Merge()
    const r = rng(42)
    const PLANE = new THREE.PlaneGeometry(1, 1)
    const blob = (x: number, z: number, sx: number, sz = sx, a = 0) => blobs.add(PLANE, '#000', [x, 0.015, z], [-Math.PI / 2, 0, a], [sx, sz, 1])
    const pool = (x: number, z: number, rad: number, color: string, k = 1) =>
      pools.add(PLANE, new THREE.Color(color).multiplyScalar(k), [x, 0.02, z], [-Math.PI / 2, 0, 0], [rad * 2, rad * 2, 1])

    // ---------- fence ----------
    const SEG = 40
    const panelH = 3.4
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2
      const a1 = ((i + 1) / SEG) * Math.PI * 2
      const am = (a0 + a1) / 2
      const x0 = Math.sin(a0) * FENCE_R
      const z0 = Math.cos(a0) * FENCE_R
      const isGate = Math.abs(am) < 0.09 // gap in the south side
      solid.cyl('#3b3631', [x0, panelH / 2 + 0.2, z0], 0.09, panelH + 0.4, [0, 0, 0], 6)
      if (isGate) continue
      const w = 2 * FENCE_R * Math.sin(Math.PI / SEG)
      fence.add(PLANE, '#fff', [Math.sin(am) * FENCE_R * Math.cos(Math.PI / SEG), panelH / 2 + 0.15, Math.cos(am) * FENCE_R * Math.cos(Math.PI / SEG)], [0, am, 0], [w, panelH, 1])
      metal.beam('#57504a', [x0, panelH + 0.2, z0], [Math.sin(a1) * FENCE_R, panelH + 0.2, Math.cos(a1) * FENCE_R], 0.07, true)
      // a few corrugated sheet panels leaning on the fence
      if (r() > 0.72) {
        const rr = FENCE_R - 0.35
        const tint = ['#4a3a2c', '#3c4446', '#5a3220', '#44403a'][Math.floor(r() * 4)]
        solid.box(tint, [Math.sin(am) * rr, 1.5, Math.cos(am) * rr], [w * 0.8, 3, 0.08], [-0.12, am, 0])
      }
    }
    // gate posts with warning lights
    for (const s of [-1, 1]) {
      const a = s * 0.09
      const x = Math.sin(a) * FENCE_R
      const z = Math.cos(a) * FENCE_R
      solid.box('#2c2925', [x, 2.4, z], [0.5, 4.8, 0.5])
      glow.add(cylGeo(8), PALETTE.orange, [x, 4.95, z], [0, 0, 0], [0.22, 0.3, 0.22])
    }

    // ---------- crane (silhouette over the back corner) ----------
    {
      const bx = -15
      const bz = -13.6
      const H = 17
      const s = 0.85
      const corners: [number, number][] = [[-s, -s], [s, -s], [s, s], [-s, s]]
      const col = '#b8661f'
      for (const [cx, cz] of corners) metal.beam(col, [bx + cx, 0, bz + cz], [bx + cx * 0.7, H, bz + cz * 0.7], 0.14)
      for (let y = 0; y < H - 0.5; y += 1.7) {
        for (let k = 0; k < 4; k++) {
          const [ax, az] = corners[k]
          const [cx, cz] = corners[(k + 1) % 4]
          const t0 = 1 - (0.3 * y) / H
          const t1 = 1 - (0.3 * (y + 1.7)) / H
          metal.beam(col, [bx + ax * t0, y, bz + az * t0], [bx + cx * t1, y + 1.7, bz + cz * t1], 0.06)
        }
      }
      // cab + boom pointing over the yard
      solid.box('#3a332b', [bx, H + 0.7, bz], [2, 1.4, 1.8])
      glow.box('#ffcf8a', [bx + 0.6, H + 0.8, bz + 0.91], [0.8, 0.6, 0.02])
      const dir = new THREE.Vector2(0.62, 0.55).normalize()
      const tip: V3 = [bx + dir.x * 15, H + 1.6, bz + dir.y * 15]
      const back: V3 = [bx - dir.x * 5, H + 1.6, bz - dir.y * 5]
      metal.beam(col, [bx, H + 1.5, bz], tip, 0.36)
      metal.beam(col, [bx, H + 1.5, bz], back, 0.36)
      metal.beam(col, [bx, H + 4.2, bz], tip, 0.06)
      metal.beam(col, [bx, H + 4.2, bz], back, 0.06)
      metal.beam(col, [bx, H + 1.4, bz], [bx, H + 4.3, bz], 0.2)
      solid.box('#2a2622', [back[0], H + 0.9, back[2]], [1.6, 1.6, 1.6])
      // hanging magnet over the barrel stack
      const mx = bx + dir.x * 11
      const mz = bz + dir.y * 11
      metal.beam('#222', [mx, H + 1.6, mz], [mx, 8.2, mz], 0.03, true)
      metal.cyl('#3d3a36', [mx, 7.9, mz], 1.1, 0.6, [0, 0, 0], 16)
      glow.cyl(PALETTE.orange, [mx, 7.58, mz], 0.75, 0.04, [0, 0, 0], 16)
    }

    // ---------- live billboard scaffold ----------
    {
      const z = ZONE_BY_ID.live
      const [x0, z0] = z.pos
      for (const lx of [-3.4, 0, 3.4]) {
        for (const lz of [-0.55, 0.55]) metal.cyl('#6b625a', [x0 + lx, 1.9, z0 + lz], 0.08, 3.8, [0, 0, 0], 6)
        metal.beam('#6b625a', [x0 + lx, 0.2, z0 - 0.55], [x0 + lx, 3.6, z0 + 0.55], 0.05, true)
        metal.beam('#6b625a', [x0 + lx, 0.2, z0 + 0.55], [x0 + lx, 3.6, z0 - 0.55], 0.05, true)
        blob(x0 + lx, z0, 2.2)
      }
      for (const y of [1.3, 2.6]) for (const lz of [-0.55, 0.55]) metal.beam('#6b625a', [x0 - 3.4, y, z0 + lz], [x0 + 3.4, y, z0 + lz], 0.05, true)
      solid.box('#2a2724', [x0, 3.8, z0], [8.9, 0.16, 1.7]) // deck
      // handrail
      metal.beam('#8a7f73', [x0 - 4.4, 4.6, z0 + 0.8], [x0 + 4.4, 4.6, z0 + 0.8], 0.05, true)
      solid.box('#1d1b19', [x0, SCREEN.center[1], z0], [SCREEN.w + 0.5, SCREEN.h + 0.5, 0.45]) // frame
      solid.box('#141210', [x0, SCREEN.center[1] + SCREEN.h / 2 + 0.55, z0], [3.2, 0.7, 0.3]) // header
      glow.box(PALETTE.orange, [x0, SCREEN.center[1] + SCREEN.h / 2 + 0.55, z0 + 0.16], [3.0, 0.08, 0.02])
      // top flood lights aimed down at the screen
      for (const lx of [-3, -1, 1, 3]) {
        solid.box('#222', [x0 + lx, SCREEN.center[1] + SCREEN.h / 2 + 0.35, z0 + 0.6], [0.45, 0.25, 0.35], [0.5, 0, 0])
        glow.box('#ffe2b8', [x0 + lx, SCREEN.center[1] + SCREEN.h / 2 + 0.24, z0 + 0.76], [0.36, 0.04, 0.2], [0.5, 0, 0])
      }
      pool(x0, z0 + 3.2, 6.5, PALETTE.orange, 0.32)
    }

    // ---------- snack heap with a hopper and glowing chute ----------
    {
      const z = ZONE_BY_ID.snack
      const f = facing(z.pos[0], z.pos[1])
      const ico = new THREE.IcosahedronGeometry(1, 1)
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2
        const d = i === 0 ? 0 : 1.3
        solid.add(ico, ['#3a3029', '#2e2a26', '#45362a'][i % 3], f.p(Math.cos(a) * d, 0.2, Math.sin(a) * d - 0.4), [r(), r(), r()], [1.5 + r() * 0.5, 1.1 + (i === 0 ? 0.6 : 0), 1.5 + r() * 0.4])
      }
      const bright = ['#d23b2f', '#2f7bd2', '#f2c230', '#3fae5a', '#e8e2d6', '#ff7a1a', '#7a3fd2', '#3be2ff', '#ff5d8f']
      for (let i = 0; i < 70; i++) {
        const a = r() * Math.PI * 2
        const d = Math.sqrt(r()) * 2.3
        const h = 1.85 * (1 - (d / 2.5) ** 1.6) + 0.15
        const c = bright[Math.floor(r() * bright.length)]
        const p = f.p(Math.cos(a) * d, h, Math.sin(a) * d - 0.4)
        const rot: V3 = [r() * 3, r() * 3, r() * 3]
        if (r() > 0.5) solid.box(c, p, [0.25 + r() * 0.35, 0.12 + r() * 0.25, 0.2 + r() * 0.3], rot)
        else solid.cyl(c, p, 0.08 + r() * 0.1, 0.3 + r() * 0.3, rot, 8)
      }
      // hopper on legs behind the heap
      const hp = f.p(0, 3.6, -1.9)
      for (const [lx, lz] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]) metal.beam('#6a5a48', f.p(lx, 0, -1.9 + lz), f.p(lx * 0.8, 3.4, -1.9 + lz * 0.8), 0.12)
      metal.add(new THREE.CylinderGeometry(1.35, 0.45, 1.6, 4, 1, true), '#7c4b2a', hp, [0, f.a + Math.PI / 4, 0])
      metal.add(new THREE.CylinderGeometry(1.35, 0.45, 1.6, 4, 1, true), '#4a3020', hp, [0, f.a + Math.PI / 4, 0], [0.97, 0.99, 0.97])
      // chute from hopper down to the front of the heap
      const a0 = new THREE.Vector3(...f.p(0, 2.7, -1.6))
      const a1 = new THREE.Vector3(...f.p(0, 0.35, 2.4))
      const mid = a0.clone().lerp(a1, 0.5)
      const len = a0.distanceTo(a1)
      const pitch = Math.atan2(a0.y - a1.y, Math.hypot(a1.x - a0.x, a1.z - a0.z))
      metal.box('#8a5a32', [mid.x, mid.y, mid.z], [0.9, 0.08, len], [pitch, f.a, 0])
      glow.box(PALETTE.amber, [mid.x, mid.y + 0.05, mid.z], [0.34, 0.02, len * 0.96], [pitch, f.a, 0])
      for (const s of [-1, 1]) {
        const off = new THREE.Vector3(Math.cos(f.a) * 0.45 * s, 0.15, -Math.sin(f.a) * 0.45 * s)
        metal.box('#6a4428', [mid.x + off.x, mid.y + off.y, mid.z + off.z], [0.06, 0.32, len], [pitch, f.a, 0])
      }
      // glowing mouth
      glow.add(new THREE.TorusGeometry(0.55, 0.06, 6, 20), PALETTE.amber, [a1.x, 0.4, a1.z], [0, f.a, 0])
      blob(z.pos[0], z.pos[1], 7)
    }

    // ---------- charging dock: pylon, pad, post ----------
    {
      const z = ZONE_BY_ID.charge
      const f = CHARGE.f
      const H = 10
      const legs: [number, number][] = [[-1.1, -1.1], [1.1, -1.1], [1.1, 1.1], [-1.1, 1.1]]
      for (const [lx, lz] of legs) metal.beam('#8c939a', f.p(lx, 0, lz), f.p(lx * 0.18, H, lz * 0.18), 0.12)
      for (let y = 0; y < H - 1; y += 1.4) {
        const k0 = 1 - (0.82 * y) / H
        const k1 = 1 - (0.82 * (y + 1.4)) / H
        for (let i = 0; i < 4; i++) {
          const [ax, az] = legs[i]
          const [bx2, bz2] = legs[(i + 1) % 4]
          metal.beam('#8c939a', f.p(ax * k0, y, az * k0), f.p(bx2 * k1, y + 1.4, bz2 * k1), 0.05)
        }
      }
      for (const [y, w] of [[7.2, 2.6], [8.8, 1.8]] as [number, number][]) {
        metal.beam('#8c939a', f.p(-w, y, 0), f.p(w, y, 0), 0.14)
        for (const s of [-1, 1]) {
          for (let k = 0; k < 3; k++) solid.cyl('#d9e6ea', f.p(s * w, y - 0.18 - k * 0.16, 0), 0.13 - k * 0.01, 0.08, [0, 0, 0], 10)
          glow.add(new THREE.SphereGeometry(0.11, 10, 8), PALETTE.cyan, f.p(s * w, y - 0.7, 0))
        }
      }
      glow.add(new THREE.SphereGeometry(0.18, 12, 8), PALETTE.cyan, f.p(0, H + 0.2, 0))
      // cable: from the pylon base, along the ground, up the charge post
      const [px, pz] = STANDS.charge
      const toPad = new THREE.Vector2(px - z.pos[0], pz - z.pos[1]).normalize()
      const postX = px + toPad.y * 1.9
      const postZ = pz - toPad.x * 1.9
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(...f.p(0.6, 6.8, 0)),
        new THREE.Vector3(...f.p(0.9, 3.5, 0.7)),
        new THREE.Vector3(...f.p(1.2, 0.12, 1.4)),
        new THREE.Vector3((z.pos[0] + postX) / 2, 0.1, (z.pos[1] + postZ) / 2),
        new THREE.Vector3(postX, 0.1, postZ),
        new THREE.Vector3(postX, 1.2, postZ),
      ])
      solid.add(new THREE.TubeGeometry(curve, 48, 0.07, 6, false), '#151515')
      solid.box('#2a2d31', [postX, 1.1, postZ], [0.55, 2.2, 0.55])
      glow.box(PALETTE.cyan, [postX + toPad.x * 0.28, 1.55, postZ + toPad.y * 0.28], [0.34, 0.5, 0.34])
      // pad the bot parks on
      metal.cyl('#34383c', [px, 0.04, pz], 1.6, 0.08, [0, 0, 0], 32)
      glow.add(new THREE.TorusGeometry(1.25, 0.04, 4, 40), PALETTE.cyan, [px, 0.09, pz], [-Math.PI / 2, 0, 0])
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        glow.box(PALETTE.cyan, [px + Math.sin(a) * 0.9, 0.09, pz + Math.cos(a) * 0.9], [0.06, 0.01, 0.22], [0, a, 0])
      }
      pool(px, pz, 4.5, PALETTE.cyan, 0.35)
      blob(z.pos[0], z.pos[1], 4)
    }

    // ---------- play pad: platform, ramp, trampoline ----------
    {
      const z = ZONE_BY_ID.play
      const f = PLAY.f
      solid.box('#2c2a28', f.p(0, 0.5, -0.3), [4.6, 1, 4], [0, f.a, 0])
      hazard.box('#fff', f.p(0, 0.5, 1.71), [4.6, 0.3, 0.02], [0, f.a, 0])
      hazard.box('#fff', f.p(0, 0.5, -2.31), [4.6, 0.3, 0.02], [0, f.a, 0])
      // ramp down towards the plaza
      const rampLen = 2.6
      const rampAng = Math.atan2(1, rampLen)
      solid.box('#3a352f', f.p(-1.3, 0.5, 1.7 + rampLen / 2 - 0.05), [1.6, 0.12, Math.hypot(rampLen, 1)], [rampAng, f.a, 0])
      glow.box(PALETTE.pink, f.p(-1.3, 0.57, 1.7 + rampLen / 2 - 0.05), [0.08, 0.02, Math.hypot(rampLen, 1) * 0.95], [rampAng, f.a, 0])
      // trampoline
      const tp = PLAY.tramp
      metal.cyl('#5a5048', [tp[0], 1.25, tp[2]], 1.35, 0.5, [0, 0, 0], 24)
      solid.cyl('#ff5d8f', [tp[0], 1.51, tp[2]], 1.15, 0.03, [0, 0, 0], 24)
      glow.add(new THREE.TorusGeometry(1.32, 0.04, 4, 32), PALETTE.pink, [tp[0], 1.52, tp[2]], [-Math.PI / 2, 0, 0])
      // corner posts with pink lights
      for (const [lx, lz] of [[-2.2, -2.2], [2.2, -2.2], [2.2, 1.6], [-2.2, 1.6]]) {
        metal.cyl('#5d564f', f.p(lx, 1.9, lz), 0.07, 1.8, [0, 0, 0], 6)
        glow.add(new THREE.SphereGeometry(0.13, 10, 8), PALETTE.pink, f.p(lx, 2.85, lz))
      }
      pool(z.pos[0], z.pos[1], 5, PALETTE.pink, 0.3)
      blob(z.pos[0], z.pos[1], 6.5)
    }

    // ---------- hall of bots podium ----------
    {
      const z = ZONE_BY_ID.leaderboard
      const f = PODIUM.f
      const tops = ['#d9a640', '#a8b0b6', '#b0703a']
      PODIUM.spots.forEach((s, i) => {
        solid.box('#2b2825', f.p(s.lx, s.h / 2, 0), [1.6, s.h, 1.6], [0, f.a, 0])
        metal.box(tops[i], f.p(s.lx, s.h + 0.03, 0), [1.66, 0.06, 1.66], [0, f.a, 0])
        glow.box(tops[i], f.p(s.lx, s.h - 0.15, 0.81), [0.5, 0.06, 0.02], [0, f.a, 0])
      })
      // arch behind
      for (const s of [-1, 1]) metal.box('#3b3530', f.p(s * 3.1, 2.6, -1.3), [0.3, 5.2, 0.3], [0, f.a, 0])
      metal.box('#3b3530', f.p(0, 5.3, -1.3), [6.6, 0.35, 0.35], [0, f.a, 0])
      for (let i = 0; i < 11; i++) glow.add(new THREE.SphereGeometry(0.08, 8, 6), i % 2 ? PALETTE.gold : '#fff0cf', f.p(-2.9 + i * 0.58, 5.1, -1.12))
      pool(z.pos[0], z.pos[1], 5, PALETTE.gold, 0.28)
      blob(z.pos[0], z.pos[1], 5.5)
    }

    // ---------- egg nest in the plaza ----------
    metal.cyl('#3b352f', [0, 0.03, 0], NEST_R, 0.06, [0, 0, 0], 40)
    hazard.add(new THREE.CylinderGeometry(NEST_R + 0.01, NEST_R + 0.01, 0.07, 40, 1, true), '#fff', [0, 0.035, 0])
    pool(0, 0, 3.2, PALETTE.amber, 0.5)

    // ---------- lamps: string lights between them ----------
    const pts = LAMPS.map(([x, z]) => new THREE.Vector3(x, 7.4, z))
    const wire: number[] = []
    const bulbs = new Merge()
    const bulbGeo = new THREE.IcosahedronGeometry(0.075, 1)
    const bulbColors = ['#ffcf7a', '#ffe9c4', '#ffb347', '#ffcf7a', PALETTE.cyan, '#ffe9c4', PALETTE.pink]
    let bi = 0
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      const N = 18
      let prev = a.clone()
      for (let k = 1; k <= N; k++) {
        const t = k / N
        const p = a.clone().lerp(b, t)
        p.y -= Math.sin(t * Math.PI) * 1.0
        wire.push(prev.x, prev.y, prev.z, p.x, p.y, p.z)
        prev = p
        if (k < N && k % 2 === 0) bulbs.add(bulbGeo, bulbColors[bi++ % bulbColors.length], [p.x, p.y - 0.1, p.z])
      }
    }
    for (const [x, z] of LAMPS) {
      pool(x, z, 4.6, PALETTE.sodium, 0.42)
      blob(x, z, 1.4)
    }

    // ---------- scrap around the edge (procedural sheets, pipes, beams) ----------
    for (let i = 0; i < 46; i++) {
      const a = r() * Math.PI * 2
      const d = 17.9 + r() * 2
      const x = Math.sin(a) * d
      const z = Math.cos(a) * d
      if (Math.abs(a - Math.PI * 2) < 0.2 || a < 0.2) continue // keep gate clear
      const k = r()
      if (k < 0.35) metal.cyl(['#5b4b3c', '#47505a', '#6a3a22'][i % 3], [x, 0.35, z], 0.32, 2.4 + r() * 2, [Math.PI / 2, a + (r() - 0.5), 0], 10)
      else if (k < 0.65) solid.box(['#4a3a2c', '#3c4446', '#5a3220', '#2f3a33'][i % 4], [x, 0.06 + r() * 0.3, z], [1.4 + r(), 0.08, 1 + r()], [(r() - 0.5) * 0.5, r() * 3, (r() - 0.5) * 0.5])
      else metal.beam('#5d5650', [x, 0.1, z], [x + (r() - 0.5) * 2, 0.6 + r(), z + (r() - 0.5) * 2], 0.16)
      blob(x, z, 2.2)
    }
    // covered car blob
    blob(COVERED_CAR.x, COVERED_CAR.z, 4.5, 11, -COVERED_CAR.rot)
    // zone slabs get a faint coloured pool so each place reads at a glance
    for (const z of ZONES) if (z.id === 'snack') pool(STANDS.snack[0], STANDS.snack[1], 4.2, PALETTE.amber, 0.25)

    const wireGeo = new THREE.BufferGeometry()
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3))
    return {
      solid: solid.build(), metal: metal.build(), glow: glow.build(), hazard: hazard.build(), blobs: blobs.build(),
      pools: pools.build(), fence: fence.build(), bulbs: bulbs.build(), wire: wireGeo,
    }
  }, [])

  // bulbs fade out near the camera so they never fill the screen as big blobs
  const bulbMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexColors: true,
        vertexShader: 'varying vec3 vC; varying float vD; void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'varying vec3 vC; varying float vD; void main(){ gl_FragColor = vec4(vC * 1.6, smoothstep(3.0, 7.0, vD)); \n#include <colorspace_fragment>\n }',
      }),
    [],
  )
  const tex = useMemo(() => {
    const fence = makeFenceTexture()
    fence.repeat.set(3.2, 3)
    const stripe = makeStripeTexture()
    stripe.repeat.set(6, 1)
    return { ground: makeGroundTexture(), blob: makeBlobTexture(), glow: makeGlowTexture(), fence, stripe }
  }, [])

  useEffect(() => () => {
    Object.values(built).forEach((g) => g?.dispose())
  }, [built])

  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[GROUND_SIZE, GROUND_SIZE]} />
        <meshStandardMaterial map={tex.ground} roughness={0.93} metalness={0.05} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, 0]}>
        <circleGeometry args={[150, 32]} />
        <meshStandardMaterial color="#110f0d" roughness={1} />
      </mesh>
      {built.solid && (
        <mesh geometry={built.solid}>
          <meshStandardMaterial vertexColors roughness={0.82} metalness={0.15} />
        </mesh>
      )}
      {built.metal && (
        <mesh geometry={built.metal}>
          <meshStandardMaterial vertexColors roughness={0.5} metalness={0.7} />
        </mesh>
      )}
      {built.glow && (
        <mesh geometry={built.glow}>
          <meshBasicMaterial vertexColors toneMapped={false} />
        </mesh>
      )}
      {built.hazard && (
        <mesh geometry={built.hazard}>
          <meshStandardMaterial map={tex.stripe} roughness={0.7} metalness={0.2} />
        </mesh>
      )}
      {built.fence && (
        <mesh geometry={built.fence}>
          <meshStandardMaterial map={tex.fence} alphaTest={0.45} side={THREE.DoubleSide} color="#8e8579" metalness={0.6} roughness={0.5} />
        </mesh>
      )}
      {built.blobs && (
        <mesh geometry={built.blobs} renderOrder={1}>
          <meshBasicMaterial map={tex.blob} transparent depthWrite={false} opacity={0.75} color="#000" />
        </mesh>
      )}
      {built.pools && (
        <mesh geometry={built.pools} renderOrder={2}>
          <meshBasicMaterial map={tex.glow} vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
      )}
      {/* soft beam down onto the nest */}
      <mesh position={[0, 4.5, 0]} renderOrder={3}>
        <cylinderGeometry args={[0.5, 2.1, 9, 24, 1, true]} />
        <meshBasicMaterial color={PALETTE.amber} opacity={0.07} transparent depthWrite={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      {built.bulbs && <mesh geometry={built.bulbs} material={bulbMat} renderOrder={3} />}
      <lineSegments geometry={built.wire}>
        <lineBasicMaterial color="#0c0a09" />
      </lineSegments>
    </group>
  )
}

function CraneBeacon() {
  const ref = useRef<THREE.MeshBasicMaterial>(null!)
  useFrame(({ clock }) => {
    ref.current.opacity = clock.elapsedTime % 1.6 < 0.25 ? 1 : 0.08
  })
  return (
    <mesh position={[-15, 22.3, -13.6]}>
      <sphereGeometry args={[0.2, 8, 6]} />
      <meshBasicMaterial ref={ref} color="#ff3b2f" transparent toneMapped={false} fog={false} />
    </mesh>
  )
}

export default function Yard() {
  return (
    <group>
      <Sky />
      <Static />
      <CraneBeacon />
    </group>
  )
}

