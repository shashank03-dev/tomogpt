import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export const INK = '#2b1d14'

/** Shared 3-step ramp: shadow, mid, lit. Nearest filter keeps the bands hard. */
export const GRADIENT = (() => {
  const t = new THREE.DataTexture(new Uint8Array([120, 200, 255]), 3, 1, THREE.RedFormat)
  t.minFilter = THREE.NearestFilter
  t.magFilter = THREE.NearestFilter
  t.generateMipmaps = false
  t.needsUpdate = true
  return t
})()

export function toon(color: string, extra: THREE.MeshToonMaterialParameters = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: GRADIENT, ...extra })
}

// Outline width in object units, picked by mesh size so tiny bits get thinner lines.
const WIDTHS = { thin: 0.011, mid: 0.017, thick: 0.024 }
type Width = keyof typeof WIDTHS

const inkMats = new Map<Width, THREE.MeshBasicMaterial>()
function inkMaterial(w: Width) {
  let m = inkMats.get(w)
  if (m) return m
  m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, toneMapped: false })
  const width = WIDTHS[w]
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\n  transformed += normalize( normal ) * ${width.toFixed(4)};`,
    )
  }
  m.customProgramCacheKey = () => 'ink-' + w
  inkMats.set(w, m)
  return m
}

// Hull geometry with welded, smoothed normals so hard edges (boxes, cylinder caps) don't crack open.
const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()
function hullGeometry(src: THREE.BufferGeometry) {
  let g = hullCache.get(src)
  if (g) return g
  const base = new THREE.BufferGeometry()
  base.setAttribute('position', src.attributes.position)
  if (src.index) base.setIndex(src.index)
  g = mergeVertices(base, 1e-4)
  g.computeVertexNormals()
  hullCache.set(src, g)
  return g
}

function skip(mesh: THREE.Mesh) {
  if ((mesh as THREE.InstancedMesh).isInstancedMesh) return true
  if (mesh.userData.noInk || mesh.userData.isInk) return true
  const mat = mesh.material as THREE.Material
  if (Array.isArray(mat)) return true
  if ((mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) return true // glows, eyes, LEDs
  if (mat.transparent) return true // glass
  return false
}

/**
 * Adds an inverted-hull ink outline as a child of every eligible mesh under `root`.
 * Returns a cleanup that removes them again.
 */
export function addInk(root: THREE.Object3D): () => void {
  const added: THREE.Mesh[] = []
  const targets: THREE.Mesh[] = []
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh && !skip(m) && !m.userData.inked) targets.push(m)
  })
  for (const m of targets) {
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere()
    const s = m.scale
    const r = (m.geometry.boundingSphere?.radius ?? 0) * Math.max(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z))
    if (r < 0.035) continue // tiny bolts and rivets stay clean
    const w: Width = r < 0.11 ? 'thin' : r < 0.3 ? 'mid' : 'thick'
    const ink = new THREE.Mesh(hullGeometry(m.geometry), inkMaterial(w))
    ink.userData.isInk = true
    ink.raycast = () => {}
    m.add(ink)
    m.userData.inked = true
    added.push(ink)
  }
  return () => {
    for (const ink of added) {
      ink.parent!.userData.inked = false
      ink.removeFromParent()
    }
  }
}
