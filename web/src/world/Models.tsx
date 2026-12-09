import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng } from './art'
import { FENCE_R, JUNK, MPU, PALETTE, ZONE_BY_ID } from './layout'
import { toonify } from './toon'

// Poly Haven scans, re-shaded as flat toon props: photo maps dropped, one friendly color each.
// Only the barrel stays: the tyre, crates, cans and boxes were 17-20k triangles each and read worse
// than the procedural cartoon junk in Yard.tsx.
const url = (id: string) => `/models/${id}/${id}_1k.gltf`
const COLORS = {
  barrel_03: PALETTE.tomato,
} as const
type ModelId = keyof typeof COLORS
export const MODEL_IDS = Object.keys(COLORS) as ModelId[]
MODEL_IDS.forEach((id) => useGLTF.preload(url(id)))

/** [x, y, z, rotY, scale(1 = real size), rotX, rotZ] */
type Place = [number, number, number, number, number?, number?, number?]

/** Flattens a glTF scene into a single geometry (positions + normals), transforms baked in. */
function bake(scene: THREE.Object3D): THREE.BufferGeometry | null {
  scene.updateMatrixWorld(true)
  const geos: THREE.BufferGeometry[] = []
  scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const g = m.geometry.clone()
    g.applyMatrix4(m.matrixWorld)
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k)
    geos.push(g.index ? g.toNonIndexed() : g)
  })
  if (!geos.length) return null
  const out = geos.length === 1 ? geos[0] : mergeGeometries(geos)
  out.morphAttributes = {}
  return out
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()

function Prop({ id, at }: { id: ModelId; at: Place[] }) {
  const gltf = useGLTF(url(id))
  const geo = useMemo(() => bake(gltf.scene), [gltf])
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: COLORS[id] }), [id])
  useLayoutEffect(() => {
    const im = ref.current
    if (!im) return
    at.forEach(([x, y, z, ry, s = 1, rx = 0, rz = 0], i) => {
      _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.setScalar(s * MPU))
      im.setMatrixAt(i, _m)
    })
    im.instanceMatrix.needsUpdate = true
    im.computeBoundingSphere()
    im.castShadow = true
    // outline thickness is in the model's own units (they are scaled by MPU)
    return toonify(im, { outline: 0.03 / MPU, minSize: 0 })
  }, [at, geo])
  useEffect(() => () => geo?.dispose(), [geo])
  if (!geo) return null
  return <instancedMesh ref={ref} args={[geo, mat, at.length]} raycast={() => {}} />
}

export default function Models() {
  const P = useMemo(() => {
    const r = rng(9)
    const place: Record<ModelId, Place[]> = { barrel_03: [] }
    // garnish around the junk piles
    for (const [x, z, s] of JUNK) {
      const a = r() * Math.PI * 2
      place.barrel_03.push([x + Math.sin(a) * 1.3 * s, 0, z + Math.cos(a) * 1.3 * s, r() * 6, 0.8])
    }
    // a pair by the snack stall
    const sn = ZONE_BY_ID.snack.pos
    place.barrel_03.push([sn[0] - 1.0, 0, sn[1] + 2.9, 0.3, 0.75], [sn[0] - 1.2, 0, sn[1] - 3.0, 1.2, 0.7])
    // a few just inside the fence
    for (let i = 0; i < 6; i++) {
      const a = r() * Math.PI * 2
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.3) continue // keep the gate clear
      const d = FENCE_R - 1.4 - r() * 0.8
      place.barrel_03.push([Math.sin(a) * d, 0, Math.cos(a) * d, r() * 6, 0.8])
    }
    return place
  }, [])
  return (
    <group>
      {MODEL_IDS.map((id) => (P[id].length ? <Prop key={id} id={id} at={P[id]} /> : null))}
    </group>
  )
}
