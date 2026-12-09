import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng } from './art'
import { CANS, COVERED_CAR, GENERATOR, JERRY, LAMPS, MPU, ZONE_BY_ID } from './layout'

const url = (id: string) => `/models/${id}/${id}_1k.gltf`
export const MODEL_IDS = [
  'barrel_03', 'old_tyre', 'old_military_crate', 'metal_trash_can', 'covered_car', 'street_lamp_01', 'portable_generator',
  'cardboard_box_01', 'rusted_wheel_rim_01', 'utility_box_01', 'metal_jerrycan', 'plastic_crate_03',
] as const
type ModelId = (typeof MODEL_IDS)[number]
MODEL_IDS.forEach((id) => useGLTF.preload(url(id)))

/** [x, y, z, rotY, scale(1 = real size), rotX, rotZ] */
type Place = [number, number, number, number, number?, number?, number?]

interface Baked {
  geometry: THREE.BufferGeometry
  material: THREE.Material
}

/** Flattens a glTF scene into one geometry per material, transforms baked in. */
const swapped = new Map<THREE.Material, THREE.Material>()
function bake(scene: THREE.Object3D): Baked[] {
  scene.updateMatrixWorld(true)
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>()
  scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    let mat = Array.isArray(m.material) ? m.material[0] : m.material
    // glass with transmission forces an extra full-scene render pass every frame: use plain transparency instead
    const pm = mat as THREE.MeshPhysicalMaterial
    if (pm.isMeshPhysicalMaterial && pm.transmission > 0) {
      if (!swapped.has(pm)) {
        const std = new THREE.MeshStandardMaterial({ color: pm.color, roughness: 0.1, metalness: 0, transparent: true, opacity: 0.35, name: pm.name, side: pm.side })
        swapped.set(pm, std)
      }
      mat = swapped.get(pm)!
    }
    const g = m.geometry.clone()
    g.applyMatrix4(m.matrixWorld)
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'tangent'].includes(k)) g.deleteAttribute(k)
    if (!byMat.has(mat)) byMat.set(mat, [])
    byMat.get(mat)!.push(g)
  })
  const out: Baked[] = []
  byMat.forEach((geos, material) => {
    const sameAttrs = geos.every((g) => Object.keys(g.attributes).sort().join() === Object.keys(geos[0].attributes).sort().join())
    const allIndexed = geos.every((g) => !!g.index)
    const merged = geos.length === 1 ? geos[0] : sameAttrs ? mergeGeometries(allIndexed ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g))) : null
    if (merged) merged.morphAttributes = {}
    if (merged) out.push({ geometry: merged, material })
    else geos.forEach((g) => out.push({ geometry: g, material }))
  })
  return out
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()

function Prop({ id, at, tweak }: { id: ModelId; at: Place[]; tweak?: (m: THREE.Material) => THREE.Material }) {
  const gltf = useGLTF(url(id))
  const baked = useMemo(() => {
    const b = bake(gltf.scene)
    return tweak ? b.map((x) => ({ ...x, material: tweak(x.material) })) : b
  }, [gltf, tweak])
  const refs = useRef<(THREE.InstancedMesh | null)[]>([])
  useLayoutEffect(() => {
    for (const im of refs.current) {
      if (!im) continue
      at.forEach(([x, y, z, ry, s = 1, rx = 0, rz = 0], i) => {
        _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.setScalar(s * MPU))
        im.setMatrixAt(i, _m)
      })
      im.instanceMatrix.needsUpdate = true
      im.computeBoundingSphere()
    }
  }, [at, baked])
  useEffect(() => () => baked.forEach((b) => b.geometry.dispose()), [baked])
  return (
    <group>
      {baked.map((b, i) => (
        <instancedMesh key={i} ref={(r) => { refs.current[i] = r }} args={[b.geometry, b.material, at.length]} />
      ))}
    </group>
  )
}

/** Props that fade out when they block the camera's view of the bot. World updates `fade` every frame. */
export interface Occluder { x: number; z: number; r: number; mats: THREE.Material[]; k: number }
export const OCCLUDERS: Occluder[] = []

function Fadeable({ id, at, r, tweak }: { id: ModelId; at: Place; r: number; tweak?: (m: THREE.Material) => THREE.Material }) {
  const gltf = useGLTF(url(id))
  const parts = useMemo(() => {
    const b = bake(gltf.scene)
    return b.map((x) => {
      const m = (tweak ? tweak(x.material) : x.material).clone()
      m.userData.baseOpacity = m.opacity
      m.userData.baseTransparent = m.transparent
      return { geometry: x.geometry, material: m }
    })
  }, [gltf, tweak])
  useEffect(() => {
    const o: Occluder = { x: at[0], z: at[2], r, mats: parts.map((p) => p.material), k: 1 }
    OCCLUDERS.push(o)
    return () => {
      OCCLUDERS.splice(OCCLUDERS.indexOf(o), 1)
      parts.forEach((p) => p.material.dispose())
    }
  }, [at, r, parts])
  const [x, y, z, ry, s = 1] = at
  return (
    <group position={[x, y, z]} rotation={[0, ry, 0]} scale={s * MPU}>
      {parts.map((p, i) => (
        <mesh key={i} geometry={p.geometry} material={p.material} />
      ))}
    </group>
  )
}

// warm glowing lamp heads
const lampTweak = (m: THREE.Material) => {
  const sm = m as THREE.MeshStandardMaterial
  if (/bulb|glass/.test(m.name)) {
    const c = sm.clone()
    c.emissive = new THREE.Color('#ffb060')
    c.emissiveIntensity = /bulb/.test(m.name) ? 6 : 1.6
    c.toneMapped = false
    return c
  }
  return m
}

export default function Models() {
  const P = useMemo(() => {
    const r = rng(9)
    const ring = (n: number, r0: number, r1: number, skip: (a: number) => boolean) => {
      const out: [number, number, number][] = []
      let guard = 0
      while (out.length < n && guard++ < 500) {
        const a = r() * Math.PI * 2
        if (skip(a)) continue
        const d = r0 + r() * (r1 - r0)
        out.push([Math.sin(a) * d, Math.cos(a) * d, r() * Math.PI * 2])
      }
      return out
    }
    const gate = (a: number) => a < 0.25 || a > Math.PI * 2 - 0.25
    const barrels: Place[] = []
    const tyres: Place[] = []
    const crates: Place[] = []
    const cans: Place[] = []
    const boxes: Place[] = []
    const rims: Place[] = []
    const jerry: Place[] = []
    const plastic: Place[] = []

    // barrel stack under the crane magnet
    const [bx, bz] = [-8.5, -12]
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      barrels.push([bx + Math.cos(a) * 1.0, 0, bz + Math.sin(a) * 1.0, r() * 6])
    }
    barrels.push([bx, 0, bz, 1.2])
    barrels.push([bx + 0.3, 0.93 * MPU, bz - 0.2, 0.4])
    barrels.push([bx - 0.4, 0.93 * MPU, bz + 0.6, 2.1])
    barrels.push([bx + 0.4, 0.32 * MPU, bz + 1.9, 0.3, 1, Math.PI / 2, 0]) // one tipped over
    // tyre stack at the west edge
    const [tx, tz] = [-15.4, 2.4]
    for (let k = 0; k < 4; k++) tyres.push([tx + (r() - 0.5) * 0.2, 0.08 * MPU + k * 0.16 * MPU, tz + (r() - 0.5) * 0.2, r() * 6, 1, Math.PI / 2, 0])
    for (let k = 0; k < 3; k++) tyres.push([tx + 1.6 + (r() - 0.5) * 0.2, 0.08 * MPU + k * 0.16 * MPU, tz - 1.1, r() * 6, 1, Math.PI / 2, 0])
    tyres.push([tx + 0.6, 0.3 * MPU, tz + 1.7, 0.6]) // leaning upright
    // crate stack at the east edge
    const [cx, cz] = [15.2, 2.6]
    crates.push([cx, 0, cz, 0.2], [cx - 0.5, 0, cz + 1.8, 1.4], [cx + 0.1, 0.36 * MPU, cz + 0.2, 0.5], [cx - 1.6, 0, cz - 0.6, 2.4])
    // outer ring clutter (outside the drivable circle, inside the fence)
    for (const [x, z, a] of ring(18, 18.2, 19.6, gate)) (r() > 0.5 ? barrels : tyres).push(r() > 0.5 ? [x, 0, z, a] : [x, 0.08 * MPU, z, a, 1, Math.PI / 2, 0])
    for (const [x, z, a] of ring(6, 18.2, 19.4, gate)) crates.push([x, 0, z, a])
    for (const [x, z, a] of ring(4, 18, 19.6, gate)) rims.push([x, 0.075 * MPU, z, a, 1, Math.PI / 2, 0])
    for (const [x, z, a] of ring(3, 18, 19.6, gate)) boxes.push([x, 0, z, a])
    for (const [x, z, a] of ring(2, 18, 19.6, gate)) plastic.push([x, 0, z, a])
    // snack heap garnish
    const sn = ZONE_BY_ID.snack.pos
    boxes.push([sn[0] - 0.4, 0, sn[1] + 3.3, 0.3], [sn[0] - 0.4, 0.34 * MPU, sn[1] + 3.25, 0.9])
    plastic.push([sn[0] - 0.6, 0, sn[1] - 3.4, 1.2], [sn[0] - 0.6, 0.27 * MPU, sn[1] - 3.4, 1.0])
    // jerrycans by the pylon, cans around the plaza edge
    jerry.push([JERRY[0] - 0.3, 0, JERRY[1], 0.3], [JERRY[0] + 0.3, 0, JERRY[1] - 0.2, 0.1])
    for (const [x, z] of CANS) cans.push([x, 0, z, r() * 6])
    return {
      barrels, tyres, crates, cans, boxes, rims, jerry, plastic,
      lamps: LAMPS.map(([x, z]) => [x, 0, z, Math.atan2(-x, -z)] as Place),
      car: [[COVERED_CAR.x, 0, COVERED_CAR.z, COVERED_CAR.rot]] as Place[],
      generator: [[GENERATOR[0], 0, GENERATOR[1], -1.1]] as Place[],
      utility: [[-0.9, 0, 14.4, Math.PI], [0.6, 0, 14.6, Math.PI + 0.1], [2.0, 0, 14.3, Math.PI - 0.15]] as Place[],
    }
  }, [])
  return (
    <group>
      {P.lamps.map((p, i) => (
        <Fadeable key={`l${i}`} id="street_lamp_01" at={p} r={0.5} tweak={lampTweak} />
      ))}
      {P.cans.map((p, i) => (
        <Fadeable key={`c${i}`} id="metal_trash_can" at={p} r={0.8} />
      ))}
      <Prop id="covered_car" at={P.car} />
      <Prop id="barrel_03" at={P.barrels} />
      <Prop id="old_tyre" at={P.tyres} />
      <Prop id="old_military_crate" at={P.crates} />
      <Prop id="cardboard_box_01" at={P.boxes} />
      <Prop id="rusted_wheel_rim_01" at={P.rims} />
      <Prop id="metal_jerrycan" at={P.jerry} />
      <Prop id="plastic_crate_03" at={P.plastic} />
      <Prop id="portable_generator" at={P.generator} />
      <Prop id="utility_box_01" at={P.utility} />
    </group>
  )
}
