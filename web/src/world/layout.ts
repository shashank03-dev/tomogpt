import type { ZoneId } from './types'

/** World units per real metre. The robot (~2 units tall) reads as a ~0.8 m bot. */
export const MPU = 2.5

export const YARD_R = 17.6 // the bot stays inside this circle
export const FENCE_R = 20.5
export const BOT_R = 0.7
export const NEST_R = 1.7

/** Warm dusk palette: orange paths, olive grass, pink/purple/yellow trees, teal water, purple shade. */
export const PALETTE = {
  bg: '#1a0f2b',
  ink: '#2b1a3f',
  cream: '#fbe9dc',
  grass: '#b3a43a',
  grassDark: '#8c8a2c',
  dirt: '#f39a55',
  wood: '#c9774a',
  woodDark: '#5b3a5e',
  leaf: '#e86f9a',
  leafLight: '#ff9a8a',
  tomato: '#e8483f',
  sky: '#2ec4b6',
  sun: '#ffc145',
  pink: '#ff6fa8',
  rock: '#c9b6e8',
  // legacy names kept for zone accents
  orange: '#e8483f',
  cyan: '#2ec4b6',
  amber: '#ffc145',
  gold: '#ffc145',
}

export interface ZoneDef {
  id: ZoneId
  pos: [number, number] // landmark centre (x, z)
  standDist: number // how far in front of the landmark (towards the plaza) the bot stands
  color: string
  verb: string
  touchVerb: string
  labelY: number
}

export const ZONES: ZoneDef[] = [
  { id: 'live', pos: [0, -15], standDist: 5, color: PALETTE.tomato, verb: 'Go live', touchVerb: 'Tap to go live', labelY: 8.4 },
  { id: 'snack', pos: [-13, -4.5], standDist: 4.4, color: PALETTE.sun, verb: 'Snack', touchVerb: 'Tap to snack', labelY: 5.6 },
  { id: 'charge', pos: [13, -4.5], standDist: 3.8, color: PALETTE.sky, verb: 'Charge', touchVerb: 'Tap to charge', labelY: 7.2 },
  { id: 'play', pos: [11.5, 10], standDist: 4.6, color: PALETTE.pink, verb: 'Play', touchVerb: 'Tap to play', labelY: 4.6 },
  { id: 'leaderboard', pos: [-11.5, 10], standDist: 4.6, color: PALETTE.sun, verb: 'See the hall', touchVerb: 'Tap to see the hall', labelY: 6.4 },
]

export const ZONE_BY_ID = Object.fromEntries(ZONES.map((z) => [z.id, z])) as Record<ZoneId, ZoneDef>

function standOf(z: ZoneDef): [number, number] {
  const [x, y] = z.pos
  const l = Math.hypot(x, y) || 1
  return [x - (x / l) * z.standDist, y - (y / l) * z.standDist]
}
export const STANDS = Object.fromEntries(ZONES.map((z) => [z.id, standOf(z)])) as Record<ZoneId, [number, number]>
/** Heading (rotation.y) that faces from the stand point to the landmark. */
export const FACE = Object.fromEntries(
  ZONES.map((z) => {
    const [sx, sz] = STANDS[z.id]
    return [z.id, Math.atan2(z.pos[0] - sx, z.pos[1] - sz)]
  }),
) as Record<ZoneId, number>

export const ZONE_ENTER = 2.6
export const ZONE_EXIT = 3.4

export interface Obstacle {
  x: number
  z: number
  r: number
}

/** Round-canopy trees inside the meadow (they collide). [x, z, size] */
export const TREES: [number, number, number][] = [
  [-6.4, -9.6, 1.1],
  [6.8, -10.4, 1.0],
  [-15.2, 3.2, 1.0],
  [15.6, 3.4, 0.95],
  [0.8, 15.6, 1.05],
  [-6.2, 15.0, 0.85],
]
/** Pines inside the meadow. [x, z, size] */
export const PINES: [number, number, number][] = [
  [-8.0, -13.8, 1.0],
  [10.2, -13.4, 1.1],
  [15.4, -10.2, 0.9],
  [-15.6, -9.8, 0.95],
  [6.8, 15.4, 0.9],
]
/** Bush clusters (they collide). [x, z, size] */
export const BUSHES: [number, number, number][] = [
  [-8.6, 4.2, 1.0],
  [8.8, 4.0, 0.9],
  [-4.2, -11.8, 0.8],
  [4.4, -12.2, 0.85],
  [-16.4, -1.4, 0.9],
  [16.6, -0.6, 0.8],
  [-3.6, 13.6, 0.8],
]
/** Junk piles (tyres, crates, cans). [x, z, size] */
export const JUNK: [number, number, number][] = [
  [-12.8, 2.4, 0.8],
  [12.8, 2.2, 0.8],
  [3.6, 12.2, 0.9],
  [12.6, -11.2, 0.9],
]
/** Signpost in the plaza that points at every zone. */
// left of the plaza so it doesn't hide the big letters from the spawn camera
export const SIGNPOST: [number, number] = [-2.4, -3.4]
export const POND = { x: -12.4, z: -12.2, r: 2.6 }

export const OBSTACLES: Obstacle[] = [
  // live billboard posts
  { x: -3.4, z: -15, r: 0.9 },
  { x: 3.4, z: -15, r: 0.9 },
  { x: 0, z: -15.4, r: 0.8 },
  // snack stall + heap
  { x: -13, z: -4.5, r: 2.7 },
  // charge pole + battery sign
  { x: 13, z: -4.5, r: 1.4 },
  // play pad ramp
  { x: 11.5, z: 10, r: 2.5 },
  // hall stage
  { x: -11.5, z: 10, r: 2.6 },
  { x: POND.x, z: POND.z, r: POND.r },
  { x: SIGNPOST[0], z: SIGNPOST[1], r: 0.45 },
  ...TREES.map(([x, z, s]) => ({ x, z, r: 0.55 * s + 0.2 })),
  ...PINES.map(([x, z, s]) => ({ x, z, r: 0.9 * s })),
  ...BUSHES.map(([x, z, s]) => ({ x, z, r: 1.1 * s })),
  ...JUNK.map(([x, z, s]) => ({ x, z, r: 1.3 * s })),
  // north gate posts
  ...[-1, 1].map((sg) => ({ x: Math.sin(sg * 0.13) * 20.5, z: Math.cos(sg * 0.13) * 20.5, r: 0.4 })),
  // lookout telescope and bench
  { x: 5.4, z: 80.4, r: 0.6 },
  { x: 0.6, z: 79.6, r: 1.0 },
]

/** Pickup spawn candidates: clear of obstacles, zones and the plaza centre. */
export function isFreeSpot(x: number, z: number) {
  if (Math.hypot(x, z) > YARD_R - 1.2) return false
  if (Math.hypot(x, z) < 5) return false
  for (const o of OBSTACLES) if (Math.hypot(x - o.x, z - o.z) < o.r + 1.4) return false
  for (const zn of ZONES) {
    const [sx, sz] = STANDS[zn.id]
    if (Math.hypot(x - sx, z - sz) < ZONE_EXIT + 0.5) return false
  }
  return true
}

// ---------- the long trail out of the north gate ----------
/** Gate posts at +z on the fence, half-angle of the opening. */
export const GATE_A = 0.13
/** Winding trail from the plaza out through the gate to the lookout. [x, z] */
export const TRAIL: [number, number][] = [
  [0, 16], [0, 24], [2.6, 30], [5.4, 36], [4.6, 42], [0.6, 47], [-1.2, 50.5], [-4.2, 56], [-3.6, 62], [0, 67.5], [2.8, 72.5],
]
/** The bot's centre stays within this distance of the trail line. */
export const TRAIL_W = 1.9
/** Stream crossing the trail, and the bridge over it (centre, heading along the trail, half length / half width). */
export const STREAM_Z = 49
export const BRIDGE = { x: -0.3, z: 48.8, a: Math.atan2(-1.8, 3.5), len: 3.6, w: 2.3 }
/** Round lookout platform at the far end. */
export const LOOKOUT = { x: 3.6, z: 77, r: 5.2 }

/** Nearest point on the trail line and the distance to it. */
export function trailNearest(x: number, z: number): { x: number; z: number; d: number; t: number } {
  let best = { x: TRAIL[0][0], z: TRAIL[0][1], d: Infinity, t: 0 }
  let acc = 0
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const [ax, az] = TRAIL[i]
    const [bx, bz] = TRAIL[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const L = Math.hypot(dx, dz)
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (L * L)))
    const px = ax + dx * u
    const pz = az + dz * u
    const d = Math.hypot(x - px, z - pz)
    if (d < best.d) best = { x: px, z: pz, d, t: acc + u * L }
    acc += L
  }
  return best
}

/** Total trail length in world units. */
export const TRAIL_LEN = TRAIL.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - TRAIL[i][0], p[1] - TRAIL[i][1]), 0)

/** Point and heading at distance t along the trail. */
export function trailAt(t: number): { x: number; z: number; a: number } {
  let acc = 0
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const [ax, az] = TRAIL[i]
    const [bx, bz] = TRAIL[i + 1]
    const L = Math.hypot(bx - ax, bz - az)
    if (t <= acc + L || i === TRAIL.length - 2) {
      const u = Math.max(0, Math.min(1, (t - acc) / L))
      return { x: ax + (bx - ax) * u, z: az + (bz - az) * u, a: Math.atan2(bx - ax, bz - az) }
    }
    acc += L
  }
  return { x: TRAIL[0][0], z: TRAIL[0][1], a: 0 }
}

/** Where the bot may be: the yard circle, the trail corridor, the lookout. Pushes (x, z) back inside. */
export function clampWalkable(p: { x: number; z: number }) {
  const r = Math.hypot(p.x, p.z)
  if (r <= YARD_R) return false
  const n = trailNearest(p.x, p.z)
  if (n.d <= TRAIL_W) return false
  const lo = Math.hypot(p.x - LOOKOUT.x, p.z - LOOKOUT.z)
  if (lo <= LOOKOUT.r - BOT_R) return false
  // push to whichever allowed area is nearest
  const toYard = r - YARD_R
  const toTrail = n.d - TRAIL_W
  const toLook = lo - (LOOKOUT.r - BOT_R)
  if (toYard <= toTrail && toYard <= toLook) {
    p.x *= YARD_R / r
    p.z *= YARD_R / r
  } else if (toTrail <= toLook) {
    const k = TRAIL_W / n.d
    p.x = n.x + (p.x - n.x) * k
    p.z = n.z + (p.z - n.z) * k
  } else {
    const k = (LOOKOUT.r - BOT_R) / lo
    p.x = LOOKOUT.x + (p.x - LOOKOUT.x) * k
    p.z = LOOKOUT.z + (p.z - LOOKOUT.z) * k
  }
  return true
}

/** Lanterns along the first stretch of trail, both sides. [x, z] */
export const LANTERNS: [number, number][] = (() => {
  const out: [number, number][] = []
  for (let t = 9; t < 30; t += 4.2) {
    const p = trailAt(t)
    for (const s of [-1, 1]) out.push([p.x + Math.cos(p.a) * 3.1 * s, p.z - Math.sin(p.a) * 3.1 * s])
  }
  return out
})()
