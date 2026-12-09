import { describe, expect, it } from 'vitest'
import { applyCare, applyExert, applyMeal, decay, expressionFor, normalizeMeal, partsFrom, personalityFor, stageFor } from './logic.ts'

const H = 3_600_000
const full = { belly: 100, battery: 100, mood: 100 }

describe('decay', () => {
  it('does nothing for zero, negative or NaN time', () => {
    expect(decay(full, 0)).toEqual(full)
    expect(decay(full, -5 * H)).toEqual(full)
    expect(decay(full, NaN)).toEqual(full)
  })

  it('drops each stat at its hourly rate while cared for', () => {
    expect(decay(full, 1 * H)).toEqual({ belly: 70, battery: 76, mood: 88 })
  })

  it('handles time that is not a whole number of steps', () => {
    const d = decay(full, 1.1 * H)
    expect(d.belly).toBeCloseTo(67, 1)
  })

  it('drops mood faster once the bot is hungry', () => {
    const fed = decay({ belly: 100, battery: 100, mood: 80 }, 1 * H)
    const hungry = decay({ belly: 10, battery: 100, mood: 80 }, 1 * H)
    expect(fed.mood).toBeCloseTo(80 - 12, 0)
    expect(hungry.mood).toBeCloseTo(80 - 30, 0)
  })

  it('never goes below 0, even after a very long time away', () => {
    expect(decay(full, 365 * 24 * H)).toEqual({ belly: 0, battery: 0, mood: 0 })
  })
})

describe('applyExert', () => {
  it('burns belly and battery for distance, boost and jumps, not mood', () => {
    expect(applyExert(full, { distance: 100, boost: 0, jumps: 0 })).toEqual({ belly: 96, battery: 95, mood: 100 })
    expect(applyExert(full, { distance: 100, boost: 100, jumps: 2 })).toEqual({ belly: 92.4, battery: 88, mood: 100 })
  })
  it('does nothing when the bot did not move', () => {
    expect(applyExert(full, { distance: 0, boost: 0, jumps: 0 })).toEqual(full)
  })
  it('never goes below 0', () => {
    expect(applyExert({ belly: 1, battery: 1, mood: 50 }, { distance: 60, boost: 60, jumps: 10 })).toEqual({ belly: 0, battery: 0, mood: 50 })
  })
})

describe('expression', () => {
  it('shows tired before hungry before sad', () => {
    expect(expressionFor({ belly: 5, battery: 5, mood: 5 })).toBe('tired')
    expect(expressionFor({ belly: 5, battery: 50, mood: 5 })).toBe('hungry')
    expect(expressionFor({ belly: 50, battery: 50, mood: 5 })).toBe('sad')
    expect(expressionFor({ belly: 50, battery: 50, mood: 80 })).toBe('happy')
    expect(expressionFor({ belly: 50, battery: 50, mood: 50 })).toBe('neutral')
  })
})

describe('care actions', () => {
  it('snack fills the belly, and refuses when full', () => {
    expect(applyCare({ belly: 50, battery: 50, mood: 50 }, 'snack')).toMatchObject({ stats: { belly: 70, mood: 53 }, emote: 'eat' })
    expect(applyCare({ belly: 96, battery: 50, mood: 50 }, 'snack').emote).toBe('yuck')
  })

  it('charge fills battery and caps at 100', () => {
    expect(applyCare({ belly: 50, battery: 80, mood: 50 }, 'charge').stats.battery).toBe(100)
    expect(applyCare({ belly: 50, battery: 99, mood: 50 }, 'charge').emote).toBe('spin')
  })

  it('play lifts mood but costs energy, and is refused on an empty battery', () => {
    expect(applyCare({ belly: 50, battery: 50, mood: 50 }, 'play').stats).toEqual({ belly: 46, battery: 44, mood: 68 })
    expect(applyCare({ belly: 50, battery: 5, mood: 50 }, 'play')).toMatchObject({ emote: 'yuck', stats: { mood: 48 } })
  })
})

describe('meals', () => {
  it('yum food fills the belly, yuck only costs mood', () => {
    expect(applyMeal({ belly: 10, battery: 10, mood: 50 }, 'food', 'yum')).toEqual({ belly: 32, battery: 10, mood: 54 })
    expect(applyMeal({ belly: 10, battery: 10, mood: 50 }, 'food', 'yuck')).toEqual({ belly: 10, battery: 10, mood: 42 })
    expect(applyMeal({ belly: 10, battery: 90, mood: 50 }, 'electronics', 'yum').battery).toBe(100)
  })

  it('normalizes whatever the model sends', () => {
    expect(normalizeMeal({ item: '  Steel   Spoon ', category: 'METAL', color: '#B8BCC2', verdict: 'yum' })).toEqual({
      item: 'Steel Spoon',
      category: 'metal',
      color: '#b8bcc2',
      verdict: 'yum',
    })
    expect(normalizeMeal({ item: 'x', category: 'wood', color: 'red', verdict: 'maybe' })).toEqual({
      item: 'x',
      category: 'other',
      color: '#ff7a1a',
      verdict: 'yum',
    })
    expect(normalizeMeal({ category: 'paper', color: '#abc' })).toMatchObject({ item: 'mystery scrap', color: '#aabbcc' })
    expect(normalizeMeal({ item: 'a'.repeat(100) }).item).toHaveLength(40)
    expect(normalizeMeal({ name: 'pen', verdict: 'yuck' })).toMatchObject({ item: 'pen', verdict: 'yuck' })
  })
})

describe('parts and growth', () => {
  const at = '2026-12-09T00:00:00.000Z'
  it('groups yum meals by category, latest color wins, yuck adds nothing', () => {
    const parts = partsFrom([
      { item: 'spoon', category: 'metal', color: '#aaaaaa', verdict: 'yum', at },
      { item: 'lemon', category: 'food', color: '#ffff00', verdict: 'yuck', at },
      { item: 'key', category: 'metal', color: '#c9a94a', verdict: 'yum', at },
      { item: 'biscuit', category: 'food', color: '#e3b25a', verdict: 'yum', at },
    ])
    expect(parts).toEqual([
      { slot: 'belly', category: 'food', color: '#e3b25a', count: 1, lastItem: 'biscuit' },
      { slot: 'antenna', category: 'metal', color: '#c9a94a', count: 2, lastItem: 'key' },
    ])
    expect(partsFrom([])).toEqual([])
  })

  it('stages: egg until hatched, then grows with meals and care', () => {
    expect(stageFor(false, 50, 50)).toBe('egg')
    expect(stageFor(true, 0, 0)).toBe('bitling')
    expect(stageFor(true, 3, 2)).toBe('bot')
    expect(stageFor(true, 10, 0)).toBe('mech')
    expect(stageFor(true, 0, 1000)).toBe('bot') // care alone can't make a mech
  })

  it('personality comes from the main diet and the care state', () => {
    const none = { snack: 0, charge: 0, play: 0 }
    expect(personalityFor([], { belly: 50, battery: 50, mood: 50 }, none).archetype).toBe('Blank Slate')
    const metal = [{ slot: 'antenna' as const, category: 'metal' as const, color: '#aaa', count: 3, lastItem: 'key' }]
    const happy = personalityFor(metal, { belly: 80, battery: 80, mood: 90 }, { snack: 0, charge: 4, play: 1 })
    expect(happy.archetype).toBe('Sunny Iron Gut')
    expect(happy.line).toContain('You keep it charged')
    const sulky = personalityFor(metal, { belly: 5, battery: 80, mood: 90 }, none)
    expect(sulky.archetype).toBe('Grumpy Iron Gut')
    expect(sulky.line).toContain('barely look after it')
  })
})

describe('pickups', async () => {
  const { applyPickup } = await import('./logic.ts')
  it('each scrap kind boosts its own stat and caps at 100', () => {
    expect(applyPickup({ belly: 50, battery: 50, mood: 50 }, 'bolt')).toEqual({ belly: 56, battery: 50, mood: 50 })
    expect(applyPickup({ belly: 50, battery: 95, mood: 50 }, 'cell')).toEqual({ belly: 50, battery: 100, mood: 50 })
    expect(applyPickup({ belly: 50, battery: 50, mood: 50 }, 'gear')).toEqual({ belly: 50, battery: 50, mood: 56 })
  })
})
