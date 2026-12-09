import {
  CATEGORIES,
  SLOT_FOR,
  type CareAction,
  type Category,
  type Emote,
  type Expression,
  type Meal,
  type Part,
  type Personality,
  type PickupKind,
  type Stage,
  type Stats,
} from '../../shared/types.ts'

const HOUR = 3_600_000
const STEP_MIN = 5

// Points lost per hour, on game time rather than real life: a full belly lasts a few hours, and moving
// around the world burns it much faster (see applyExert). Mood drops faster while hungry or flat.
export const DECAY = { belly: 30, battery: 24, mood: 12, moodWhenNeglected: 18 }

export const clamp = (n: number) => Math.max(0, Math.min(100, n))
const round1 = (n: number) => Math.round(n * 10) / 10

export function decay(stats: Stats, elapsedMs: number): Stats {
  if (!(elapsedMs > 0)) return { ...stats }
  // Step in 5 minute slices so neglect speeds mood loss at the right moment. Cap at 30 days.
  const steps = Math.min(Math.floor(elapsedMs / (STEP_MIN * 60_000)), 30 * 24 * (60 / STEP_MIN))
  const restMs = elapsedMs - steps * STEP_MIN * 60_000
  let { belly, battery, mood } = stats
  const tick = (hours: number) => {
    const neglected = belly < 25 || battery < 20
    belly = clamp(belly - DECAY.belly * hours)
    battery = clamp(battery - DECAY.battery * hours)
    mood = clamp(mood - (DECAY.mood + (neglected ? DECAY.moodWhenNeglected : 0)) * hours)
  }
  for (let i = 0; i < steps; i++) tick(STEP_MIN / 60)
  if (steps < 30 * 24 * (60 / STEP_MIN)) tick(restMs / HOUR)
  return { belly: round1(belly), battery: round1(battery), mood: round1(mood) }
}

export function expressionFor(s: Stats): Expression {
  if (s.battery < 20) return 'tired'
  if (s.belly < 25) return 'hungry'
  if (s.mood < 30) return 'sad'
  if (s.mood >= 70 && s.belly >= 40 && s.battery >= 35) return 'happy'
  return 'neutral'
}

export interface CareResult {
  stats: Stats
  emote: Emote
  note: string
}

export function applyCare(s: Stats, action: CareAction): CareResult {
  switch (action) {
    case 'snack':
      if (s.belly >= 95) return { stats: { ...s, mood: clamp(s.mood - 4) }, emote: 'yuck', note: 'Too full. It pushed the snack away.' }
      return { stats: { ...s, belly: clamp(s.belly + 20), mood: clamp(s.mood + 3) }, emote: 'eat', note: 'Crunched a scrap snack.' }
    case 'charge':
      if (s.battery >= 95) return { stats: { ...s }, emote: 'spin', note: 'Already fully charged.' }
      return { stats: { ...s, battery: clamp(s.battery + 35) }, emote: 'charge', note: 'Plugged in and buzzing.' }
    case 'play':
      if (s.battery < 10) return { stats: { ...s, mood: clamp(s.mood - 2) }, emote: 'yuck', note: 'Too tired to play. Charge it first.' }
      return {
        stats: { belly: clamp(s.belly - 4), battery: clamp(s.battery - 6), mood: clamp(s.mood + 18) },
        emote: 'play',
        note: 'Had a great time playing.',
      }
  }
}

export const PICKUP_EFFECT: Record<PickupKind, Partial<Stats>> = {
  bolt: { belly: 6 },
  cell: { battery: 8 },
  gear: { mood: 6 },
}

export function applyPickup(s: Stats, kind: PickupKind): Stats {
  const e = PICKUP_EFFECT[kind]
  return {
    belly: clamp(s.belly + (e.belly ?? 0)),
    battery: clamp(s.battery + (e.battery ?? 0)),
    mood: clamp(s.mood + (e.mood ?? 0)),
  }
}

/** Driving, boosting and jumping burn belly and battery, like stamina in an open-world game. */
export const EXERT = { bellyPerUnit: 0.04, batteryPerUnit: 0.05, boostBelly: 0.03, boostBattery: 0.06, jumpBelly: 0.3, jumpBattery: 0.5 }
export interface Exertion { distance: number; boost: number; jumps: number }

export function applyExert(s: Stats, e: Exertion): Stats {
  return {
    belly: round1(clamp(s.belly - e.distance * EXERT.bellyPerUnit - e.boost * EXERT.boostBelly - e.jumps * EXERT.jumpBelly)),
    battery: round1(clamp(s.battery - e.distance * EXERT.batteryPerUnit - e.boost * EXERT.boostBattery - e.jumps * EXERT.jumpBattery)),
    mood: s.mood,
  }
}

// What eating one thing of each category does, when the bot likes it.
export const MEAL_EFFECT: Record<Category, Partial<Stats>> = {
  food: { belly: 22, mood: 4 },
  metal: { belly: 12, battery: 4, mood: 6 },
  paper: { belly: 8, mood: 6 },
  electronics: { battery: 28, mood: 4 },
  cloth: { mood: 14 },
  plastic: { belly: 6, mood: 2 },
  glass: { mood: 10 },
  other: { belly: 5, mood: 5 },
}

export function applyMeal(s: Stats, category: Category, verdict: 'yum' | 'yuck'): Stats {
  if (verdict === 'yuck') return { ...s, mood: clamp(s.mood - 8) }
  const e = MEAL_EFFECT[category]
  return {
    belly: clamp(s.belly + (e.belly ?? 0)),
    battery: clamp(s.battery + (e.battery ?? 0)),
    mood: clamp(s.mood + (e.mood ?? 0)),
  }
}

export const DEFAULT_COLOR: Record<Category, string> = {
  food: '#d9a25b',
  metal: '#b8bcc2',
  paper: '#efe6d2',
  electronics: '#3be2ff',
  cloth: '#c4513a',
  plastic: '#4aa3ff',
  glass: '#bfe9f2',
  other: '#ff7a1a',
}

export function normalizeMeal(args: Record<string, unknown>): { item: string; category: Category; color: string; verdict: 'yum' | 'yuck' } {
  const rawItem = typeof args.item === 'string' ? args.item : typeof args.name === 'string' ? args.name : ''
  const item = rawItem.replace(/\s+/g, ' ').trim().slice(0, 40) || 'mystery scrap'
  const rawCat = typeof args.category === 'string' ? args.category.toLowerCase().trim() : ''
  const category: Category = (CATEGORIES as readonly string[]).includes(rawCat) ? (rawCat as Category) : 'other'
  const rawColor = typeof args.color === 'string' ? args.color.trim() : ''
  const color = /^#[0-9a-f]{6}$/i.test(rawColor)
    ? rawColor.toLowerCase()
    : /^#[0-9a-f]{3}$/i.test(rawColor)
      ? ('#' + rawColor.slice(1).split('').map((c) => c + c).join('')).toLowerCase()
      : DEFAULT_COLOR[category]
  const verdict = args.verdict === 'yuck' ? 'yuck' : 'yum'
  return { item, category, color, verdict }
}

export function stageFor(hatched: boolean, yumMeals: number, careCount: number): Stage {
  if (!hatched) return 'egg'
  const xp = yumMeals * 2 + Math.min(careCount, 12)
  if (xp >= 20) return 'mech'
  if (xp >= 8) return 'bot'
  return 'bitling'
}

export function partsFrom(meals: Pick<Meal, 'category' | 'color' | 'verdict' | 'item' | 'at'>[]): Part[] {
  const bySlot = new Map<Category, Part>()
  // meals are expected oldest first so the latest color wins
  for (const m of meals) {
    if (m.verdict !== 'yum') continue
    const prev = bySlot.get(m.category)
    bySlot.set(m.category, {
      slot: SLOT_FOR[m.category],
      category: m.category,
      color: m.color,
      count: (prev?.count ?? 0) + 1,
      lastItem: m.item,
    })
  }
  return CATEGORIES.filter((c) => bySlot.has(c)).map((c) => bySlot.get(c)!)
}

const ARCHETYPE: Record<Category, { name: string; trait: string }> = {
  food: { name: 'Snack Furnace', trait: 'warm, greedy and always thinking about the next bite' },
  metal: { name: 'Iron Gut', trait: 'tough, clanky and proud of its scrap' },
  paper: { name: 'Paper Poet', trait: 'soft-spoken and a little dramatic' },
  electronics: { name: 'Live Wire', trait: 'hyper, buzzing and fast-talking' },
  cloth: { name: 'Cozy Rag', trait: 'cuddly, sleepy and gentle' },
  plastic: { name: 'Bouncy Polymer', trait: 'bubbly, silly and a bit fake-cheerful' },
  glass: { name: 'Glass Dreamer', trait: 'dreamy, poetic and easily wowed' },
  other: { name: 'Odd Collector', trait: 'curious and weird in a good way' },
}

export function personalityFor(parts: Part[], stats: Stats, recentCare: Record<CareAction, number>): Personality & { trait: string } {
  const total = parts.reduce((n, p) => n + p.count, 0)
  const neglected = stats.belly < 25 || stats.battery < 20 || stats.mood < 30
  const thriving = stats.mood >= 70 && !neglected
  const prefix = neglected ? 'Grumpy ' : thriving ? 'Sunny ' : ''
  if (total === 0) {
    return {
      archetype: `${prefix}Blank Slate`.trim(),
      trait: 'new, curious and a little unsure of itself',
      line: "It hasn't eaten anything real yet. It will become whatever you feed it.",
    }
  }
  const top = [...parts].sort((a, b) => b.count - a.count)[0]
  const a = ARCHETYPE[top.category]
  const careTop = (Object.entries(recentCare) as [CareAction, number][]).sort((x, y) => y[1] - x[1])[0]
  const careBit =
    careTop && careTop[1] > 0
      ? { snack: 'You snack it a lot', charge: 'You keep it charged', play: 'You play with it a lot' }[careTop[0]]
      : 'You barely look after it lately'
  const moodBit = neglected ? 'so it is sulking right now' : thriving ? 'so it is in a great mood' : 'and it is doing okay'
  return {
    archetype: `${prefix}${a.name}`,
    trait: `${a.trait}${neglected ? ', and grumpy because it feels neglected' : ''}`,
    line: `Mostly eats ${top.category} (${top.count} of ${total}), so it's ${a.trait.split(',')[0]}. ${careBit}, ${moodBit}.`,
  }
}
