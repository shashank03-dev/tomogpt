import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export const INK = '#2b1d14'

/** 3-step light ramp shared by every toon material. */
let ramp: THREE.DataTexture | null = null
export function toonRamp() {
  if (ramp) return ramp
  const d = new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255])
  ramp = new THREE.DataTexture(d, 3, 1, THREE.RGBAFormat)
  ramp.minFilter = THREE.NearestFilter
  ramp.magFilter = THREE.NearestFilter
  ramp.generateMipmaps = false
  ramp.needsUpdate = true
  return ramp
}

/**
 * See-through hole around the bot: fragments nearer to the camera than the bot, inside a screen circle
 * around it, are dithered away. World updates these every frame; every toon/ink material reads them.
 */
export const HOLE = {
  uHoleOn: { value: 0 },
  uHolePx: { value: new THREE.Vector2() },
  uHoleR: { value: 160 },
  uHoleZ: { value: 0 },
}

const HOLE_VERT_HEAD = 'varying float vHoleZ;\n'
const HOLE_FRAG_HEAD = `uniform float uHoleOn; uniform vec2 uHolePx; uniform float uHoleR; uniform float uHoleZ; varying float vHoleZ;
float holeBayer(vec2 p){ vec2 q = mod(floor(p), 4.0); float i = q.x + q.y * 4.0;
  return mod(i * 7.0 + floor(i / 4.0) * 3.0, 16.0) / 16.0; }
`
const HOLE_FRAG_BODY = `
  if (uHoleOn > 0.5 && vHoleZ < uHoleZ - 1.2) {
    float hr = length(gl_FragCoord.xy - uHolePx);
    float keep = mix(0.12, 1.0, smoothstep(uHoleR * 0.55, uHoleR, hr));
    if (holeBayer(gl_FragCoord.xy) >= keep) discard;
  }
`

function withHole(shader: THREE.WebGLProgramParametersWithUniforms, extraVert = '') {
  Object.assign(shader.uniforms, HOLE)
  shader.vertexShader = HOLE_VERT_HEAD + shader.vertexShader.replace(
    '#include <project_vertex>',
    `#include <project_vertex>\n  vHoleZ = -mvPosition.z;${extraVert}`,
  )
  shader.fragmentShader = HOLE_FRAG_HEAD + shader.fragmentShader.replace('void main() {', `void main() {${HOLE_FRAG_BODY}`)
}

export interface ToonOpts {
  color?: THREE.ColorRepresentation
  vertexColors?: boolean
  map?: THREE.Texture | null
  fog?: boolean
  side?: THREE.Side
  /** Dither away when between the camera and the bot (default true). */
  hole?: boolean
  emissive?: THREE.ColorRepresentation
}

export function toonMat(o: ToonOpts = {}) {
  const m = new THREE.MeshToonMaterial({
    color: o.color ?? '#ffffff',
    vertexColors: !!o.vertexColors,
    map: o.map ?? null,
    gradientMap: toonRamp(),
    fog: o.fog ?? true,
    side: o.side ?? THREE.FrontSide,
    emissive: o.emissive ?? '#000000',
  })
  if (o.hole !== false) {
    m.onBeforeCompile = (s) => withHole(s)
    m.customProgramCacheKey = () => 'toon-hole'
  }
  return m
}

/** Flat ink material for inverted-hull outlines: pushes vertices along their (smoothed) normals. */
export function inkMat(thickness: number, o: { fog?: boolean; hole?: boolean } = {}) {
  const m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, fog: o.fog ?? true })
  const th = { value: thickness }
  m.userData.thickness = th
  m.onBeforeCompile = (s) => {
    s.uniforms.uInk = th
    s.vertexShader = 'uniform float uInk;\n' + s.vertexShader.replace(
      '#include <begin_vertex>',
      // thicker lines further away so the diorama view keeps its linework
      `#include <begin_vertex>
      {
        vec4 _w = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          _w = instanceMatrix * _w;
        #endif
        float _d = -(modelViewMatrix * _w).z;
        transformed += normalize(normal) * uInk * clamp(0.55 + _d * 0.045, 0.7, 2.6);
      }`,
    )
    if (o.hole !== false) withHole(s)
  }
  m.customProgramCacheKey = () => `ink-${o.hole !== false}`
  return m
}

/** Copy of a geometry with one smooth normal per position, so hard-edged hulls don't crack at corners. */
const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()
export function hullGeometry(geo: THREE.BufferGeometry) {
  const hit = hullCache.get(geo)
  if (hit) return hit
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', geo.attributes.position.clone())
  if (geo.index) g.setIndex(geo.index.clone())
  const m = mergeVertices(g, 1e-3)
  m.computeVertexNormals()
  m.computeBoundingSphere()
  hullCache.set(geo, m)
  return m
}

export interface ToonifyOpts {
  /** Outline thickness in world units (before the distance boost). 0 = no outline. */
  outline?: number
  /** Meshes with a bounding radius below this get no outline. */
  minSize?: number
  /** Keep texture maps (otherwise dropped). */
  keepMaps?: boolean
  /** Replace every color with this one. */
  color?: THREE.ColorRepresentation
  fog?: boolean
  hole?: boolean
  castShadow?: boolean
  receiveShadow?: boolean
}

/**
 * Turns every mesh under `root` into a toon-shaded mesh with an ink outline (inverted hull).
 * Instanced meshes get an instanced outline sharing the same instance matrices.
 * Meshes with `userData.noToon` are left alone; `userData.noOutline` skips the outline only.
 */
export function toonify(root: THREE.Object3D, opts: ToonifyOpts = {}) {
  const { outline = 0.025, minSize = 0.12, keepMaps = false, fog = true, hole = true } = opts
  const meshes: THREE.Mesh[] = []
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh && !m.userData.noToon && !m.userData.isOutline && !m.userData.toonified) meshes.push(m)
  })
  const ink = outline > 0 ? inkMat(outline, { fog, hole }) : null
  const made: THREE.Object3D[] = []
  for (const m of meshes) {
    m.userData.toonified = true
    const src = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial
    if (!(src as unknown as THREE.MeshToonMaterial).isMeshToonMaterial) {
      const mat = toonMat({
        color: opts.color ?? src.color ?? '#ffffff',
        vertexColors: !!src.vertexColors && opts.color === undefined,
        map: keepMaps ? src.map : null,
        fog,
        hole,
        side: src.side,
      })
      mat.transparent = src.transparent
      mat.opacity = src.opacity
      m.material = mat
    }
    if (opts.castShadow) m.castShadow = true
    if (opts.receiveShadow) m.receiveShadow = true
    if (!ink || m.userData.noOutline) continue
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere()
    const ws = new THREE.Vector3()
    m.getWorldScale(ws)
    if ((m.geometry.boundingSphere?.radius ?? 0) * Math.max(ws.x, ws.y, ws.z) < minSize) continue
    const hull = hullGeometry(m.geometry)
    // keep the line thickness in world units even when the mesh is scaled
    const s = (ws.x + ws.y + ws.z) / 3 || 1
    const mat = Math.abs(s - 1) < 1e-3 ? ink : inkMat(outline / s, { fog, hole })
    let o: THREE.Mesh
    const im = m as THREE.InstancedMesh
    if (im.isInstancedMesh) {
      const oi = new THREE.InstancedMesh(hull, mat, im.count)
      oi.instanceMatrix = im.instanceMatrix
      oi.frustumCulled = false
      o = oi
    } else {
      o = new THREE.Mesh(hull, mat)
    }
    o.userData.isOutline = true
    o.raycast = () => {}
    o.renderOrder = m.renderOrder
    m.add(o)
    made.push(o)
  }
  return () => {
    for (const o of made) o.removeFromParent()
  }
}

/** One toon mesh + its outline from a static (merged) geometry. */
export function toonMesh(geo: THREE.BufferGeometry, o: ToonOpts & { outline?: number } = {}) {
  const mesh = new THREE.Mesh(geo, toonMat(o))
  if ((o.outline ?? 0.025) > 0) {
    const hull = new THREE.Mesh(hullGeometry(geo), inkMat(o.outline ?? 0.025, { fog: o.fog, hole: o.hole }))
    hull.userData.isOutline = true
    hull.raycast = () => {}
    mesh.add(hull)
  }
  mesh.userData.toonified = true
  return mesh
}

// ---------- hand-lettered type ----------
export const FONT = '"Fredoka", "Baloo 2", "Arial Rounded MT Bold", "Nunito", ui-rounded, system-ui, sans-serif'
let fontP: Promise<void> | null = null
/** Loads Fredoka from Google Fonts once (canvas textures redraw after it resolves). */
export function loadFont(): Promise<void> {
  if (fontP) return fontP
  fontP = (async () => {
    try {
      if (typeof FontFace === 'undefined') return
      const f = new FontFace('Fredoka', 'url(https://fonts.gstatic.com/s/fredoka/v17/X7n64b87HvSqjb_WIi2yDCRwoQ_k7367_DWu89XgHPyh.woff2)', { weight: '300 700' })
      await Promise.race([f.load(), new Promise((_, rej) => setTimeout(() => rej(new Error('font timeout')), 4000))])
      document.fonts.add(f)
    } catch {
      // rounded system font fallback
    }
  })()
  return fontP
}
