// R4X: the Spline community "R4X Bot", loaded 1:1 from its own scene file (web/public/models/r4x.splinecode,
// exported from Spline) and driven here: the speckled ball body rolls, the glass helmet stays upright on the
// collar and leans, the ring eyes squash for expressions and blinks. Uses the shared brain (species/core.tsx).
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { restoreShaderChunks } from './r4xChunks' // must stay above the Spline import
import useSpline from '@splinetool/r3f-spline'
import * as THREE from 'three'
import type { Emote, Slot } from '@shared/types'
import { ParticlePool, clamp, damp, easeOutCubic, glowColor, makeStarGeometry, safeColor, smooth } from './kit'
import type { RobotInputs } from './Robot'
import { AMBER, CYAN, ChargeRings, useBrain, useKit, usePartsMap, useSlotRefs } from './species/core'

export const R4X_URL = '/models/r4x.splinecode'
restoreShaderChunks()

// Spline scene units (Robot group of the original file): Body radius 86.475 at the origin, collars at
// y 71.9 / 75.9, Helmet + Eyes at y 113.6. K maps them onto our body radius R.
const R = 0.66 // body radius; the ball sits on the ground
const K = R / 86.475
const COLLAR_SY = 74 // collar group pivot, spline units above the body centre
const NECK_SY = 80 // head pivot (top of the collar)
const HEAD_SY = 113.63 // helmet centre
const NECK_Y = R + NECK_SY * K
const HEAD_Y = (HEAD_SY - NECK_SY) * K
const DR = 63 * K // helmet (Shield) radius
const VR = 58.3 * K // visor (Eyes) radius
const EYE_DX = 0.25 // eye yaw on the visor (radians)
const EYE_S = 1.22 // eye ring size vs the original drawing, to match the file's baked eyes
const EAT_D = 1.6
const JUMP_D = 0.95

let sharedMats: ReturnType<typeof makeMaterials> | null = null
const r4xMaterials = () => (sharedMats ??= makeMaterials())

/** Off-white with fine grey speckles, like the original's body. */
function speckleTexture() {
  const w = 1024
  const h = 512
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  g.fillStyle = '#f4f4f3'
  g.fillRect(0, 0, w, h)
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 900; i++) {
    const y = 6 + rnd() * (h - 12)
    const lat = (y / h - 0.5) * Math.PI
    const sx = 1 / Math.max(Math.cos(lat), 0.15)
    const r = 0.8 + rnd() * rnd() * 2.6
    const shade = 168 + Math.floor(rnd() * 50)
    g.fillStyle = `rgb(${shade},${shade},${shade + 4})`
    g.beginPath()
    g.ellipse(rnd() * w, y, r * sx, r, 0, 0, Math.PI * 2)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

function makeMaterials() {
  return {
    body: new THREE.MeshPhysicalMaterial({ map: speckleTexture(), roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.4 }),
    white: new THREE.MeshPhysicalMaterial({ color: '#f3f3f3', roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.04, clearcoat: 1, transparent: true, opacity: 0.16, depthWrite: false }),
    // glossy visor: cyan on its left, deep blue in front, violet on its right (by view-space normal), with a
    // soft highlight and a fresnel lift; unlit so it reads the same in any scene light
    visor: new THREE.ShaderMaterial({
      uniforms: { uDim: { value: 1 } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform float uDim; varying vec3 vN; varying vec3 vV;
        void main(){
          vec3 n = normalize(vN);
          float x = clamp(n.x * 0.5 + 0.5, 0.0, 1.0);
          vec3 cyan = vec3(0.17, 0.86, 0.78), blue = vec3(0.20, 0.33, 0.90), violet = vec3(0.50, 0.45, 0.98);
          vec3 c = x < 0.42 ? mix(cyan, blue, smoothstep(0.08, 0.42, x)) : mix(blue, violet, smoothstep(0.42, 0.85, x));
          c *= 0.82 + 0.18 * n.y;
          // the stops above are sRGB picks; colorspace_fragment converts linear -> sRGB, so linearise first
          c = pow(c, vec3(2.2));
          float spot = pow(max(dot(n, normalize(vec3(0.35, 0.45, 0.82))), 0.0), 18.0);
          c += vec3(0.75, 0.72, 1.0) * spot * 0.45;
          float fr = pow(1.0 - abs(dot(n, normalize(vV))), 2.5);
          c = mix(c, vec3(0.75, 0.85, 1.0), fr * 0.35);
          gl_FragColor = vec4(c * uDim, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  }
}

/** Copy a Spline node tree as plain three objects that share its geometry and materials (Spline's own
 *  object classes can't be .clone()d, and the loader caches one scene for every pet on screen). */
function copyTree(src: THREE.Object3D): THREE.Object3D {
  const m = src as THREE.Mesh
  const out = m.isMesh ? new THREE.Mesh(m.geometry, m.material) : new THREE.Group()
  out.name = src.name
  out.position.copy(src.position)
  out.quaternion.copy(src.quaternion)
  out.scale.copy(src.scale)
  out.visible = src.visible
  out.renderOrder = src.renderOrder
  for (const c of src.children) out.add(copyTree(c))
  return out
}

/** Pull the robot's parts out of a copy of the loaded Spline scene. */
function useR4XParts() {
  const { nodes } = useSpline(R4X_URL)
  return useMemo(() => {
    restoreShaderChunks()
    const robot = copyTree(nodes.Robot as THREE.Object3D)
    const kids = robot.children
    const pick = (name: string) => kids.filter((c) => c.name === name)
    const body = pick('Body')[0]
    const helmet = pick('Helmet')[0]
    const eyes = pick('Eyes')[0]
    const collars = kids.filter((c) => c.name.startsWith('Collar'))
    if (!body || !helmet || !eyes || collars.length === 0) throw new Error('R4X scene is missing Body/Helmet/Eyes/Collar')
    for (const o of [body, helmet, eyes, ...collars]) o.removeFromParent()
    // Spline's own layered materials don't compile next to the world's shadow setup (vogelDiskSample errors
    // that also break the world's materials), so keep the file's geometry and transforms and paint them with
    // plain three materials matched to the original.
    const M = r4xMaterials()
    for (const o of [body, helmet, eyes, ...collars]) o.traverse((n) => {
      const m = n as THREE.Mesh
      if (!m.isMesh) return
      m.material = n.name === 'Body' ? M.body : n.name === 'Shield' ? M.glass : n.name.startsWith('Eyes') ? M.visor : M.white
    })
    body.position.set(0, 0, 0)
    helmet.position.set(0, 0, 0)
    eyes.position.set(0, 0, 0)
    for (const c of collars) c.position.y -= COLLAR_SY
    const all = [body, helmet, eyes, ...collars]
    for (const o of all) o.traverse((m) => { if ((m as THREE.Mesh).isMesh) { m.castShadow = true; m.receiveShadow = true } })
    return { body, helmet, eyes, collars }
  }, [nodes])
}

/** Shown while the scene file loads. */
export function R4XFallback() {
  return (
    <mesh position={[0, R, 0]}>
      <sphereGeometry args={[R, 32, 20]} />
      <meshStandardMaterial color="#f2f1ee" roughness={0.6} />
    </mesh>
  )
}

function stadium(p: THREE.Path, w: number, h: number) {
  const r = w / 2
  p.moveTo(-r, -h / 2 + r)
  p.lineTo(-r, h / 2 - r)
  p.absarc(0, h / 2 - r, r, Math.PI, 0, true)
  p.lineTo(r, -h / 2 + r)
  p.absarc(0, -h / 2 + r, r, 0, Math.PI, true)
}

function ringGeometry(w: number, h: number, stroke: number) {
  const s = new THREE.Shape()
  stadium(s, w, h)
  const hole = new THREE.Path()
  stadium(hole, w - stroke * 2, h - stroke * 2)
  s.holes.push(hole)
  return new THREE.ShapeGeometry(s, 16)
}

function pillGeometry(w: number, h: number) {
  const s = new THREE.Shape()
  const r = h / 2
  s.moveTo(-w / 2 + r, -r)
  s.lineTo(w / 2 - r, -r)
  s.absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false)
  s.lineTo(-w / 2 + r, r)
  s.absarc(-w / 2 + r, 0, r, Math.PI / 2, (Math.PI * 3) / 2, false)
  return new THREE.ShapeGeometry(s, 8)
}

export default function R4X({ inputs }: { inputs: React.MutableRefObject<RobotInputs> }) {
  const kit = useKit()
  const { scene } = useThree()

  const model = useR4XParts()
  const mat = useMemo(() => {
    return {
      eye: new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
      mouth: new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
      eggGlow: new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      dim: new THREE.MeshBasicMaterial({ color: '#0b0d1a', transparent: true, opacity: 0, depthWrite: false }),
      mechRing: new THREE.MeshBasicMaterial({ color: '#c9b8ff', transparent: true, opacity: 0.7, toneMapped: false }),
    }
  }, [])

  const geo = useMemo(() => {
    return {
      eyeRing: ringGeometry(0.1, 0.165, 0.016),
      arc: new THREE.TorusGeometry(0.05, 0.0082, 6, 20, Math.PI),
      bar: pillGeometry(0.12, 0.017),
      mouth: pillGeometry(0.15, 0.034),
      iris: new THREE.CircleGeometry(0.026, 14),
      hub: new THREE.CylinderGeometry(0.2, 0.2, 0.02, 32),
      ring: new THREE.TorusGeometry(1, 0.03, 8, 48),
      star: makeStarGeometry(5, 0.05, 0.022),
      crumb: new THREE.IcosahedronGeometry(1, 0),
    }
  }, [])

  const crumbs = useMemo(() => new ParticlePool(geo.crumb, 40), [geo])
  useEffect(() => {
    scene.add(crumbs.mesh)
    return () => {
      scene.remove(crumbs.mesh)
    }
  }, [scene, crumbs])

  const r = {
    turn: useRef<THREE.Group>(null!),
    lean: useRef<THREE.Group>(null!),
    roll: useRef<THREE.Group>(null!),
    neck: useRef<THREE.Group>(null!),
    collar: useRef<THREE.Group>(null!),
    head: useRef<THREE.Group>(null!),
    extras: useRef<THREE.Group>(null!),
    look: useRef<THREE.Group>(null!),
    mouth: useRef<THREE.Group>(null!),
    mouthMesh: useRef<THREE.Mesh>(null!),
    eggRing: useRef<THREE.Mesh>(null!),
    dimShell: useRef<THREE.Mesh>(null!),
    listenRing: useRef<THREE.Mesh>(null!),
    mech: useRef<THREE.Group>(null!),
    parts: useRef<THREE.Group>(null!),
  }
  const eyes = [useRef<THREE.Group>(null!), useRef<THREE.Group>(null!)]
  const slots = useSlotRefs()
  const parts = usePartsMap(inputs.current.pet?.parts)
  const brain = useBrain(inputs, kit, { lean: r.lean, head: r.head, mouth: r.mouth, belly: slots.belly, slots }, parts)
  const col = brain.col

  const S = useRef({
    roll: 0, vel: 0, headLean: 0,
    emAt: undefined as number | undefined, emKind: null as Emote | null, emStart: -10, emColor: AMBER, fired: new Set<string>(),
    tmp: new THREE.Vector3(),
  })

  useFrame((state, delta) => {
    restoreShaderChunks()
    const F = brain.begin(state, delta, r.turn.current, r.lean.current)
    if (!F) return
    const st = S.current
    const inp = inputs.current
    const { t, dt, E, O, rm } = F
    const lean = r.lean.current

    // our own clock for the emotes R4X animates differently (eat, yuck)
    const em = inp.emote
    if (em && em.at !== st.emAt) {
      st.emAt = em.at
      st.emKind = em.kind
      st.emStart = t
      st.emColor = safeColor(em.color, AMBER)
      st.fired = new Set()
    }
    const te = t - st.emStart
    const eating = st.emKind === 'eat' && te < EAT_D
    const yuck = st.emKind === 'yuck' && te < 1.1

    // ---------- roll ----------
    const rawV = Number.isFinite(inp.speed) ? clamp(inp.speed ?? 0, -8, 8) : 0
    st.vel = damp(st.vel, rawV, 8, dt)
    st.roll += (st.vel * dt) / (R * F.stageS)
    r.roll.current.rotation.x = st.roll
    r.roll.current.rotation.z = Math.sin(t * 1.3) * 0.02 * rm

    // ---------- jump (input from the world) + a higher emote jump ----------
    let hop = 0
    let sq = 0
    const jt = inp.jump != null && Number.isFinite(inp.jump) ? performance.now() / 1000 - inp.jump : -1
    if (jt >= 0 && jt < JUMP_D) {
      const squat = jt < 0.12 ? smooth(0, 0.12, jt) : 1 - smooth(0.12, 0.2, jt)
      const air = jt > 0.12 && jt < 0.72 ? Math.sin((Math.PI * (jt - 0.12)) / 0.6) : 0
      const land = jt > 0.7 ? Math.sin(Math.PI * clamp((jt - 0.7) / 0.25, 0, 1)) : 0
      hop = air * (inp.reducedMotion ? 0.5 : 1)
      sq = -0.16 * squat + 0.1 * air * (1 - smooth(0.2, 0.42, jt)) - 0.15 * land
    }
    if (st.emKind === 'jump') hop += F.O.y * 0.33
    lean.position.y += hop
    lean.scale.y *= 1 + sq
    lean.scale.x *= 1 - sq * 0.5
    lean.scale.z *= 1 - sq * 0.5
    const airborne = F.airborne || hop > 0.08

    // ---------- eat: dip, 4 chews, crumbs, wiggle ----------
    let mouthOpen = F.mouthOpen
    let dip = 0
    let wiggle = 0
    if (eating) {
      lean.rotation.x -= O.rotX // the shared brain leans back for its own eat; R4X dips the head instead
      mouthOpen = te < 0.25 ? easeOutCubic(te / 0.25) : te < 1.15 ? 0.15 + 0.85 * Math.abs(Math.cos((Math.PI * (te - 0.25)) / 0.225)) : 1 - smooth(1.15, 1.3, te)
      dip = 0.3 * smooth(0, 0.22, te) * (1 - smooth(1.1, 1.3, te)) + (te > 0.25 && te < 1.15 ? 0.05 * (1 - mouthOpen) : 0)
      const w = clamp((te - 1.15) / 0.45, 0, 1)
      wiggle = Math.sin(w * Math.PI * 4) * 0.12 * (1 - w) * (te > 1.15 ? 1 : 0) * rm
      lean.rotation.z += wiggle * 0.5
      for (let k = 0; k < 4; k++) {
        const key = 'c' + k
        if (te >= 0.36 + k * 0.225 && !st.fired.has(key)) {
          st.fired.add(key)
          r.mouth.current.getWorldPosition(st.tmp)
          for (let i = 0; i < 5; i++) {
            const side = Math.random() - 0.5
            crumbs.spawn({
              at: st.tmp.clone().add(new THREE.Vector3(side * 0.12, 0, 0.05)),
              vel: new THREE.Vector3(side * 2.4, 0.6 + Math.random() * 1.2, 0.6 + Math.random() * 1.2),
              gravity: -7, color: st.emColor, life: 0.55 + Math.random() * 0.2, size: 0.022 + Math.random() * 0.02,
            })
          }
        }
      }
    }
    crumbs.update(dt, t)

    // ---------- hatch / egg ----------
    const rise = clamp(F.robotVis, 0, 1.25)
    const vis = clamp(F.robotVis, 0, 1)
    const neck = r.neck.current
    neck.position.y = THREE.MathUtils.lerp(NECK_Y - 0.6, NECK_Y, rise) + Math.sin(t * 2.1) * 0.01 * rm * vis
    r.collar.current.scale.setScalar(Math.max(vis, 0.0001))
    r.extras.current.scale.setScalar(Math.max(smooth(0.35, 1, vis), 0.0001))
    r.parts.current.visible = vis > 0.3
    const hatchGlow = F.hatchT >= 0 ? 1.6 * (1 - smooth(0.25, 0.75, F.hatchT)) : 0
    const eggIdle = (0.45 + 0.3 * Math.sin(t * 2.4)) * (1 - vis)
    mat.eggGlow.opacity = clamp(eggIdle + hatchGlow, 0, 1)
    r.eggRing.current.visible = mat.eggGlow.opacity > 0.01
    const lit = THREE.MathUtils.lerp(0.28, 1, vis)
    // egg: a dark shell over the visor keeps the head dim until it hatches (the Spline material is shared)
    mat.dim.opacity = clamp((1 - lit) * 0.9 - hatchGlow * 0.3, 0, 0.75)
    r.dimShell.current.visible = mat.dim.opacity > 0.01

    // ---------- head: upright, lags and leans into motion ----------
    st.headLean = damp(st.headLean, clamp(st.vel * 0.07, -0.18, 0.22), 3.5, dt)
    const head = r.head.current
    head.rotation.x = st.headLean + E.pitch * 0.6 + O.headX + dip
    head.rotation.z = O.headZ + Math.sin(t * 0.8) * E.tilt * 0.5 * rm + wiggle
    head.rotation.y = F.lookX * 0.12 + (yuck ? Math.sin(te * 38) * 0.3 * (1 - smooth(0.2, 0.9, te)) : 0)
    head.scale.setScalar(1 + 0.1 * F.bitling)

    // ---------- eyes ----------
    let mode: 'open' | 'happy' | 'x' = F.eyeMode
    if (yuck && te > 0.05 && te < 1.0) mode = 'x'
    else if (airborne || (eating && te > 1.15)) mode = 'happy'
    const expr = F.expr
    const look = r.look.current
    look.rotation.y = F.lookX * 0.32
    look.rotation.x = -F.lookY * 0.22 - E.eyeY * 1.5
    const blinkY = Math.max(1 - F.blink, 0.08)
    eyes.forEach((er, i) => {
      const side = i === 0 ? -1 : 1
      const g = er.current
      const [open, happy, droop, lid, sqA, sqB, iris] = g.children
      const tired = mode === 'open' && expr === 'tired'
      const sad = mode === 'open' && expr === 'sad'
      open.visible = mode === 'open' && !tired
      happy.visible = mode === 'happy'
      droop.visible = lid.visible = tired
      sqA.visible = sqB.visible = mode === 'x'
      iris.visible = open.visible && !!parts.eyes
      const hungry = expr === 'hungry'
      g.rotation.z = (sad ? side * -0.32 : 0) + (hungry ? Math.sin(t * 11 + i) * 0.08 : 0)
      const s = (hungry ? 1.1 + 0.04 * Math.sin(t * 6) : 1) * EYE_S
      g.scale.set(s, s * blinkY * (sad ? 0.82 : 1), 1)
    })
    const eyeCol = mat.eye.color.set('#ffffff')
    if (parts.eyes) eyeCol.lerp(glowColor(col('eyes', CYAN), 0.7), 0.45)
    if (E.sadTint > 0.01) eyeCol.lerp(new THREE.Color('#b9c6ff'), 0.4 * E.sadTint)
    if (mode === 'x') eyeCol.set('#ffd0c8')
    eyeCol.multiplyScalar((0.75 + 0.25 * E.dim) * (0.9 + F.lvl * 0.5 + F.eyeBoost * 0.6))

    // mouth: a glowing slit for chomps and talking
    const mOpen = clamp(mouthOpen, 0, 1)
    const mm = r.mouthMesh.current
    mm.visible = mOpen > 0.06 && vis > 0.5
    mm.scale.set(1 - mOpen * 0.2, 0.5 + mOpen * 2.6, 1)
    mat.mouth.color.copy(eating ? glowColor(st.emColor, 0.68) : mat.eye.color)

    // ---------- rings ----------
    const ph = (t % 1.2) / 1.2
    r.listenRing.current.scale.setScalar(0.42 + ph * 0.12)
    r.listenRing.current.visible = kit.M.earRing.opacity > 0.01
    const mech = r.mech.current
    mech.visible = F.mechVis > 0.01
    mech.scale.setScalar(Math.max(F.mechVis, 0.0001))
    mech.rotation.y = t * 0.6
    mech.rotation.z = 0.32 + Math.sin(t * 0.7) * 0.04

    // parts: badge spins gently, antenna tip glows
    const b = slots.badge.current
    if (b) b.rotation.z = Math.sin(t * 1.4) * 0.12
    brain.end(F)
  })

  const pm = (slot: Slot, fb: string, extra: THREE.MeshPhysicalMaterialParameters = {}) => (
    <meshPhysicalMaterial color={col(slot, fb)} roughness={0.4} clearcoat={0.6} clearcoatRoughness={0.25} {...extra} />
  )

  return (
    <group ref={r.turn}>
      <group ref={r.lean}>
        {/* rolling ball body */}
        <group ref={r.roll} position={[0, R, 0]}>
          <group scale={K}>
            <primitive object={model.body} />
          </group>
        </group>
        {/* side hubs (belly): on the roll axis so they stay put while the ball turns */}
        <group ref={slots.belly} position={[0, R, 0]}>
          {[-1, 1].map((s) => (
            <mesh key={s} geometry={geo.hub} material={kit.M.bellyGlow} position={[s * 0.64, 0, 0]} rotation={[0, 0, Math.PI / 2]} scale={[0.82, 1, 0.82]} />
          ))}
        </group>
        <mesh ref={r.eggRing} geometry={geo.ring} material={mat.eggGlow} position={[0, 1.17, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.42, 0.42, 0.6]} />

        {/* collar */}
        <group ref={r.collar} position={[0, NECK_Y - 0.03, 0]}>
          <group scale={K}>
            {model.collars.map((c) => <primitive key={c.uuid} object={c} />)}
          </group>
          <mesh ref={r.listenRing} geometry={geo.ring} material={kit.M.earRing} rotation={[Math.PI / 2, 0, 0]} scale={0.42} visible={false} />
        </group>

        {/* head: upright, sits on the collar */}
        <group ref={r.neck} position={[0, NECK_Y, 0]}>
          <group ref={r.head}>
            <group position={[0, HEAD_Y, 0]}>
              <group scale={K}>
                <primitive object={model.eyes} />
              </group>
              <mesh ref={r.dimShell} material={mat.dim} visible={false}>
                <sphereGeometry args={[VR * 1.02, 32, 20]} />
              </mesh>
              <group ref={r.extras}>
                <group position={[0, -0.01, 0.02]}>
                  <group ref={r.look}>
                    {eyes.map((er, i) => (
                      <group key={i} rotation={[-0.06, (i === 0 ? -1 : 1) * EYE_DX, 0]}>
                        <group ref={er} position={[0, 0, VR + 0.006]}>
                          <mesh geometry={geo.eyeRing} material={mat.eye} />
                          <mesh geometry={geo.arc} material={mat.eye} position={[0, -0.012, 0]} />
                          <mesh geometry={geo.arc} material={mat.eye} position={[0, 0.006, 0]} rotation={[0, 0, Math.PI]} scale={[1, 0.85, 1]} />
                          <mesh geometry={geo.bar} material={mat.eye} position={[0, 0.012, 0]} scale={[0.9, 1, 1]} />
                          <mesh geometry={geo.bar} material={mat.eye} position={[0, 0.018, 0]} rotation={[0, 0, (i === 0 ? -1 : 1) * 0.45]} scale={[0.6, 1, 1]} />
                          <mesh geometry={geo.bar} material={mat.eye} position={[0, -0.018, 0]} rotation={[0, 0, (i === 0 ? 1 : -1) * 0.45]} scale={[0.6, 1, 1]} />
                          <mesh geometry={geo.iris} position={[0, -0.01, 0.001]} visible={false}>
                            <meshBasicMaterial color={glowColor(col('eyes', CYAN), 0.62)} toneMapped={false} />
                          </mesh>
                        </group>
                      </group>
                    ))}
                    {/* anchor for the eyes part pop (the iris dots themselves are per eye) */}
                    <group ref={slots.eyes} position={[0, 0, VR]} />
                    <group rotation={[0.3, 0, 0]}>
                      <group ref={r.mouth} position={[0, 0, VR + 0.006]}>
                        <mesh ref={r.mouthMesh} geometry={geo.mouth} material={mat.mouth} visible={false} />
                      </group>
                    </group>
                  </group>
                </group>
                {/* ear fin (left) and ear cap (right) */}
              </group>
              {/* glass helmet + both ears, straight from the Spline file */}
              <group scale={K}>
                <primitive object={model.helmet} />
              </group>

              {/* mech: a thin orbit ring */}
              <group ref={r.mech} visible={false}>
                <mesh geometry={geo.ring} material={mat.mechRing} rotation={[Math.PI / 2, 0, 0]} scale={[0.6, 0.6, 0.35]} />
              </group>

              <group ref={r.parts}>
                {/* antenna (metal) */}
                <group ref={slots.antenna} position={[0.16, DR - 0.05, -0.04]} rotation={[0, 0, -0.35]}>
                  <mesh position={[0, 0.12, 0]}>
                    <cylinderGeometry args={[0.012, 0.016, 0.24, 8]} />
                    {pm('antenna', '#c0c0c0', { metalness: 0.6 })}
                  </mesh>
                  <mesh position={[0, 0.26, 0]}>
                    <sphereGeometry args={[0.042, 16, 12]} />
                    {pm('antenna', '#c0c0c0', { emissive: glowColor(col('antenna', '#c0c0c0'), 0.5), emissiveIntensity: 0.5 })}
                  </mesh>
                </group>
                {/* visor brim (glass) */}
                <group ref={slots.visor}>
                  <mesh>
                    <sphereGeometry args={[DR + 0.02, 32, 10, Math.PI / 2 - 0.85, 1.7, 0.42, 0.42]} />
                    {pm('visor', '#7a3fd2', { transparent: true, opacity: 0.6, side: THREE.DoubleSide, roughness: 0.1, clearcoat: 1 })}
                  </mesh>
                </group>
              </group>
            </group>
          </group>
        </group>

        {/* collar-mounted parts */}
        <group position={[0, NECK_Y - 0.03, 0]}>
          {/* scarf (fabric) */}
          <group ref={slots.scarf}>
            <mesh position={[0, 0.0, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.4, 0.4, 1.6]}>
              <torusGeometry args={[1, 0.05, 10, 40]} />
              {pm('scarf', '#d23b2f', { roughness: 0.85, clearcoat: 0 })}
            </mesh>
            <mesh position={[0.18, -0.12, -0.36]} rotation={[0.35, 0, -0.25]}>
              <capsuleGeometry args={[0.045, 0.18, 4, 8]} />
              {pm('scarf', '#d23b2f', { roughness: 0.85, clearcoat: 0 })}
            </mesh>
          </group>
          {/* badge on the collar front */}
          <group ref={slots.badge} position={[0, 0.0, 0.42]}>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.07, 0.07, 0.02, 24]} />
              {pm('badge', '#f2c230', { metalness: 0.5 })}
            </mesh>
            <mesh geometry={geo.star} position={[0, 0, 0.012]}>
              <meshBasicMaterial color="#ffffff" toneMapped={false} />
            </mesh>
          </group>
          {/* wings (paper): small swept fins at the back */}
          <group ref={slots.wings}>
            {[-1, 1].map((s) => (
              <mesh key={s} position={[s * 0.3, 0.02, -0.22]} rotation={[0.2, s * 0.7, s * -0.5]}>
                <boxGeometry args={[0.03, 0.2, 0.36]} />
                {pm('wings', '#f4f1ea', { roughness: 0.7, clearcoat: 0.2 })}
              </mesh>
            ))}
          </group>
        </group>

        {/* shield: a front bumper arc around the ball */}
        <group ref={slots.shield} position={[0, 0.4, 0]}>
          <mesh rotation={[Math.PI / 2, 0, Math.PI / 2 - 0.95]} scale={[0.7, 0.7, 1.4]}>
            <torusGeometry args={[1, 0.035, 8, 32, 1.9]} />
            {pm('shield', '#2f7bd2', { metalness: 0.3 })}
          </mesh>
        </group>

        <ChargeRings kit={kit} refs={brain.rings} />
      </group>
    </group>
  )
}
