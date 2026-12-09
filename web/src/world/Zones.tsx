import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import type { LeaderboardRow } from '@shared/types'
import { safeColor } from '../pet/kit'
import { Merge, cylGeo, makeLabelTexture } from './art'
import { PALETTE, STANDS, ZONES, ZONE_BY_ID, type ZoneDef } from './layout'
import type { ZoneId } from './types'
import { ZONE_LABEL } from './types'
import { CHARGE, PLAY, PODIUM, SCREEN } from './Yard'

// ---------- glowing ground ring + floating name per zone ----------
function ZoneMarker({ z, active }: { z: ZoneDef; active: boolean }) {
  const ring = useRef<THREE.Mesh>(null!)
  const mat = useRef<THREE.MeshBasicMaterial>(null!)
  const k = useRef(0)
  const label = useMemo(() => makeLabelTexture(ZONE_LABEL[z.id], null, z.color, 512, 112), [z])
  const [sx, sz] = STANDS[z.id]
  useFrame(({ clock }, dt) => {
    k.current = THREE.MathUtils.damp(k.current, active ? 1 : 0, 6, dt)
    const t = clock.elapsedTime
    mat.current.opacity = 0.35 + 0.15 * Math.sin(t * 2 + z.pos[0]) + k.current * 0.45
    const s = 1 + k.current * 0.12 + Math.sin(t * 2.4) * 0.02 * k.current
    ring.current.scale.set(s, s, 1)
    ring.current.rotation.z = t * 0.15
  })
  return (
    <group>
      <mesh ref={ring} position={[sx, 0.04, sz]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}>
        <ringGeometry args={[1.85, 2.05, 48, 1]} />
        <meshBasicMaterial ref={mat} color={z.color} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <sprite position={[z.pos[0], z.labelY, z.pos[1]]} scale={[4.6, 1.0, 1]} renderOrder={5}>
        <spriteMaterial map={label} transparent depthWrite={false} toneMapped={false} />
      </sprite>
    </group>
  )
}

// ---------- the live billboard ----------
function makeScreenCanvas() {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 288
  return c
}
function drawScreen(c: HTMLCanvasElement, t: number) {
  const g = c.getContext('2d')!
  const W = c.width
  const H = c.height
  const bg = g.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#120a06')
  bg.addColorStop(1, '#06141a')
  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  // static noise
  for (let i = 0; i < 260; i++) {
    const v = Math.random() * 90
    g.fillStyle = `rgba(${v + 40},${v + 30},${v + 20},${Math.random() * 0.22})`
    g.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 10, 1 + Math.random() * 2)
  }
  // rolling band
  const by = ((t * 60) % (H + 80)) - 40
  const band = g.createLinearGradient(0, by - 30, 0, by + 30)
  band.addColorStop(0, 'rgba(255,122,26,0)')
  band.addColorStop(0.5, 'rgba(255,122,26,0.12)')
  band.addColorStop(1, 'rgba(255,122,26,0)')
  g.fillStyle = band
  g.fillRect(0, by - 30, W, 60)
  // text
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const font = '"SF Pro Display", "Inter", system-ui, sans-serif'
  g.shadowColor = '#ff7a1a'
  g.shadowBlur = 24
  g.fillStyle = '#ffe9d4'
  g.font = `800 86px ${font}`
  g.fillText('GO LIVE', W / 2, H / 2 - 12)
  g.shadowBlur = 0
  g.font = `600 20px ${font}`
  g.fillStyle = 'rgba(59,226,255,0.9)'
  g.fillText('Hold scrap up to the camera. I will eat it.', W / 2, H / 2 + 52)
  // REC dot
  const on = Math.floor(t * 1.4) % 2 === 0
  g.fillStyle = on ? '#ff3b2f' : 'rgba(255,59,47,0.25)'
  g.beginPath()
  g.arc(34, 30, 8, 0, Math.PI * 2)
  g.fill()
  g.font = `700 16px ui-monospace, "SF Mono", monospace`
  g.fillStyle = '#f3e6cf'
  g.textAlign = 'left'
  g.fillText('OFF AIR', 50, 31)
  // scanlines
  g.fillStyle = 'rgba(0,0,0,0.22)'
  for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1)
}

function Billboard({ videoEl, rm }: { videoEl?: HTMLVideoElement | null; rm: boolean }) {
  const mat = useRef<THREE.MeshBasicMaterial>(null!)
  const canvasTex = useMemo(() => {
    const c = makeScreenCanvas()
    drawScreen(c, 0)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }, [])
  const videoTex = useMemo(() => {
    if (!videoEl) return null
    const t = new THREE.VideoTexture(videoEl)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }, [videoEl])
  useEffect(() => () => videoTex?.dispose(), [videoTex])
  const last = useRef(0)
  const fitted = useRef('')
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const live = !!videoEl && !!videoTex && videoEl.readyState >= 2 && videoEl.videoWidth > 0
    if (live) {
      // mirrored cover-fit into the 16:9 screen
      const key = `${videoEl!.videoWidth}x${videoEl!.videoHeight}`
      if (fitted.current !== key) {
        fitted.current = key
        const A = SCREEN.w / SCREEN.h
        const a = videoEl!.videoWidth / videoEl!.videoHeight
        if (a < A) {
          const ry = a / A
          videoTex!.repeat.set(-1, ry)
          videoTex!.offset.set(1, (1 - ry) / 2)
        } else {
          const rx = A / a
          videoTex!.repeat.set(-rx, 1)
          videoTex!.offset.set((1 + rx) / 2, 0)
        }
      }
      if (mat.current.map !== videoTex) {
        mat.current.map = videoTex
        mat.current.needsUpdate = true
      }
    } else {
      if (mat.current.map !== canvasTex) {
        mat.current.map = canvasTex
        mat.current.needsUpdate = true
      }
      if (t - last.current > (rm ? 0.5 : 0.09)) {
        last.current = t
        drawScreen(canvasTex.image as HTMLCanvasElement, t)
        canvasTex.needsUpdate = true
      }
    }
  })
  return (
    <mesh position={SCREEN.center}>
      <planeGeometry args={[SCREEN.w, SCREEN.h]} />
      <meshBasicMaterial ref={mat} map={canvasTex} toneMapped={false} />
    </mesh>
  )
}

// ---------- animated bits at the charge dock and play pad ----------
function ChargeFx() {
  const arcs = useRef<THREE.Mesh>(null!)
  const mat = useRef<THREE.MeshBasicMaterial>(null!)
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const k = (t * 0.6) % 1
    arcs.current.position.y = 0.2 + k * 2.6
    const s = 1.3 - k * 0.5
    arcs.current.scale.set(s, s, 1)
    mat.current.opacity = (1 - k) * 0.7
  })
  const [px, pz] = CHARGE.pad
  return (
    <mesh ref={arcs} position={[px, 0.2, pz]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.95, 1.05, 40]} />
      <meshBasicMaterial ref={mat} color={PALETTE.cyan} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  )
}

function makeBallTexture() {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 64
  const g = c.getContext('2d')!
  const cols = ['#ff5d8f', '#f3e6cf', '#3be2ff', '#f3e6cf']
  for (let i = 0; i < 8; i++) {
    g.fillStyle = cols[i % 4]
    g.fillRect(i * 16, 0, 16, 64)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function PlayBall({ rm }: { rm: boolean }) {
  const ball = useRef<THREE.Mesh>(null!)
  const tex = useMemo(makeBallTexture, [])
  const [x, , z] = PLAY.tramp
  useFrame(({ clock }) => {
    const t = clock.elapsedTime * (rm ? 0.4 : 1)
    const ph = (t * 1.1) % 1
    const h = 4 * ph * (1 - ph)
    ball.current.position.set(x, 1.52 + 0.45 + h * 2.4, z)
    const sq = ph < 0.06 || ph > 0.94 ? 0.82 : 1
    ball.current.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq))
    ball.current.rotation.set(t * 1.3, t * 0.7, 0)
  })
  return (
    <mesh ref={ball}>
      <sphereGeometry args={[0.45, 24, 16]} />
      <meshStandardMaterial map={tex} roughness={0.45} metalness={0.05} />
    </mesh>
  )
}

// ---------- hall of bots statues ----------
const STAGE_H: Record<string, number> = { egg: 0.75, bitling: 0.8, bot: 1, mech: 1.12 }

function Statue({ row, spot }: { row: LeaderboardRow; spot: (typeof PODIUM.spots)[number] }) {
  const geo = useMemo(() => {
    const m = new Merge()
    const cols = row.parts.map((p) => safeColor(p.color, '#c4ad8f'))
    const body = cols[0] ?? '#c4ad8f'
    const head = cols[1] ?? '#b39b7d'
    const acc = cols[2] ?? PALETTE.orange
    const s = STAGE_H[row.stage] ?? 1
    if (row.stage === 'egg') {
      m.add(new THREE.SphereGeometry(0.42, 16, 12), body, [0, 0.5, 0], [0, 0, 0], [1, 1.3, 1])
    } else {
      m.box('#24201c', [0, 0.12 * s, 0], [0.8 * s, 0.24 * s, 0.5 * s])
      m.add(new THREE.BoxGeometry(1, 1, 1), body, [0, 0.55 * s, 0], [0, 0, 0], [0.72 * s, 0.6 * s, 0.52 * s])
      m.box(acc, [-0.42 * s, 0.6 * s, 0], [0.1 * s, 0.34 * s, 0.14 * s])
      m.box(acc, [0.42 * s, 0.6 * s, 0], [0.1 * s, 0.34 * s, 0.14 * s])
      m.box(head, [0, 1.12 * s, 0], [0.62 * s, 0.46 * s, 0.5 * s])
      m.box('#0b1416', [0, 1.13 * s, 0.252 * s], [0.48 * s, 0.24 * s, 0.01])
      m.add(cylGeo(6), acc, [0.16 * s, 1.5 * s, 0], [0, 0, 0], [0.025 * s, 0.32 * s, 0.025 * s])
      m.add(new THREE.SphereGeometry(0.07 * s, 8, 6), acc, [0.16 * s, 1.68 * s, 0])
    }
    return m.build()
  }, [row])
  const eyes = useMemo(() => {
    const m = new Merge()
    const s = STAGE_H[row.stage] ?? 1
    if (row.stage !== 'egg') {
      m.box(PALETTE.cyan, [-0.11 * s, 1.14 * s, 0.26 * s], [0.08 * s, 0.1 * s, 0.01])
      m.box(PALETTE.cyan, [0.11 * s, 1.14 * s, 0.26 * s], [0.08 * s, 0.1 * s, 0.01])
    }
    return m.build()
  }, [row])
  const label = useMemo(() => makeLabelTexture(`#${row.rank} ${row.name}`, row.archetype || null, row.rank === 1 ? PALETTE.gold : PALETTE.amber, 512, 140), [row])
  useEffect(() => () => {
    geo?.dispose()
    eyes?.dispose()
    label.dispose()
  }, [geo, eyes, label])
  const [x, y, z] = spot.pos
  const a = PODIUM.f.a
  return (
    <group>
      <group position={[x, y + 0.06, z]} rotation={[0, a, 0]} scale={1.25}>
        {geo && (
          <mesh geometry={geo}>
            <meshStandardMaterial vertexColors metalness={0.55} roughness={0.45} />
          </mesh>
        )}
        {eyes && (
          <mesh geometry={eyes}>
            <meshBasicMaterial vertexColors toneMapped={false} />
          </mesh>
        )}
      </group>
      <sprite position={[x, y + 2.75, z]} scale={[2.9, 0.8, 1]} renderOrder={5}>
        <spriteMaterial map={label} transparent depthWrite={false} toneMapped={false} />
      </sprite>
    </group>
  )
}

// ---------- prompts ----------
function Prompt({ zone, touch, onClick }: { zone: ZoneId; touch: boolean; onClick: () => void }) {
  const z = ZONE_BY_ID[zone]
  const [sx, sz] = STANDS[zone]
  const pos: [number, number, number] = [(sx * 2 + z.pos[0]) / 3, 3.7, (sz * 2 + z.pos[1]) / 3]
  return (
    <Html position={pos} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
      <button
        type="button"
        className="kb-world-prompt"
        onClick={(e) => {
          e.stopPropagation()
          onClick()
        }}
        onPointerDown={(e) => e.stopPropagation()}
        style={{ ['--zc' as string]: z.color }}
        aria-label={`${z.verb} at the ${ZONE_LABEL[zone]}`}
      >
        {touch ? (
          <span>{z.touchVerb}</span>
        ) : (
          <>
            <span>{z.verb}</span>
            <kbd>E</kbd>
          </>
        )}
      </button>
    </Html>
  )
}

export interface ZonesProps {
  active: ZoneId | null
  showPrompt: boolean
  touch: boolean
  rm: boolean
  leaderboard?: LeaderboardRow[]
  videoEl?: HTMLVideoElement | null
  onPrompt: (z: ZoneId) => void
  onZoneClick: (z: ZoneId) => void
}

const HIT_R: Record<ZoneId, number> = { live: 4.5, snack: 3, charge: 2.2, play: 2.8, leaderboard: 2.8 }
const HIT_H: Record<ZoneId, number> = { live: 9, snack: 4, charge: 10, play: 3, leaderboard: 5.5 }

export default function Zones({ active, showPrompt, touch, rm, leaderboard, videoEl, onPrompt, onZoneClick }: ZonesProps) {
  const top3 = useMemo(() => (leaderboard ?? []).slice().sort((a, b) => a.rank - b.rank).slice(0, 3), [leaderboard])
  const hitMat = useMemo(() => new THREE.MeshBasicMaterial({ visible: false }), [])
  return (
    <group>
      {ZONES.map((z) => (
        <ZoneMarker key={z.id} z={z} active={active === z.id} />
      ))}
      <Billboard videoEl={videoEl} rm={rm} />
      <ChargeFx />
      <PlayBall rm={rm} />
      {top3.map((row, i) => (
        <Statue key={`${row.rank}-${row.name}`} row={row} spot={PODIUM.spots[i]} />
      ))}
      {/* invisible click targets for each landmark */}
      {ZONES.map((z) => (
        <mesh
          key={z.id}
          position={[z.pos[0], HIT_H[z.id] / 2, z.pos[1]]}
          material={hitMat}
          onClick={(e) => {
            if (e.delta > 6) return
            e.stopPropagation()
            onZoneClick(z.id)
          }}
          onPointerOver={() => (document.body.style.cursor = 'pointer')}
          onPointerOut={() => (document.body.style.cursor = '')}
        >
          <cylinderGeometry args={[HIT_R[z.id], HIT_R[z.id], HIT_H[z.id], 12]} />
        </mesh>
      ))}
      {showPrompt && active && <Prompt zone={active} touch={touch} onClick={() => onPrompt(active)} />}
    </group>
  )
}
