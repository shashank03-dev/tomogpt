import { useMemo, useRef, type ReactNode } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { Merge, makeGlowTexture, rng } from './art'
import { toonMat, toonMesh } from './toon'

/** Intro phases. waiting: only the island and the bot on a patterned floor. swoop: camera flies in, world pops in. */
export type IntroPhase = 'waiting' | 'swoop' | 'done'

export const SWOOP_S = 1.15

/** Night floor behind the opening island. */
export const NIGHT = '#1a0f2b'

/** Spring pop from 0.6 to 1 (slight overshoot), t in seconds since this piece's turn. */
export const popScale = (t: number) => (t <= 0 ? 0 : 1 - 0.4 * Math.exp(-9 * t) * Math.cos(15 * t))

/** Wraps part of the world: hidden while waiting, pops in at `delay` seconds into the swoop. */
export function Reveal({ since, delay, rm, children }: { since: () => number | null; delay: number; rm: boolean; children: ReactNode }) {
  const g = useRef<THREE.Group>(null!)
  useFrame(() => {
    const t = since()
    const s = t === null ? 0 : !Number.isFinite(t) || rm ? 1 : popScale(t - delay)
    // while waiting it stays drawn at a speck inside the island so its shaders compile before the swoop
    // (otherwise the first swoop frame stalls on compiling the whole world and the fly-in is skipped)
    g.current.visible = t === null || s > 0.001
    g.current.scale.setScalar(Math.max(s, 0.001))
  })
  return <group ref={g}>{children}</group>
}

/** Deep purple floor: a soft "x" every cell and a faint grid line every 4 cells. */
function patternTexture() {
  const N = 256 // 4 x 4 cells
  const c = document.createElement('canvas')
  c.width = c.height = N
  const g = c.getContext('2d')!
  g.fillStyle = NIGHT
  g.fillRect(0, 0, N, N)
  g.strokeStyle = 'rgba(150,110,230,0.22)'
  g.lineWidth = 1.5
  g.strokeRect(0.75, 0.75, N, N)
  g.strokeStyle = 'rgba(146,92,255,0.75)'
  g.lineWidth = 2.6
  g.lineCap = 'round'
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const x = i * 64 + 32
      const y = j * 64 + 32
      g.beginPath()
      g.moveTo(x - 5, y - 5)
      g.lineTo(x + 5, y + 5)
      g.moveTo(x + 5, y - 5)
      g.lineTo(x - 5, y + 5)
      g.stroke()
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(50, 50)
  t.anisotropy = 8
  return t
}

const R = 3.2
const RIM = new THREE.Color('#f3e8ff')

function islandGeo() {
  const m = new Merge()
  const r = rng(5)
  // warm sandy disc with a darker soil drum
  m.cyl('#b4553a', [0, -0.4, 0], R - 0.05, 0.6, [0, 0, 0], 48)
  m.cyl('#f2a66a', [0, -0.06, 0], R, 0.12, [0, 0, 0], 48)
  // paving stones
  for (let i = 0; i < 10; i++) {
    const a = r() * Math.PI * 2
    const d = 0.8 + r() * 1.9
    m.box(i % 2 ? '#f7b97c' : '#e89566', [Math.sin(a) * d, 0.005, Math.cos(a) * d], [0.5, 0.02, 0.5], [0, r() * 3, 0])
  }
  // grass tufts on the back-left side, under the tree
  for (let i = 0; i < 22; i++) {
    const a = -2.2 + r() * 1.8
    const d = 1.6 + r() * 1.35
    const h = 0.4 + r() * 0.45
    m.add(new THREE.ConeGeometry(0.09, h, 4), ['#c6d14a', '#9fbf3a', '#e0d46a'][i % 3], [Math.sin(a) * d, h / 2, Math.cos(a) * d], [(r() - 0.5) * 0.5, r() * 3, (r() - 0.5) * 0.5])
  }
  // pebbles
  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2
    const d = 2.3 + r() * 0.6
    m.add(new THREE.IcosahedronGeometry(0.16, 0), '#d9cfff', [Math.sin(a) * d, 0.05, Math.cos(a) * d], [r(), r(), r()], [1, 0.5, 1])
  }
  // tree: trunk + pink/orange canopy blobs
  const tx = -1.5
  const tz = -1.2
  m.add(new THREE.CylinderGeometry(0.16, 0.3, 1, 7), '#6b3a4a', [tx, 1.2, tz], [0, 0, 0.08], [1, 2.4, 1])
  m.beam('#6b3a4a', [tx + 0.05, 1.8, tz], [tx + 0.9, 2.7, tz + 0.2], 0.12)
  const blobs: [number, number, number, number, string][] = [
    [0, 3.2, 0, 1.25, '#ff8fa3'],
    [1.0, 3.0, 0.4, 0.95, '#ffa07a'],
    [-0.8, 2.9, 0.3, 0.9, '#f2709c'],
    [0.3, 3.9, -0.3, 0.9, '#ffb38a'],
    [-0.2, 2.6, 0.9, 0.7, '#ff7f9e'],
    [0.9, 2.5, -0.6, 0.65, '#e55f8a'],
  ]
  for (const [x, y, z, s, col] of blobs) m.add(new THREE.IcosahedronGeometry(1, 1), col, [tx + x, y, tz + z], [r(), r(), r()], [s, s * 0.85, s])
  // lamp post
  const lx = -2.1
  const lz = 0.9
  m.cyl('#3b2f6b', [lx, 0.12, lz], 0.24, 0.24, [0, 0, 0], 8)
  m.cyl('#e0884e', [lx, 1.2, lz], 0.08, 2.2, [0, 0, 0], 8)
  m.box('#3b2f6b', [lx, 2.35, lz], [0.42, 0.1, 0.42])
  m.add(new THREE.ConeGeometry(0.34, 0.3, 4), '#3b2f6b', [lx, 2.95, lz], [0, Math.PI / 4, 0])
  // wooden board behind the bot
  for (const sx of [-1, 1]) m.box('#4a3b7a', [0.6 + sx * 1.1, 0.8, -2.2], [0.16, 1.6, 0.16])
  for (const y of [0.75, 1.15, 1.5]) m.box('#7a5a7a', [0.6, y, -2.22], [2.3, 0.26, 0.06])
  return m.build()!
}

/**
 * The opening diorama: a small warm island with a glowing rim on a dark patterned floor, the bot on it
 * under a pink tree and a lamp post. The island sinks away and the floor fades as the world grows in.
 */
export function Diorama({ phase, since, rm }: { phase: () => IntroPhase; since: () => number | null; rm: boolean }) {
  const floorMat = useMemo(() => new THREE.MeshBasicMaterial({ map: patternTexture(), transparent: true, depthWrite: false, fog: false }), [])
  const island = useMemo(() => {
    const mesh = toonMesh(islandGeo(), { vertexColors: true, outline: 0.025, hole: false, fog: false })
    mesh.receiveShadow = true
    mesh.castShadow = true
    mesh.traverse((c) => (c.raycast = () => {}))
    return mesh
  }, [])
  const glow = useMemo(makeGlowTexture, [])
  const rimMat = useMemo(() => new THREE.MeshBasicMaterial({ color: RIM.clone(), toneMapped: false, fog: false }), [])
  const haloMat = useMemo(() => new THREE.MeshBasicMaterial({ map: glow, color: '#9d6bff', transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, fog: false, blending: THREE.AdditiveBlending }), [glow])
  const bulbMat = useMemo(() => toonMat({ color: '#ffd27a', emissive: '#ffb347', fog: false, hole: false }), [])
  const root = useRef<THREE.Group>(null!)
  const isl = useRef<THREE.Group>(null!)
  useFrame((state) => {
    const p = phase()
    const t = since()
    // reduced motion: gone at once, under the Intro's veil
    if (p === 'done' || (t !== null && (rm || t > SWOOP_S + 0.4))) {
      root.current.visible = false
      return
    }
    root.current.visible = true
    const k = p === 'waiting' || t === null ? 0 : THREE.MathUtils.clamp(t / SWOOP_S, 0, 1)
    const fade = 1 - THREE.MathUtils.smoothstep(k, 0.35, 1)
    floorMat.opacity = fade
    haloMat.opacity = 0.85 * fade * (rm ? 1 : 0.9 + 0.1 * Math.sin(state.clock.elapsedTime * 2))
    rimMat.color.set(RIM).multiplyScalar(fade)
    // the island drops just under the world's ground once that has grown in
    isl.current.position.y = -THREE.MathUtils.smoothstep(k, 0.25, 0.8) * 1.2
  })
  return (
    <group ref={root}>
      <mesh rotation={[-Math.PI / 2, 0, 0.62]} position={[0, -0.7, 0]} material={floorMat} renderOrder={-1} raycast={() => {}}>
        <planeGeometry args={[400, 400]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.68, 0]} material={haloMat} renderOrder={-1} raycast={() => {}}>
        <planeGeometry args={[R * 3.4, R * 3.4]} />
      </mesh>
      <group ref={isl}>
        <primitive object={island} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0, 0]} material={rimMat} raycast={() => {}}>
          <torusGeometry args={[R + 0.02, 0.055, 6, 72]} />
        </mesh>
        <mesh position={[-2.1, 2.62, 0.9]} material={bulbMat} raycast={() => {}}>
          <boxGeometry args={[0.3, 0.42, 0.3]} />
        </mesh>
        <sprite position={[-2.1, 2.62, 0.9]} scale={[2.4, 2.4, 1]} raycast={() => {}}>
          <spriteMaterial map={glow} color="#ffb347" transparent opacity={0.7} depthWrite={false} toneMapped={false} fog={false} blending={THREE.AdditiveBlending} />
        </sprite>
        <pointLight position={[-1.6, 2.4, 1.2]} color="#ff9a52" intensity={14} distance={9} decay={1.6} />
      </group>
    </group>
  )
}
