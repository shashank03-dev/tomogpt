import type postgres from 'postgres'
import { sql } from '../db/client.ts'
import type { CareAction, Category, Emote, LeaderboardRow, Meal, PetView, PickupKind, Species, Stats } from '../../shared/types.ts'
import { applyCare, applyExert, applyMeal, applyPickup, decay, type Exertion, expressionFor, partsFrom, personalityFor, stageFor } from './logic.ts'

export interface PetRow {
  id: number
  user_id: number
  name: string | null
  species: Species
  about: string | null
  belly: number
  battery: number
  mood: number
  stats_at: Date
  hatched_at: Date | null
  created_at: Date
  owner: string
}

type Tx = typeof sql | postgres.TransactionSql

const PET_COLS = sql`p.id, p.user_id, p.name, p.species, p.about, p.belly, p.battery, p.mood, p.stats_at, p.hatched_at, p.created_at, u.username as owner`

export function currentStats(p: PetRow, now = Date.now()): Stats {
  const stored = { belly: p.belly, battery: p.battery, mood: p.mood }
  // An unhatched egg does not get hungry.
  if (!p.hatched_at) return stored
  return decay(stored, now - new Date(p.stats_at).getTime())
}

export async function createPet(userId: number) {
  await sql`insert into pets (user_id) values (${userId}) on conflict (user_id) do nothing`
}

export async function petForUser(userId: number, tx: Tx = sql, lock = false): Promise<PetRow | null> {
  const rows = lock
    ? await tx<PetRow[]>`select ${PET_COLS} from pets p join users u on u.id = p.user_id where p.user_id = ${userId} for update of p`
    : await tx<PetRow[]>`select ${PET_COLS} from pets p join users u on u.id = p.user_id where p.user_id = ${userId}`
  return rows[0] ?? null
}

interface MealRow {
  id: number
  item: string
  category: Category
  color: string
  verdict: 'yum' | 'yuck'
  created_at: Date
}
const toMeal = (m: MealRow): Meal => ({ id: m.id, item: m.item, category: m.category, color: m.color, verdict: m.verdict, at: m.created_at.toISOString() })

export async function viewOf(p: PetRow, tx: Tx = sql, now = Date.now()): Promise<PetView> {
  const [meals, care] = await Promise.all([
    tx<MealRow[]>`select id, item, category, color, verdict, created_at from meals where pet_id = ${p.id} order by created_at asc, id asc`,
    tx<{ action: CareAction; recent: number; total: number }[]>`
      select action,
        count(*) filter (where created_at > now() - interval '48 hours')::int as recent,
        count(*)::int as total
      from care_events where pet_id = ${p.id} group by action`,
  ])
  const stats = currentStats(p, now)
  const parts = partsFrom(meals.map(toMeal))
  const recentCare: Record<CareAction, number> = { snack: 0, charge: 0, play: 0 }
  let careTotal = 0
  for (const c of care) {
    if (c.action in recentCare) recentCare[c.action] = c.recent
    careTotal += c.total
  }
  const yum = meals.filter((m) => m.verdict === 'yum').length
  const { archetype, line } = personalityFor(parts, stats, recentCare)
  return {
    id: p.id,
    name: p.name ?? 'Unnamed egg',
    owner: p.owner,
    species: p.species,
    about: p.about,
    stage: stageFor(!!p.hatched_at, yum, careTotal),
    stats,
    expression: expressionFor(stats),
    parts,
    personality: { archetype, line },
    meals: { total: meals.length, recent: meals.slice(-8).reverse().map(toMeal) },
    hatchedAt: p.hatched_at ? p.hatched_at.toISOString() : null,
    ageHours: p.hatched_at ? Math.max(0, Math.round(((now - p.hatched_at.getTime()) / 3_600_000) * 10) / 10) : 0,
  }
}

/** Extra details used to build the AI's prompt. */
export async function promptFacts(p: PetRow) {
  const view = await viewOf(p)
  const { trait } = personalityFor(view.parts, view.stats, { snack: 0, charge: 0, play: 0 })
  return { view, trait }
}

async function saveStats(tx: Tx, petId: number, s: Stats) {
  await tx`update pets set belly = ${s.belly}, battery = ${s.battery}, mood = ${s.mood}, stats_at = now() where id = ${petId}`
}

/** Adds a note the bot learned in conversation, keeping the newest 500 characters. */
export async function rememberAbout(userId: number, note: string): Promise<PetView> {
  const [p] = await sql<PetRow[]>`
    update pets p set about = right(trim(both '; ' from coalesce(p.about, '') || '; ' || ${note}), 500) from users u
    where p.user_id = ${userId} and u.id = p.user_id returning ${PET_COLS}`
  if (!p) throw new PetError(404, 'No pet found')
  return viewOf(p)
}

/** Saves what the owner told the bot about themselves. '' means they skipped it. */
export async function setAbout(userId: number, about: string): Promise<PetView> {
  const [p] = await sql<PetRow[]>`
    update pets p set about = ${about} from users u
    where p.user_id = ${userId} and u.id = p.user_id returning ${PET_COLS}`
  if (!p) throw new PetError(404, 'No pet found')
  return viewOf(p)
}

export class PetError extends Error {
  constructor(public status: 400 | 404 | 409, message: string) {
    super(message)
  }
}

export async function hatch(userId: number, name: string, species: Species = 'sprocket'): Promise<PetView> {
  return sql.begin(async (tx) => {
    const p = await petForUser(userId, tx, true)
    if (!p) throw new PetError(404, 'No pet found')
    if (p.hatched_at) throw new PetError(409, 'Already hatched')
    await tx`update pets set name = ${name}, species = ${species}, hatched_at = now(), stats_at = now(), belly = 70, battery = 70, mood = 75 where id = ${p.id}`
    const fresh = (await petForUser(userId, tx))!
    return viewOf(fresh, tx)
  })
}

export async function care(userId: number, action: CareAction): Promise<{ pet: PetView; emote: Emote; note: string }> {
  return sql.begin(async (tx) => {
    const p = await petForUser(userId, tx, true)
    if (!p) throw new PetError(404, 'No pet found')
    if (!p.hatched_at) throw new PetError(409, 'Hatch your egg first')
    const res = applyCare(currentStats(p), action)
    await saveStats(tx, p.id, res.stats)
    await tx`insert into care_events (pet_id, action) values (${p.id}, ${action})`
    const fresh = (await petForUser(userId, tx))!
    return { pet: await viewOf(fresh, tx), emote: res.emote, note: res.note }
  })
}

export async function eat(
  userId: number,
  meal: { item: string; category: Category; color: string; verdict: 'yum' | 'yuck' },
): Promise<{ pet: PetView; meal: Meal }> {
  return sql.begin(async (tx) => {
    const p = await petForUser(userId, tx, true)
    if (!p) throw new PetError(404, 'No pet found')
    if (!p.hatched_at) throw new PetError(409, 'Hatch your egg first')
    const stats = applyMeal(currentStats(p), meal.category, meal.verdict)
    await saveStats(tx, p.id, stats)
    const [row] = await tx<MealRow[]>`
      insert into meals (pet_id, item, category, color, verdict)
      values (${p.id}, ${meal.item}, ${meal.category}, ${meal.color}, ${meal.verdict})
      returning id, item, category, color, verdict, created_at`
    const fresh = (await petForUser(userId, tx))!
    return { pet: await viewOf(fresh, tx), meal: toMeal(row) }
  })
}

export async function scavenge(userId: number, kind: PickupKind): Promise<PetView> {
  return sql.begin(async (tx) => {
    const p = await petForUser(userId, tx, true)
    if (!p) throw new PetError(404, 'No pet found')
    if (!p.hatched_at) throw new PetError(409, 'Hatch your egg first')
    await saveStats(tx, p.id, applyPickup(currentStats(p), kind))
    await tx`insert into care_events (pet_id, action) values (${p.id}, ${'scavenge'})`
    const fresh = (await petForUser(userId, tx))!
    return viewOf(fresh, tx)
  })
}

/** Drains belly and battery for how far the bot drove, boosted and jumped. */
export async function exert(userId: number, e: Exertion): Promise<PetView> {
  return sql.begin(async (tx) => {
    const p = await petForUser(userId, tx, true)
    if (!p) throw new PetError(404, 'No pet found')
    if (!p.hatched_at) throw new PetError(409, 'Hatch your egg first')
    await saveStats(tx, p.id, applyExert(currentStats(p), e))
    const fresh = (await petForUser(userId, tx))!
    return viewOf(fresh, tx)
  })
}

/** Demo tool: pretend `hours` passed by moving the stats clock back. */
export async function timeskip(userId: number, hours: number): Promise<PetView> {
  return sql.begin(async (tx) => {
    const p = await petForUser(userId, tx, true)
    if (!p) throw new PetError(404, 'No pet found')
    if (!p.hatched_at) throw new PetError(409, 'Hatch your egg first')
    const stats = currentStats(p, Date.now() + hours * 3_600_000)
    await saveStats(tx, p.id, stats)
    const fresh = (await petForUser(userId, tx))!
    return viewOf(fresh, tx)
  })
}

export async function leaderboard(): Promise<LeaderboardRow[]> {
  const pets = await sql<PetRow[]>`select ${PET_COLS} from pets p join users u on u.id = p.user_id where p.hatched_at is not null order by p.stats_at desc limit 300`
  if (pets.length === 0) return []
  const ids = pets.map((p) => p.id)
  const meals = await sql<(MealRow & { pet_id: number })[]>`
    select id, pet_id, item, category, color, verdict, created_at from meals
    where pet_id = any(${ids}::int[]) and verdict = 'yum' order by created_at asc, id asc`
  const care = await sql<{ pet_id: number; total: number }[]>`
    select pet_id, count(*)::int as total from care_events where pet_id = any(${ids}::int[]) group by pet_id`
  const careBy = new Map(care.map((c) => [c.pet_id, c.total]))
  const mealsBy = new Map<number, Meal[]>()
  for (const m of meals) {
    const list = mealsBy.get(m.pet_id) ?? []
    list.push(toMeal(m))
    mealsBy.set(m.pet_id, list)
  }
  const now = Date.now()
  return pets
    .map((p) => {
      const stats = currentStats(p, now)
      const parts = partsFrom(mealsBy.get(p.id) ?? [])
      const yum = parts.reduce((n, x) => n + x.count, 0)
      return {
        name: p.name ?? 'Unnamed',
        owner: p.owner,
        species: p.species,
        stage: stageFor(true, yum, careBy.get(p.id) ?? 0),
        mood: stats.mood,
        archetype: personalityFor(parts, stats, { snack: 0, charge: 0, play: 0 }).archetype,
        parts,
        happiness: stats.mood * 0.6 + stats.belly * 0.2 + stats.battery * 0.2,
      }
    })
    .sort((a, b) => b.mood - a.mood || b.happiness - a.happiness)
    .slice(0, 20)
    .map(({ happiness: _h, ...r }, i) => ({ rank: i + 1, ...r }))
}

export async function logChat(petId: number, role: 'user' | 'pet', text: string) {
  await sql`insert into chat_messages (pet_id, role, text) values (${petId}, ${role}, ${text.slice(0, 1000)})`
}

export async function recentChat(petId: number, limit = 10) {
  const rows = await sql<{ role: 'user' | 'pet'; text: string }[]>`
    select role, text from chat_messages where pet_id = ${petId} order by created_at desc, id desc limit ${limit}`
  return rows.reverse()
}
