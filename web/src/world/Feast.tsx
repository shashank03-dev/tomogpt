import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { ParticlePool } from '../pet/kit'
import { Merge } from './art'
import { toonMesh } from './toon'
import type { FeastEvent } from './types'

/** Cut-scene timeline, seconds from the start. */
export const FEAST = { drop: 0.75, eat: 1.9, gone: 2.6, end: 3.5 }

/** One running feeding cut-scene. World keeps it on the sim; Feast and the camera read it. */
export interface FeastRun {
  ev: FeastEvent
  t0: number // performance.now()/1000 at start
  x: number // where the item lands
  z: number
  ate: boolean // eat emote fired
  done: boolean
}

/** Only #rgb / #rrggbb is trusted from the server; anything else falls back to amber. */
const safeColor = (c: string) => new THREE.Color(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c?.trim() ?? '') ? c.trim() : '#ffc145')

const HAND = '"Amatic SC", "Chalkboard SE", cursive'

/** Dark pill with the item name in white hand lettering; the sprite is sized to the text. */
function drawLabel(t: THREE.CanvasTexture, text: string, sprite: THREE.Sprite | null) {
  const c = t.image as HTMLCanvasElement
  const g = c.getContext('2d')!
  g.clearRect(0, 0, c.width, c.height)
  g.font = `700 56px ${HAND}`
  const label = text.length > 28 ? `${text.slice(0, 27)}…` : text
  const w = Math.min(c.width - 8, g.measureText(label).width + 48)
  const x = (c.width - w) / 2
  g.fillStyle = 'rgba(26,15,43,0.85)'
  g.strokeStyle = 'rgba(255,255,255,0.75)'
  g.lineWidth = 3
  g.beginPath()
  g.roundRect(x, 12, w, 72, 36)
  g.fill()
  g.stroke()
  g.fillStyle = '#fff'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(label, c.width / 2, 50)
  t.needsUpdate = true
  if (sprite) sprite.scale.set(3.2, 0.6, 1)
}

/** A small object for each item category, about 0.9 units across, resting on y = 0. */
function shapeGeo(category: string, col: THREE.Color) {
  const m = new Merge()
  const c = col.getStyle()
  const dark = col.clone().multiplyScalar(0.7).getStyle()
  const light = col.clone().lerp(new THREE.Color('#ffffff'), 0.45).getStyle()
  switch (category) {
    case 'food': // round bun
      m.add(new THREE.SphereGeometry(0.45, 14, 10), c, [0, 0.3, 0], [0, 0, 0], [1, 0.62, 1])
      m.cyl(dark, [0, 0.1, 0], 0.44, 0.2, [0, 0, 0], 16)
      for (let i = 0; i < 5; i++) m.add(new THREE.SphereGeometry(0.04, 5, 4), '#fff3d6', [Math.sin(i * 2.3) * 0.22, 0.56, Math.cos(i * 2.3) * 0.2])
      break
    case 'metal': // bolt
      m.cyl(c, [0, 0.12, 0], 0.32, 0.24, [0, 0, 0], 6)
      m.cyl(light, [0, 0.62, 0], 0.13, 0.8, [0, 0, 0], 10)
      for (let i = 0; i < 5; i++) m.add(new THREE.TorusGeometry(0.135, 0.03, 4, 10), dark, [0, 0.4 + i * 0.12, 0], [Math.PI / 2, 0, 0])
      break
    case 'paper': // crumpled ball
      m.add(new THREE.IcosahedronGeometry(0.4, 0), c, [0, 0.38, 0], [0.4, 0.7, 0.2])
      m.add(new THREE.IcosahedronGeometry(0.3, 0), light, [0.12, 0.45, 0.1], [1.2, 0.3, 0.8])
      break
    case 'electronics': // small box with a cable
      m.box(c, [0, 0.25, 0], [0.7, 0.42, 0.5])
      m.box('#1d1b2e', [0, 0.32, 0.26], [0.44, 0.2, 0.02])
      m.add(new THREE.TorusGeometry(0.26, 0.04, 5, 12, Math.PI * 1.3), '#2b1a3f', [0.48, 0.2, 0], [0, Math.PI / 2, 0])
      m.box('#d9cfff', [0.62, 0.06, 0.2], [0.14, 0.1, 0.18])
      break
    case 'cloth': // folded cloth
      for (let i = 0; i < 3; i++) m.box(i % 2 ? light : c, [0, 0.08 + i * 0.13, 0], [0.8 - i * 0.05, 0.12, 0.6 - i * 0.04], [0, i * 0.05, 0])
      break
    case 'plastic': // bottle
      m.cyl(c, [0, 0.35, 0], 0.22, 0.7, [0, 0, 0], 12)
      m.add(new THREE.CylinderGeometry(0.1, 0.22, 0.2, 12), c, [0, 0.8, 0])
      m.cyl(dark, [0, 0.96, 0], 0.11, 0.12, [0, 0, 0], 10)
      m.cyl(light, [0, 0.38, 0], 0.225, 0.22, [0, 0, 0], 12)
      break
    case 'glass': // jar
      m.cyl(light, [0, 0.33, 0], 0.3, 0.66, [0, 0, 0], 14)
      m.cyl(c, [0, 0.25, 0], 0.26, 0.4, [0, 0, 0], 14)
      m.cyl(dark, [0, 0.72, 0], 0.27, 0.12, [0, 0, 0], 14)
      break
    default: // gem
      m.add(new THREE.OctahedronGeometry(0.42, 0), c, [0, 0.45, 0], [0, 0.4, 0], [1, 1.25, 1])
  }
  return m.build()!
}

/**
 * The fed item: drops from the sky near the bot with a floating label, then shrinks into the bot while crumbs fly.
 * Timing lives in FEAST; World starts the run, moves the bot and the camera, and fires the emote.
 */
export default function Feast({ run, bot, fx, rm }: { run: () => FeastRun | null; bot: () => { x: number; y: number; z: number }; fx: ParticlePool; rm: boolean }) {
  const g = useRef<THREE.Group>(null!)
  const label = useRef<THREE.Sprite>(null!)
  const cur = useRef<{ at: number; mesh: THREE.Object3D } | null>(null)
  const crumbT = useRef(0)
  const holder = useMemo(() => new THREE.Group(), [])
  const labelTex = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = 512
    c.height = 96
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }, [])

  useFrame((_, delta) => {
    const r = run()
    if (!r || r.done) {
      g.current.visible = false
      if (cur.current) {
        holder.remove(cur.current.mesh)
        cur.current.mesh.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
        cur.current = null
      }
      return
    }
    if (!cur.current || cur.current.at !== r.ev.at) {
      if (cur.current) holder.remove(cur.current.mesh)
      const mesh = toonMesh(shapeGeo(r.ev.category, safeColor(r.ev.color)), { vertexColors: true, outline: 0.025, hole: false })
      mesh.traverse((o) => {
        o.castShadow = true
        o.raycast = () => {}
      })
      holder.add(mesh)
      cur.current = { at: r.ev.at, mesh }
      drawLabel(labelTex, r.ev.item, label.current)
      const item = r.ev.item
      void document.fonts?.load(`700 56px ${HAND}`).then(() => cur.current?.at === r.ev.at && drawLabel(labelTex, item, label.current))
    }
    g.current.visible = true
    const t = performance.now() / 1000 - r.t0
    const b = bot()
    let y = 0
    let s = 1
    let x = r.x
    let z = r.z
    if (t < FEAST.drop) {
      // fall with a little squash on landing
      const k = t / FEAST.drop
      y = 9 * (1 - k * k)
    } else if (t < FEAST.eat) {
      const k = t - FEAST.drop
      y = Math.abs(Math.sin(k * 7)) * 0.35 * Math.exp(-k * 5)
    } else {
      // shrink into the bot's mouth
      const k = THREE.MathUtils.clamp((t - FEAST.eat) / (FEAST.gone - FEAST.eat), 0, 1)
      const e = k * k
      x = THREE.MathUtils.lerp(r.x, b.x, e)
      z = THREE.MathUtils.lerp(r.z, b.z, e)
      y = THREE.MathUtils.lerp(0, b.y + 1.0, e)
      s = 1 - e
      crumbT.current -= delta
      if (s > 0.05 && crumbT.current <= 0 && !rm) {
        crumbT.current = 0.05
        for (let i = 0; i < 3; i++) {
          fx.spawn({ at: new THREE.Vector3(x, y + 0.3, z), spread: 0.25, vel: new THREE.Vector3((Math.random() - 0.5) * 2.4, 1.2 + Math.random() * 1.6, (Math.random() - 0.5) * 2.4), color: r.ev.color, life: 0.7, size: 0.06 + Math.random() * 0.05 })
        }
      }
    }
    g.current.position.set(x, y, z)
    holder.scale.setScalar(Math.max(s, 0.001))
    holder.rotation.y = t * 1.6
    ;(label.current.material as THREE.SpriteMaterial).opacity = t > FEAST.eat ? Math.max(0, 1 - (t - FEAST.eat) * 4) : Math.min(1, t * 3)
  })

  return (
    <group ref={g} visible={false}>
      <primitive object={holder} />
      <sprite ref={label} position={[0, 1.6, 0]} renderOrder={5} raycast={() => {}}>
        <spriteMaterial map={labelTex} transparent depthTest={false} depthWrite={false} toneMapped={false} fog={false} />
      </sprite>
    </group>
  )
}
