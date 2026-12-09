// Runs the real app in-process against the real database in DATABASE_URL. Skipped when it isn't set.
import { afterAll, describe, expect, it } from 'vitest'

const hasDb = !!process.env.DATABASE_URL

describe.skipIf(!hasDb)('API against the real database', async () => {
  const { buildApp } = await import('./app.ts')
  const { migrate } = await import('./db/schema.ts')
  const { sql } = await import('./db/client.ts')
  await migrate()
  const app = buildApp()
  const username = `t_${Date.now().toString(36)}`
  let cookie = ''

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json', cookie, 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 250)}` },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    return { status: res.status, json: (await res.json()) as any }
  }

  afterAll(async () => {
    await sql`delete from users where username = ${username}`
    await sql.end()
  })

  it('rejects bad sign-ups and protected calls without a session', async () => {
    expect((await call('GET', '/api/pet')).status).toBe(401)
    expect((await call('POST', '/api/auth/signup', { username: 'A', password: 'x' })).status).toBe(400)
    expect((await call('POST', '/api/auth/signup', 'not json')).status).toBe(400)
  })

  it('signs up, hatches, cares, fast-forwards and logs out', async () => {
    const signup = await call('POST', '/api/auth/signup', { username: username.toUpperCase(), password: 'secret12' })
    expect(signup).toMatchObject({ status: 200, json: { user: { username } } })
    expect((await call('POST', '/api/auth/signup', { username, password: 'secret12' })).status).toBe(409)

    const egg = await call('GET', '/api/pet')
    expect(egg.json.pet.stage).toBe('egg')
    expect((await call('POST', '/api/pet/care', { action: 'snack' })).status).toBe(409)
    expect((await call('POST', '/api/pet/hatch', { name: '   ' })).status).toBe(400)

    expect((await call('POST', '/api/pet/hatch', { name: 'Bolt', species: 'dragon' })).status).toBe(400)
    expect((await call('POST', '/api/pet/hatch', { name: 'Bolt', species: 5 })).status).toBe(400)
    const hatched = await call('POST', '/api/pet/hatch', { name: 'Bolt', species: 'puff' })
    expect(hatched.json).toMatchObject({ emote: 'hatch', pet: { name: 'Bolt', species: 'puff', stage: 'bitling' } })
    expect((await call('GET', '/api/pet')).json).toMatchObject({ pet: { species: 'puff' } })

    // Owner context: starts unasked, can be skipped (''), saved, and is size-limited.
    expect(hatched.json.pet.about).toBeNull()
    expect((await call('POST', '/api/pet/about', { about: 5 })).status).toBe(400)
    expect((await call('POST', '/api/pet/about', { about: 'x'.repeat(501) })).status).toBe(400)
    expect((await call('POST', '/api/pet/about', { about: '' })).json.pet.about).toBe('')
    const about = await call('POST', '/api/pet/about', { about: '  I love   cricket and lo-fi  ' })
    expect(about.json.pet.about).toBe('I love cricket and lo-fi')
    expect((await call('GET', '/api/pet')).json.pet.about).toBe('I love cricket and lo-fi')
    expect((await call('POST', '/api/pet/hatch', { name: 'Again' })).status).toBe(409)

    const charged = await call('POST', '/api/pet/care', { action: 'charge' })
    expect(charged.json.emote).toBe('charge')
    expect(charged.json.pet.stats.battery).toBe(100)
    expect((await call('POST', '/api/pet/care', { action: 'dance' })).status).toBe(400)

    expect((await call('POST', '/api/pet/timeskip', { hours: 0 })).status).toBe(400)
    const later = await call('POST', '/api/pet/timeskip', { hours: 10 })
    expect(later.json.pet.stats.belly).toBe(0)
    expect(later.json.pet.expression).toBe('hungry')

    // State is restored from the database on the next read.
    const again = await call('GET', '/api/pet')
    expect(again.json.pet.stats.belly).toBeLessThan(1)

    // Scrap pickups: bad kinds are refused, a second pickup straight away is rate limited.
    expect((await call('POST', '/api/pet/scavenge', { kind: 'diamond' })).status).toBe(400)
    // Both race; whichever lands first wins and the other is refused.
    const results = await Promise.all([
      call('POST', '/api/pet/scavenge', { kind: 'bolt' }),
      call('POST', '/api/pet/scavenge', { kind: 'bolt' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 429])
    const picked = results.find((r) => r.status === 200)!
    expect(picked.json.pet.stats.belly).toBeGreaterThan(5)

    // Live tickets are only handed out to a logged-in user.
    const ticket = await call('POST', '/api/live/ticket')
    expect(ticket.status).toBe(200)
    expect(ticket.json.ticket).toMatch(/^[A-Za-z0-9_-]{20,}$/)

    const board = await call('GET', '/api/leaderboard')
    expect(Array.isArray(board.json.rows)).toBe(true)
    for (const r of board.json.rows) expect(['sprocket', 'puff', 'pip']).toContain(r.species)

    await call('POST', '/api/auth/logout')
    expect((await call('GET', '/api/me')).status).toBe(401)
    expect((await call('POST', '/api/live/ticket')).status).toBe(401)
    expect((await call('POST', '/api/auth/login', { username, password: 'wrongpass' })).status).toBe(401)
    expect((await call('POST', '/api/auth/login', { username, password: 'secret12' })).status).toBe(200)
  }, 150_000)
})
