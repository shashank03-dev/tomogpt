import type { ZoneId } from './types'

/** World units per real metre. The robot (~2 units tall) reads as a ~0.8 m bot. */
export const MPU = 2.5

export const YARD_R = 17.6 // the bot stays inside this circle
export const FENCE_R = 20.5
export const BOT_R = 0.7
export const NEST_R = 1.7

/** Storybook meadow palette. */
export const PALETTE = {
  bg: '#efe4c2',
  ink: '#2b1d14',
  cream: '#fbf3dc',
  grass: '#8cc66b',
  grassDark: '#6fae55',
  dirt: '#e2c48f',
  wood: '#b98a5a',
  woodDark: '#8a5f3a',
  leaf: '#5aa346',
  leafLight: '#7cbf5a',
  tomato: '#e5533d',
  sky: '#4aa3df',
  sun: '#f2b33d',
  pink: '#e86fa0',
  rock: '#d9b98a',
  // legacy names kept for zone accents
  orange: '#e5533d',
  cyan: '#4aa3df',
  amber: '#f2b33d',
  gold: '#f2b33d',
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
export const SIGNPOST: [number, number] = [2.6, -3.6]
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
