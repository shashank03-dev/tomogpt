import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { getConnInfo } from '@hono/node-server/conninfo'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SPECIES, type CareAction, type PickupKind, type Species } from '../shared/types.ts'
import { checkCredentials, createUser, endSession, rateLimit, requireUser, startSession, verifyUser, type AuthEnv } from './auth.ts'
import { care, exert, hatch, leaderboard, setAbout, petForUser, PetError, scavenge, timeskip, viewOf } from './pet/store.ts'
import { chatWithPet, safeErr } from './ai/chat.ts'
import { issueTicket } from './ai/live.ts'

const CARE: CareAction[] = ['snack', 'charge', 'play']
const PICKUPS: PickupKind[] = ['bolt', 'cell', 'gear']

async function body(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
  try {
    const b = await c.req.json()
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function ip(c: Parameters<typeof getConnInfo>[0]): string {
  const fwd = c.req.header('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim()
  try {
    return getConnInfo(c).remote.address ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

export function buildApp() {
  const app = new Hono<AuthEnv>()

  app.onError((err, c) => {
    if (err instanceof PetError) return c.json({ error: err.message }, err.status)
    console.error('[api]', c.req.method, c.req.path, safeErr(err))
    return c.json({ error: 'Something went wrong on our side. Try again.' }, 500)
  })

  app.get('/api/health', (c) => c.json({ ok: true }))

  app.post('/api/auth/signup', async (c) => {
    if (!rateLimit('auth:' + ip(c), 20, 60_000)) return c.json({ error: 'Too many tries. Wait a minute.' }, 429)
    const creds = checkCredentials(await body(c))
    if (typeof creds === 'string') return c.json({ error: creds }, 400)
    const user = await createUser(creds.username, creds.password)
    if (!user) return c.json({ error: 'That username is taken.' }, 409)
    await startSession(c, user.id)
    return c.json({ user: { username: user.username } })
  })

  app.post('/api/auth/login', async (c) => {
    if (!rateLimit('auth:' + ip(c), 20, 60_000)) return c.json({ error: 'Too many tries. Wait a minute.' }, 429)
    const creds = checkCredentials(await body(c))
    if (typeof creds === 'string') return c.json({ error: 'Wrong username or password.' }, 401)
    const user = await verifyUser(creds.username, creds.password)
    if (!user) return c.json({ error: 'Wrong username or password.' }, 401)
    await startSession(c, user.id)
    return c.json({ user: { username: user.username } })
  })

  app.post('/api/auth/logout', async (c) => {
    await endSession(c)
    return c.json({ ok: true })
  })

  app.get('/api/leaderboard', async (c) => c.json({ rows: await leaderboard() }))

  app.use('/api/me', requireUser)
  app.use('/api/pet', requireUser)
  app.use('/api/pet/*', requireUser)
  app.use('/api/chat', requireUser)
  app.use('/api/live/ticket', requireUser)

  app.post('/api/live/ticket', (c) => c.json({ ticket: issueTicket(c.get('user')) }))

  app.get('/api/me', (c) => c.json({ user: { username: c.get('user').username } }))

  app.get('/api/pet', async (c) => {
    const p = await petForUser(c.get('user').id)
    if (!p) return c.json({ error: 'No pet found.' }, 404)
    return c.json({ pet: await viewOf(p) })
  })

  app.post('/api/pet/hatch', async (c) => {
    const b = await body(c)
    const name = typeof b?.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : ''
    if (name.length < 1 || name.length > 16) return c.json({ error: 'Give it a name of 1 to 16 characters.' }, 400)
    const species = (b?.species ?? 'sprocket') as Species
    if (!SPECIES.includes(species)) return c.json({ error: `Pick one of: ${SPECIES.join(', ')}.` }, 400)
    return c.json({ pet: await hatch(c.get('user').id, name, species), emote: 'hatch' })
  })

  app.post('/api/pet/about', async (c) => {
    const b = await body(c)
    if (typeof b?.about !== 'string') return c.json({ error: 'Send about as text.' }, 400)
    const about = b.about.replace(/\s+/g, ' ').trim()
    if (about.length > 500) return c.json({ error: 'Keep it under 500 characters.' }, 400)
    return c.json({ pet: await setAbout(c.get('user').id, about) })
  })

  app.post('/api/pet/care', async (c) => {
    const b = await body(c)
    const action = b?.action as CareAction
    if (!CARE.includes(action)) return c.json({ error: 'Action must be snack, charge or play.' }, 400)
    return c.json(await care(c.get('user').id, action))
  })

  app.post('/api/pet/scavenge', async (c) => {
    const user = c.get('user')
    const b = await body(c)
    const kind = b?.kind as PickupKind
    if (!PICKUPS.includes(kind)) return c.json({ error: 'Kind must be bolt, cell or gear.' }, 400)
    // One pickup every 1.5 s and 60 an hour, so scripted spam can't max the stats.
    if (!rateLimit('scav:' + user.id, 1, 1500) || !rateLimit('scavh:' + user.id, 60, 3_600_000)) {
      return c.json({ error: 'Slow down.' }, 429)
    }
    return c.json({ pet: await scavenge(user.id, kind) })
  })

  app.post('/api/pet/exert', async (c) => {
    const user = c.get('user')
    const b = await body(c)
    const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : NaN)
    // The client reports every few seconds; caps keep one report to what a few seconds of driving can cover.
    const distance = num(b?.distance, 60)
    const boost = Math.min(num(b?.boost, 60), distance)
    const jumps = Math.floor(num(b?.jumps, 10))
    if ([distance, boost, jumps].some(Number.isNaN)) return c.json({ error: 'distance, boost and jumps must be numbers of 0 or more.' }, 400)
    if (!rateLimit('exert:' + user.id, 1, 1500)) return c.json({ error: 'Slow down.' }, 429)
    return c.json({ pet: await exert(user.id, { distance, boost, jumps }) })
  })

  app.post('/api/pet/timeskip', async (c) => {
    const b = await body(c)
    const hours = Number(b?.hours)
    if (!Number.isFinite(hours) || hours < 1 || hours > 24) return c.json({ error: 'Hours must be 1 to 24.' }, 400)
    return c.json({ pet: await timeskip(c.get('user').id, hours) })
  })

  app.post('/api/chat', async (c) => {
    const user = c.get('user')
    if (!rateLimit('chat:' + user.id, 15, 60_000)) return c.json({ error: 'Slow down, it is still chewing. Wait a moment.' }, 429)
    const b = await body(c)
    const message = typeof b?.message === 'string' ? b.message.trim() : ''
    if (message.length < 1 || message.length > 500) return c.json({ error: 'Message must be 1 to 500 characters.' }, 400)
    const p = await petForUser(user.id)
    if (!p) return c.json({ error: 'No pet found.' }, 404)
    if (!p.hatched_at) return c.json({ error: 'Hatch your egg first.' }, 409)
    let reply: string
    try {
      reply = await chatWithPet(p, message)
    } catch (e) {
      console.error('[chat]', safeErr(e))
      return c.json({ error: "Its brain is offline for a second. Try again." }, 502)
    }
    const fresh = await petForUser(user.id)
    return c.json({ reply, pet: await viewOf(fresh!) })
  })

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))

  // Built front end (production). In dev, Vite serves the front end.
  const dist = fileURLToPath(new URL('../web/dist', import.meta.url))
  if (existsSync(dist)) {
    const index = readFileSync(`${dist}/index.html`, 'utf8')
    app.use('/assets/*', async (c, next) => {
      await next()
      c.header('Cache-Control', 'public, max-age=31536000, immutable')
    })
    app.use('/*', serveStatic({ root: dist }))
    app.get('*', (c) => c.html(index))
  }

  return app
}
