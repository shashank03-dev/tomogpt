import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { ContactShadows } from '@react-three/drei'
import * as THREE from 'three'
import type { Emote, PetView } from '@shared/types'
import Robot, { type RobotInputs } from './Robot'
import { clamp, damp, makeEggProfile, makeStripeTexture } from './kit'
import { GRADIENT, addInk } from './toon'

export interface PetStageProps {
  pet: PetView | null // null = still loading: show a soft idle silhouette/placeholder
  emote: { kind: Emote; at: number; color?: string } | null // play the emote once each time `at` changes
  levelRef?: React.MutableRefObject<number> // 0..1 loudness of the pet's voice
  listening?: boolean // user's mic is open
  onPoke?: () => void // user clicked/tapped the bot
  className?: string
  speed?: number // walk-in-place speed (world units/s) for previewing the gait; default 0
  yaw?: number // resting facing angle in radians; default 0 (faces the viewer)
  jump?: number // performance.now()/1000 when a jump started (see RobotInputs.jump)
  dusk?: boolean // lab only: warm/purple dusk lights to preview the bot as it looks in the world
}

const PODIUM_TOP = 0.16
const TAP_SLOP = 8 // px a pointer may move and still count as a tap

function useReducedMotion() {
  const [rm, setRm] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!mq) return
    const on = () => setRm(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return !!rm
}

/** Keeps the bot framed from narrow phones to wide desktops. */
function CameraRig() {
  const { camera, size } = useThree()
  useEffect(() => {
    const aspect = size.width / Math.max(size.height, 1)
    const fit = aspect < 0.9 ? Math.min(Math.pow(0.9 / aspect, 0.85), 1.7) : 1
    const dist = 6.4 * fit
    camera.position.set(0, 1.75, dist)
    camera.lookAt(0, 1.4, 0)
    camera.updateProjectionMatrix()
  }, [camera, size.width, size.height])
  return null
}

/** Drag-to-rotate with momentum, then a spring back to face the viewer. */
function TurnController({ inputs, drag }: { inputs: React.MutableRefObject<RobotInputs>; drag: React.MutableRefObject<DragState> }) {
  useFrame((_, delta) => {
    const dt = Math.min(delta, 1 / 20)
    const d = drag.current
    const inp = inputs.current
    if (d.active) return
    const since = performance.now() - d.releasedAt
    if (Math.abs(d.vel) > 0.01) {
      inp.dragYaw += d.vel * dt
      d.vel *= Math.exp(-3.2 * dt)
    }
    if (since > 1400) {
      const base = inp.homeYaw ?? 0
      const home = base + Math.round((inp.dragYaw - base) / (Math.PI * 2)) * Math.PI * 2
      inp.dragYaw = damp(inp.dragYaw, home, 3.5, dt)
      d.vel = 0
    }
  })
  return null
}

interface DragState { active: boolean; x0: number; y0: number; lastX: number; lastT: number; yaw0: number; vel: number; moved: boolean; releasedAt: number; id: number }

function Podium() {
  const ref = useRef<THREE.Group>(null!)
  const stripe = useMemo(() => {
    const t = makeStripeTexture()
    t.repeat.set(14, 1)
    return t
  }, [])
  useLayoutEffect(() => addInk(ref.current), [])
  return (
    <group ref={ref}>
      <mesh position={[0, 0.06, 0]}>
        <cylinderGeometry args={[1.45, 1.55, 0.12, 40]} />
        <meshToonMaterial gradientMap={GRADIENT} color="#e9dfc8" />
      </mesh>
      <mesh position={[0, 0.06, 0]} userData={{ noInk: true }}>
        <cylinderGeometry args={[1.553, 1.553, 0.05, 40, 1, true]} />
        <meshToonMaterial gradientMap={GRADIENT} map={stripe} />
      </mesh>
      <mesh position={[0, 0.135, 0]}>
        <cylinderGeometry args={[1.22, 1.3, 0.05, 40]} />
        <meshToonMaterial gradientMap={GRADIENT} color="#4f9f9a" />
      </mesh>
      {Array.from({ length: 10 }, (_, i) => {
        const a = (i / 10) * Math.PI * 2
        return (
          <mesh key={i} position={[Math.sin(a) * 1.37, 0.125, Math.cos(a) * 1.37]}>
            <cylinderGeometry args={[0.03, 0.03, 0.02, 6]} />
            <meshToonMaterial gradientMap={GRADIENT} color="#8c5a36" />
          </mesh>
        )
      })}
    </group>
  )
}

function Placeholder({ reducedMotion }: { reducedMotion: boolean }) {
  const ref = useRef<THREE.Mesh>(null!)
  const mat = useRef<THREE.MeshToonMaterial>(null!)
  const geo = useMemo(() => new THREE.LatheGeometry(makeEggProfile(0, 1), 28), [])
  const lo = useMemo(() => new THREE.Color('#d9ccb0'), [])
  const hi = useMemo(() => new THREE.Color('#efe5cf'), [])
  useLayoutEffect(() => addInk(ref.current), [])
  useFrame(({ clock }) => {
    const k = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 1.8)
    mat.current.color.lerpColors(lo, hi, k)
    if (!reducedMotion) ref.current.scale.set(1.28, 1.28 * (1 + 0.015 * k), 1.28)
  })
  return (
    <mesh ref={ref} geometry={geo} position={[0, PODIUM_TOP, 0]} scale={1.28}>
      <meshToonMaterial ref={mat} gradientMap={GRADIENT} color="#d9ccb0" />
    </mesh>
  )
}

export default function PetStage({ pet, emote, levelRef, listening = false, onPoke, className, speed = 0, yaw = 0, jump, dusk = false }: PetStageProps) {
  const reducedMotion = useReducedMotion()
  const wrap = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState(false)
  const [dragging, setDragging] = useState(false)
  const onPokeRef = useRef(onPoke)
  onPokeRef.current = onPoke

  const inputs = useRef<RobotInputs>({
    pet, emote, levelRef, listening, reducedMotion, hovered: false, dragYaw: yaw, pokeAt: 0, pointer: { x: 0, y: 0 },
    species: pet?.species, speed,
  })
  // props flow into the per-frame input bag; useFrame reads it without re-rendering
  inputs.current.pet = pet
  inputs.current.emote = emote
  inputs.current.levelRef = levelRef
  inputs.current.listening = listening
  inputs.current.reducedMotion = reducedMotion
  inputs.current.hovered = hovered
  inputs.current.species = pet?.species
  inputs.current.speed = speed
  inputs.current.homeYaw = yaw
  inputs.current.jump = jump

  const drag = useRef<DragState>({ active: false, x0: 0, y0: 0, lastX: 0, lastT: 0, yaw0: 0, vel: 0, moved: false, releasedAt: -1e9, id: -1 })

  // eyes follow the pointer anywhere on the page
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const el = wrap.current
      if (!el) return
      const b = el.getBoundingClientRect()
      if (!b.width || !b.height) return
      inputs.current.pointer.x = clamp(((e.clientX - b.left) / b.width) * 2 - 1, -1.6, 1.6)
      inputs.current.pointer.y = clamp(-(((e.clientY - b.top) / b.height) * 2 - 1), -1.6, 1.6)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => window.removeEventListener('pointermove', onMove)
  }, [])

  // drag / tap, tracked on window so a drag can leave the canvas
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current
      if (!d.active || e.pointerId !== d.id) return
      const dx = e.clientX - d.x0
      if (Math.abs(dx) > TAP_SLOP || Math.abs(e.clientY - d.y0) > TAP_SLOP) d.moved = true
      const now = performance.now()
      const w = wrap.current?.clientWidth || 400
      const yaw = d.yaw0 + (dx / w) * Math.PI * 1.6
      const dtt = Math.max(now - d.lastT, 1) / 1000
      d.vel = d.vel * 0.6 + ((yaw - inputs.current.dragYaw) / dtt) * 0.4
      inputs.current.dragYaw = yaw
      d.lastT = now
    }
    const end = (e: PointerEvent, cancelled: boolean) => {
      const d = drag.current
      if (!d.active || e.pointerId !== d.id) return
      d.active = false
      d.releasedAt = performance.now()
      if (performance.now() - d.lastT > 80) d.vel = 0
      d.vel = clamp(d.vel, -12, 12)
      setDragging(false)
      if (!cancelled && !d.moved) {
        inputs.current.pokeAt += 1
        onPokeRef.current?.()
      }
    }
    const up = (e: PointerEvent) => end(e, false)
    const cancel = (e: PointerEvent) => end(e, true)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [])

  const startDrag = (e: { nativeEvent: PointerEvent; stopPropagation: () => void }) => {
    e.stopPropagation()
    const n = e.nativeEvent
    if (n.button !== undefined && n.button > 0) return
    const d = drag.current
    Object.assign(d, { active: true, x0: n.clientX, y0: n.clientY, lastT: performance.now(), yaw0: inputs.current.dragYaw, vel: 0, moved: false, id: n.pointerId })
    setDragging(true)
  }

  const cursor = dragging ? 'grabbing' : hovered ? 'grab' : 'default'

  return (
    <div
      ref={wrap}
      className={className}
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0, touchAction: 'pan-y', cursor, userSelect: 'none', WebkitTapHighlightColor: 'transparent' }}
      aria-label={pet ? `${pet.name}, your robot pet. It looks ${pet.expression}.` : 'Loading your robot pet'}
      role="img"
    >
      <Canvas
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        camera={{ fov: 35, near: 0.1, far: 50, position: [0, 1.45, 6.3] }}
        style={{ position: 'absolute', inset: 0 }}
        onPointerMissed={() => setHovered(false)}
      >
        <CameraRig />
        <TurnController inputs={inputs} drag={drag} />
        {/* warm daylight storybook lighting for toon materials */}
        {dusk ? (
          <>
            <hemisphereLight args={['#ffb88f', '#4a3570', 1.3]} />
            <directionalLight position={[-4, 3, 4]} intensity={2.1} color="#ffa56b" />
            <directionalLight position={[3, 3, -4]} intensity={1.4} color="#9b7cff" />
          </>
        ) : (
          <>
            <hemisphereLight args={['#fff4dc', '#c8a77a', 1.6]} />
            <directionalLight position={[-3, 6, 5]} intensity={2.4} color="#fff0d6" />
            <directionalLight position={[4, 2.5, 2]} intensity={0.5} color="#ffe2bf" />
          </>
        )}

        <Podium />
        <ContactShadows position={[0, PODIUM_TOP + 0.003, 0]} scale={3.2} blur={2.4} opacity={0.35} far={2.6} resolution={256} color="#5a3a22" />

        <group position={[0, PODIUM_TOP, 0]}>
          {pet ? <Robot inputs={inputs} /> : null}
          {/* invisible hit area: cheap raycasts, and only the bot captures drags (page can still scroll elsewhere) */}
          {pet && <mesh
            position={[0, 1.15, 0]}
            onPointerOver={(e) => {
              e.stopPropagation()
              setHovered(true)
            }}
            onPointerOut={() => setHovered(false)}
            onPointerDown={startDrag}
          >
            <capsuleGeometry args={[0.78, 1.1, 4, 12]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
          </mesh>}
        </group>
        {!pet && <Placeholder reducedMotion={reducedMotion} />}
      </Canvas>
    </div>
  )
}
