import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import type { LeaderboardRow } from '@shared/types'
import { safeColor } from '../pet/kit'
import { Merge, cylGeo, makeSignTexture } from './art'
import { PALETTE, STANDS, ZONES, ZONE_BY_ID, type ZoneDef } from './layout'
import { FONT, INK, loadFont, toonMesh } from './toon'
import type { ZoneId } from './types'
import { ZONE_LABEL } from './types'
import { CHARGE, PLAY, PODIUM, SCREEN } from './Yard'

function useFontReady() {
  const [ready, setReady] = useState(0)
  useEffect(() => {
    let live = true
    void loadFont().then(() => live && setReady(1))
    return () => {
      live = false
    }
  }, [])
  return ready
}

// ---------- soft ground ring + wooden name sign per zone ----------
function ZoneMarker({ z, active, ready }: { z: ZoneDef; active: boolean; ready: number }) {
  const ring = useRef<THREE.Mesh>(null!)
  const mat = useRef<THREE.MeshBasicMaterial>(null!)
  const k = useRef(0)
  const label = useMemo(() => makeSignTexture(ZONE_LABEL[z.id], null, { w: 512, h: 128 }), [z, ready])
  useEffect(() => () => label.dispose(), [label])
  const [sx, sz] = STANDS[z.id]
  useFrame(({ clock }, dt) => {
    k.current = THREE.MathUtils.damp(k.current, active ? 1 : 0, 6, dt)
    const t = clock.elapsedTime
    mat.current.opacity = 0.45 + 0.1 * Math.sin(t * 2 + z.pos[0]) + k.current * 0.45
    const s = 1 + k.current * 0.1 + Math.sin(t * 2.4) * 0.02 * k.current
    ring.current.scale.set(s, s, 1)
  })
  return (
    <group>
      <mesh ref={ring} position={[sx, 0.05, sz]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4} raycast={() => {}}>
        <ringGeometry args={[1.8, 2.05, 48, 1]} />
        <meshBasicMaterial ref={mat} color={z.color} transparent depthWrite={false} />
      </mesh>
      <sprite position={[z.pos[0], z.labelY, z.pos[1]]} scale={[3.8, 0.95, 1]} renderOrder={5} raycast={() => {}}>
        <spriteMaterial map={label} transparent alphaTest={0.4} />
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
  g.fillStyle = '#fbf3dc'
  g.fillRect(0, 0, W, H)
  // faint paper stripes
  g.fillStyle = 'rgba(226,196,143,0.22)'
  for (let y = 0; y < H; y += 18) g.fillRect(0, y, W, 9)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const wob = Math.sin(t * 2) * 0.02
  g.save()
  g.translate(W / 2, H / 2 - 14)
  g.rotate(-0.04 + wob)
  g.font = `700 104px ${FONT}`
  g.lineJoin = 'round'
  // Spaced out with a thinner ink line so the narrow "I" isn't swallowed between L and V.
  g.letterSpacing = '10px'
  g.lineWidth = 9
  g.strokeStyle = INK
  g.strokeText('GO LIVE', 0, 0)
  g.fillStyle = '#e5533d'
  g.fillText('GO LIVE', 0, 0)
  g.letterSpacing = '0px'
  g.restore()
  g.font = `600 22px ${FONT}`
  g.fillStyle = INK
  g.fillText('Hold scrap up to the camera. I will eat it.', W / 2, H / 2 + 72)
  // OFF AIR chip with a blinking dot
  const on = Math.floor(t * 1.4) % 2 === 0
  g.fillStyle = INK
  g.beginPath()
  g.roundRect(18, 16, 122, 34, 17)
  g.fill()
  g.fillStyle = on ? '#e5533d' : 'rgba(229,83,61,0.35)'
  g.beginPath()
  g.arc(38, 33, 7, 0, Math.PI * 2)
  g.fill()
  g.font = `600 17px ${FONT}`
  g.fillStyle = '#fbf3dc'
  g.textAlign = 'left'
  g.fillText('OFF AIR', 52, 34)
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
      if (t - last.current > (rm ? 1 : 0.25)) {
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
    <mesh ref={arcs} position={[px, 0.2, pz]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => {}}>
      <ringGeometry args={[0.95, 1.05, 40]} />
      <meshBasicMaterial ref={mat} color="#ffffff" transparent depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  )
}

function makeBallTexture() {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 64
  const g = c.getContext('2d')!
  const cols = [PALETTE.tomato, '#fbf3dc', PALETTE.sky, '#fbf3dc']
  for (let i = 0; i < 8; i++) {
    g.fillStyle = cols[i % 4]
    g.fillRect(i * 16, 0, 16, 64)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function PlayBall({ rm }: { rm: boolean }) {
  const ball = useMemo(() => toonMesh(new THREE.SphereGeometry(0.45, 24, 16), { map: makeBallTexture(), outline: 0.03 }), [])
  const [x, , z] = PLAY.tramp
  useFrame(({ clock }) => {
    const t = clock.elapsedTime * (rm ? 0.4 : 1)
    const ph = (t * 1.1) % 1
    const h = 4 * ph * (1 - ph)
    ball.position.set(x, PLAY.top + 0.45 + h * 2.4, z)
    const sq = ph < 0.06 || ph > 0.94 ? 0.82 : 1
    ball.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq))
    ball.rotation.set(t * 1.3, t * 0.7, 0)
  })
  useEffect(() => {
    ball.castShadow = true
    ball.raycast = () => {}
  }, [ball])
  return <primitive object={ball} />
}

// ---------- hall of bots statues ----------
const STAGE_H: Record<string, number> = { egg: 0.75, bitling: 0.8, bot: 1, mech: 1.12 }

function Statue({ row, spot, ready }: { row: LeaderboardRow; spot: (typeof PODIUM.spots)[number]; ready: number }) {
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
      m.box('#fbf3dc', [0, 0.12 * s, 0], [0.8 * s, 0.24 * s, 0.5 * s])
      m.add(new THREE.BoxGeometry(1, 1, 1), body, [0, 0.55 * s, 0], [0, 0, 0], [0.72 * s, 0.6 * s, 0.52 * s])
      m.box(acc, [-0.42 * s, 0.6 * s, 0], [0.1 * s, 0.34 * s, 0.14 * s])
      m.box(acc, [0.42 * s, 0.6 * s, 0], [0.1 * s, 0.34 * s, 0.14 * s])
      m.box(head, [0, 1.12 * s, 0], [0.62 * s, 0.46 * s, 0.5 * s])
      m.box(INK, [0, 1.13 * s, 0.252 * s], [0.48 * s, 0.24 * s, 0.01])
      m.add(cylGeo(6), acc, [0.16 * s, 1.5 * s, 0], [0, 0, 0], [0.025 * s, 0.32 * s, 0.025 * s])
      m.add(new THREE.SphereGeometry(0.07 * s, 8, 6), acc, [0.16 * s, 1.68 * s, 0])
    }
    return m.build()
  }, [row])
  const eyes = useMemo(() => {
    const m = new Merge()
    const s = STAGE_H[row.stage] ?? 1
    if (row.stage !== 'egg') {
      m.box('#bfe8ff', [-0.11 * s, 1.14 * s, 0.26 * s], [0.08 * s, 0.1 * s, 0.01])
      m.box('#bfe8ff', [0.11 * s, 1.14 * s, 0.26 * s], [0.08 * s, 0.1 * s, 0.01])
    }
    return m.build()
  }, [row])
  const label = useMemo(() => makeSignTexture(`#${row.rank} ${row.name}`, row.archetype || null, { w: 512, h: 150, board: row.rank === 1 ? '#c98f3a' : undefined }), [row, ready])
  const body = useMemo(() => (geo ? toonMesh(geo, { vertexColors: true, outline: 0.02 }) : null), [geo])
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
        {body && <primitive object={body} />}
        {eyes && (
          <mesh geometry={eyes}>
            <meshBasicMaterial vertexColors />
          </mesh>
        )}
      </group>
      <sprite position={[x, y + 2.75, z]} scale={[2.6, 0.76, 1]} renderOrder={5} raycast={() => {}}>
        <spriteMaterial map={label} transparent alphaTest={0.4} />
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
const HIT_H: Record<ZoneId, number> = { live: 7.5, snack: 3.6, charge: 6.8, play: 2, leaderboard: 5 }

export default function Zones({ active, showPrompt, touch, rm, leaderboard, videoEl, onPrompt, onZoneClick }: ZonesProps) {
  const top3 = useMemo(() => (leaderboard ?? []).slice().sort((a, b) => a.rank - b.rank).slice(0, 3), [leaderboard])
  const hitMat = useMemo(() => new THREE.MeshBasicMaterial({ visible: false }), [])
  const ready = useFontReady()
  return (
    <group>
      {ZONES.map((z) => (
        <ZoneMarker key={z.id} z={z} active={active === z.id} ready={ready} />
      ))}
      <Billboard videoEl={videoEl} rm={rm} />
      <ChargeFx />
      <PlayBall rm={rm} />
      {top3.map((row, i) => (
        <Statue key={`${row.rank}-${row.name}`} row={row} spot={PODIUM.spots[i]} ready={ready} />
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
