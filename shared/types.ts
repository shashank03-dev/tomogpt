// Shared contract between server and web. Keep in sync on both sides.

export const CATEGORIES = ['food', 'metal', 'paper', 'electronics', 'cloth', 'plastic', 'glass', 'other'] as const
export type Category = (typeof CATEGORIES)[number]

// Each category of thing the bot eats grows one body part.
export type Slot = 'belly' | 'antenna' | 'wings' | 'eyes' | 'scarf' | 'shield' | 'visor' | 'badge'
export const SLOT_FOR: Record<Category, Slot> = {
  food: 'belly',
  metal: 'antenna',
  paper: 'wings',
  electronics: 'eyes',
  cloth: 'scarf',
  plastic: 'shield',
  glass: 'visor',
  other: 'badge',
}

export type Stage = 'egg' | 'bitling' | 'bot' | 'mech'

// Body type, picked once at hatch. Each one looks and moves differently.
//   sprocket: the classic boxy bot on wheels
//   puff: fluffy round fur-ball on jointed bird-like legs with big knees
//   pip: small round hopper with a long neck and spring legs
export const SPECIES = ['sprocket', 'puff', 'pip'] as const

/** The bot's first line in typed chat while it knows nothing about its owner. */
export const CHAT_OPENER = 'Bzzt! New owner detected. What should I call you, and what do you love doing?'
export type Species = (typeof SPECIES)[number]
export type Expression = 'happy' | 'neutral' | 'sad' | 'hungry' | 'tired'
export type Emote = 'eat' | 'yuck' | 'dance' | 'spin' | 'jump' | 'charge' | 'play' | 'hatch'

// All stats are 0..100, higher is better. belly = how full it is.
export interface Stats {
  belly: number
  battery: number
  mood: number
}

export interface Part {
  slot: Slot
  category: Category
  color: string // hex like #c0c0c0
  count: number // how many things of this category it has eaten (part grows with it)
  lastItem: string
}

export interface Meal {
  id: number
  item: string
  category: Category
  color: string
  verdict: 'yum' | 'yuck'
  at: string // ISO time
}

export interface Personality {
  archetype: string // e.g. "Iron Gut"
  line: string // one short sentence about who it became and why
}

export interface PetView {
  id: number
  name: string
  owner: string
  species: Species
  // What the owner told the bot about themselves at the start (likes, what they do). null = not asked yet, '' = skipped.
  about: string | null
  stage: Stage
  stats: Stats
  expression: Expression
  parts: Part[]
  personality: Personality
  meals: { total: number; recent: Meal[] }
  hatchedAt: string | null
  ageHours: number
}

export interface LeaderboardRow {
  rank: number
  name: string
  owner: string
  species: Species
  stage: Stage
  mood: number
  archetype: string
  parts: Part[]
}

export type CareAction = 'snack' | 'charge' | 'play'

// Places in the open-world scrapyard. Care actions happen by going to a place.
export type ZoneId = 'snack' | 'charge' | 'play' | 'live' | 'leaderboard'
export const ZONES: readonly ZoneId[] = ['snack', 'charge', 'play', 'live', 'leaderboard']

// Glowing scrap lying around the yard. Driving over one collects it.
export type PickupKind = 'bolt' | 'cell' | 'gear'

// ---- Live voice WebSocket protocol (/api/live) ----
// Browser -> server
//   binary message: raw PCM16 little-endian mono 16 kHz mic audio
//   JSON text messages: ClientMsg
export type ClientMsg =
  | { type: 'frame'; data: string } // base64 JPEG, no data: prefix, ~1 fps max
  | { type: 'text'; text: string }
  | { type: 'mic_end' } // mic paused or muted
  | { type: 'event'; text: string } // something happened in the world (arrived at a place, picked up scrap); the pet may comment
// Server -> browser
//   binary message: raw PCM16 little-endian mono 24 kHz pet voice audio
//   JSON text messages: ServerMsg
export type ServerMsg =
  | { type: 'ready' }
  | { type: 'transcript'; who: 'user' | 'pet'; text: string } // incremental chunks, append them
  | { type: 'interrupted' } // user talked over the pet: flush queued playback now
  | { type: 'turn_complete' }
  | { type: 'pet'; pet: PetView; emote?: Emote; meal?: Meal }
  | { type: 'go'; zone: ZoneId } // the pet decided (by voice) to drive to a place: start world travel
  | { type: 'error'; message: string }
