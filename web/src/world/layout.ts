import type { ZoneId } from './types'

/** World units per real metre. The robot (~2 units tall) reads as a ~0.8 m bot. */
export const MPU = 2.5

export const YARD_R = 17.6 // the bot stays inside this circle
export const FENCE_R = 20.5
export const BOT_R = 0.7
export const NEST_R = 1.7

export const PALETTE = {
  bg: '#0f0e0c',
  orange: '#ff7a1a',
  cyan: '#3be2ff',
  amber: '#ffb347',
  pink: '#ff5d8f',
  gold: '#ffd36b',
  sodium: '#ffa64d',
}

export interface ZoneDef {
  id: ZoneId
  pos: [number, number] // landmark centre (x, z)
  standDist: number // how far in front of the landmark (towards the plaza) the bot stands
  color: string
  verb: string
  touchVerb: string
  labelY: number
  slab?: number
}

export const ZONES: ZoneDef[] = [
  { id: 'live', pos: [0, -15], standDist: 5, color: PALETTE.orange, verb: 'Go live', touchVerb: 'Tap to go live', labelY: 9.4, slab: 5.2 },
  { id: 'snack', pos: [-13, -4.5], standDist: 4.4, color: PALETTE.amber, verb: 'Snack', touchVerb: 'Tap to snack', labelY: 6.2 },
  { id: 'charge', pos: [13, -4.5], standDist: 3.8, color: PALETTE.cyan, verb: 'Charge', touchVerb: 'Tap to charge', labelY: 8.8 },
  { id: 'play', pos: [11.5, 10], standDist: 4.6, color: PALETTE.pink, verb: 'Play', touchVerb: 'Tap to play', labelY: 5.4 },
  { id: 'leaderboard', pos: [-11.5, 10], standDist: 4.6, color: PALETTE.gold, verb: 'See the hall', touchVerb: 'Tap to see the hall', labelY: 6.4 },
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

/** Lamp posts around the plaza, strung with lights. */
export const LAMPS: [number, number][] = [
  [6.9, -5.1],
  [-6.9, -5.1],
  [-8.4, 3.4],
  [2.8, 9.2],
  [8.4, 3.4],
]

/** Loose props inside the drivable area (they collide). */
export const CANS: [number, number][] = [[-5.6, -7.4], [3.4, -8.4], [-3.4, 10.4], [10.6, 2.0], [-12.2, -0.9], [-12.0, -8.2]]
export const GENERATOR: [number, number] = [11.4, -1.5]
export const JERRY: [number, number] = [11.2, -7.6]

export const COVERED_CAR = { x: 9.6, z: -13.2, rot: 0.95 }

export const OBSTACLES: Obstacle[] = [
  // live billboard scaffold
  { x: -3.4, z: -15, r: 1.1 },
  { x: 0, z: -15, r: 1.1 },
  { x: 3.4, z: -15, r: 1.1 },
  // snack heap + hopper
  { x: -13, z: -4.5, r: 2.9 },
  // charge pylon + generator
  { x: 13, z: -4.5, r: 1.5 },
  { x: GENERATOR[0], z: GENERATOR[1], r: 1.0 },
  { x: JERRY[0], z: JERRY[1], r: 0.8 },
  // play ramp / trampoline
  { x: 11.5, z: 10, r: 2.7 },
  // hall podium
  { x: -11.5, z: 10, r: 2.6 },
  // covered car (two circles along its length)
  { x: COVERED_CAR.x + Math.sin(COVERED_CAR.rot) * 2.6, z: COVERED_CAR.z + Math.cos(COVERED_CAR.rot) * 2.6, r: 2.4 },
  { x: COVERED_CAR.x - Math.sin(COVERED_CAR.rot) * 2.6, z: COVERED_CAR.z - Math.cos(COVERED_CAR.rot) * 2.6, r: 2.4 },
  // interior props
  { x: -8.5, z: -11.6, r: 2.3 }, // barrel stack
  { x: 15.2, z: 2.6, r: 1.4 }, // crate stack
  { x: -15.4, z: 2.4, r: 1.4 }, // tyre stack
  { x: 0.5, z: 14.4, r: 1.9 },
  ...LAMPS.map(([x, z]) => ({ x, z, r: 0.45 })),
  ...CANS.map(([x, z]) => ({ x, z, r: 0.75 })),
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
