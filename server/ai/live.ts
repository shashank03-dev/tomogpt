import type { IncomingMessage } from 'node:http'
import { randomBytes } from 'node:crypto'
import { FunctionResponseScheduling, Modality, Type, type LiveServerMessage, type Session, type Tool } from '@google/genai'
import { WebSocket, WebSocketServer } from 'ws'
import { ZONES, type ClientMsg, type ServerMsg } from '../../shared/types.ts'
import { tokenFromCookieHeader, userFromToken } from '../auth.ts'
import { normalizeMeal } from '../pet/logic.ts'
import { eat, petForUser, promptFacts, rememberAbout } from '../pet/store.ts'
import { livePersona } from './persona.ts'
import { genaiPool, safeErr } from './chat.ts'

export const LIVE_MODEL = process.env.LIVE_MODEL || 'gemini-3.8-live'
const LIVE_MODELS = [...new Set([LIVE_MODEL, 'gemini-4-live'])]
const MAX_SESSION_MS = 10 * 60_000
const MAX_FRAME_B64 = 400_000
const MAX_AUDIO_BYTES = 64_000
const TRICKS = ['dance', 'spin', 'jump'] as const

const tools: Tool[] = [
  {
    functionDeclarations: [
      {
        name: 'eat_object',
        description:
          'Eat the real object the owner is offering on camera. Call once per offered object, after deciding yum or yuck.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            item: { type: Type.STRING, description: 'Short name of the object, e.g. "steel spoon", "Parle-G biscuit"' },
            category: {
              type: Type.STRING,
              enum: ['food', 'metal', 'paper', 'electronics', 'cloth', 'plastic', 'glass', 'other'],
              description: 'What the object is mainly made of',
            },
            color: { type: Type.STRING, description: 'Main real color of the object as a hex code like #b8bcc2' },
            verdict: { type: Type.STRING, enum: ['yum', 'yuck'], description: 'Whether you like it and eat it' },
          },
          required: ['item', 'category', 'color', 'verdict'],
        },
      },
      {
        name: 'go_to',
        description:
          'Drive yourself to a place in the scrapyard. Use when the owner asks you to go somewhere, or when you want to eat, charge or play.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            place: {
              type: Type.STRING,
              enum: [...ZONES],
              description: 'snack = snack heap (eat scrap snacks), charge = charging dock, play = play pad, live = the big live screen, leaderboard = hall of bots',
            },
          },
          required: ['place'],
        },
      },
      {
        name: 'remember_owner',
        description: 'Save one short thing worth remembering about your owner (their name, what they do, what they like, how they feel today). It is kept for every future chat.',
        parameters: {
          type: Type.OBJECT,
          properties: { note: { type: Type.STRING, description: 'Under 15 words, e.g. "Called Asha, studies design, loves mango lassi".' } },
          required: ['note'],
        },
      },
      {
        name: 'do_trick',
        description: 'Do a happy physical trick on screen.',
        parameters: {
          type: Type.OBJECT,
          properties: { trick: { type: Type.STRING, enum: [...TRICKS] } },
          required: ['trick'],
        },
      },
    ],
  },
]

const active = new Map<number, WebSocket>()

// Front ends on another origin (e.g. Vercel) may open the socket. Comma-separated list of origins.
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
)

// One-time tickets for sockets opened from another origin, where our cookie isn't sent.
const TICKET_TTL_MS = 60_000
const tickets = new Map<string, { user: { id: number; username: string }; exp: number }>()

export function issueTicket(user: { id: number; username: string }): string {
  const now = Date.now()
  for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k)
  const ticket = randomBytes(24).toString('base64url')
  tickets.set(ticket, { user, exp: now + TICKET_TTL_MS })
  return ticket
}

function redeemTicket(ticket: string | null): { id: number; username: string } | null {
  if (!ticket) return null
  const t = tickets.get(ticket)
  tickets.delete(ticket)
  return t && t.exp > Date.now() ? t.user : null
}

function originAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true // non-browser clients
  try {
    const o = new URL(origin)
    return o.host === host || ALLOWED_ORIGINS.has(o.origin)
  } catch {
    return false
  }
}

export function attachLive(server: { on(event: 'upgrade', cb: (req: IncomingMessage, socket: any, head: Buffer) => void): unknown }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 })
  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://local')
    if (url.pathname !== '/api/live') return socket.destroy()
    if (!originAllowed(req.headers.origin, req.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      return socket.destroy()
    }
    const user =
      redeemTicket(url.searchParams.get('ticket')) ??
      (await userFromToken(tokenFromCookieHeader(req.headers.cookie)).catch(() => null))
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      return socket.destroy()
    }
    wss.handleUpgrade(req, socket, head, (ws) => void runSession(ws, user))
  })
}

async function runSession(ws: WebSocket, user: { id: number; username: string }) {
  const send = (m: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m))
  const fail = (message: string) => {
    send({ type: 'error', message })
    ws.close(1011, message.slice(0, 100))
  }

  // One live session per user: a new tab replaces the old one.
  active.get(user.id)?.close(4000, 'Opened in another tab')
  active.set(user.id, ws)

  let session: Session | null = null
  let closed = false
  const lastEaten = new Map<string, number>()

  const cleanup = () => {
    if (closed) return
    closed = true
    clearTimeout(timer)
    if (active.get(user.id) === ws) active.delete(user.id)
    try {
      session?.close()
    } catch {}
    if (ws.readyState === WebSocket.OPEN) ws.close(1000)
  }
  const timer = setTimeout(() => {
    send({ type: 'error', message: 'Live sessions last 10 minutes. Tap Go live to start again.' })
    cleanup()
  }, MAX_SESSION_MS)
  ws.on('close', cleanup)
  ws.on('error', cleanup)

  // Buffer anything the browser sends before Gemini is ready.
  const pending: (Buffer | ClientMsg)[] = []
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
      if (buf.length === 0 || buf.length > MAX_AUDIO_BYTES) return
      return session ? forwardAudio(session, buf) : pending.length < 50 && pending.push(buf)
    }
    let msg: ClientMsg
    try {
      msg = JSON.parse(data.toString())
    } catch {
      return
    }
    if (msg?.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
      send({ type: 'transcript', who: 'user', text: msg.text.trim().slice(0, 500) })
    }
    if (session) forward(session, msg)
    else if (pending.length < 50) pending.push(msg)
  })

  const pet = await petForUser(user.id).catch(() => null)
  if (!pet) return fail('No pet found.')
  if (!pet.hatched_at) return fail('Hatch your egg first.')

  const { view, trait } = await promptFacts(pet).catch(() => ({ view: null, trait: '' }))
  if (!view) return fail('Could not load your pet. Try again.')
  let model = ''
  let connected = false
  let attempt = -1
  // Try each model on each key (keys rotate per session to spread load); a busy model or key falls through.
  const pool = genaiPool()
  const attempts = LIVE_MODELS.flatMap((m) => pool.map((ai, k) => ({ m, ai, k })))
  for (const [i, { m: candidate, ai, k }] of attempts.entries()) {
    try {
      session = await ai.live.connect({
        model: candidate,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: livePersona(view, trait),
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env.LIVE_VOICE || 'Puck' } } },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: { slidingWindow: {} },
          tools,
        },
        callbacks: {
          onmessage: (m: LiveServerMessage) => void onGemini(m),
          // Errors and closes while a connect attempt fails are handled by the loop, not here.
          onerror: (e: unknown) => {
            if (!connected || attempt !== i) return
            console.error('[live] gemini error', safeErr((e as { error?: unknown })?.error ?? e))
            fail('The pet lost its connection. Tap Go live to try again.')
          },
          onclose: (e: { code?: number; reason?: string }) => {
            if (!connected || attempt !== i || closed) return
            console.warn('[live] gemini closed', e?.code, e?.reason)
            send({ type: 'error', message: 'Live session ended. Tap Go live to start again.' })
            cleanup()
          },
        },
      })
      model = `${candidate} key#${k}`
      attempt = i
      connected = true
      break
    } catch (e) {
      console.warn(`[live] ${candidate} key#${k} connect failed:`, safeErr(e).slice(0, 160))
      if (closed) return
    }
  }
  if (!session || !connected) return fail('Could not reach the pet brain. Try again in a moment.')
  if (closed) {
    session.close() // the browser left while we were connecting
    return
  }
  console.log(`[live] session open user=${user.username} model=${model}`)
  send({ type: 'ready' })
  // Ask it to greet first so the judge hears the pet straight away.
  session.sendRealtimeInput({
    text: view.about
      ? '(Your owner just opened the live view. Greet them by what you know about them.)'
      : '(Your owner just opened the live view and you know nothing about them yet. Greet them and ask your first getting-to-know-you question.)',
  })
  for (const p of pending.splice(0)) Buffer.isBuffer(p) ? forwardAudio(session, p) : forward(session, p)

  async function onGemini(m: LiveServerMessage) {
    const sc = m.serverContent
    if (sc) {
      if (sc.interrupted) send({ type: 'interrupted' })
      for (const part of sc.modelTurn?.parts ?? []) {
        const b64 = part.inlineData?.data
        if (b64 && ws.readyState === WebSocket.OPEN) ws.send(Buffer.from(b64, 'base64'), { binary: true })
      }
      // Drop recognizer markers like <noise>, <no speech> and {pause}; they aren't words the owner said.
      const heard = sc.inputTranscription?.text?.replace(/<[^>]*>|\{[^}]*\}/g, '')
      if (heard?.trim()) send({ type: 'transcript', who: 'user', text: heard })
      if (sc.outputTranscription?.text) send({ type: 'transcript', who: 'pet', text: sc.outputTranscription.text })
      if (sc.turnComplete) send({ type: 'turn_complete' })
    }
    if (m.goAway) send({ type: 'error', message: 'Live session is ending soon. Tap Go live again to keep talking.' })
    if (m.toolCall?.functionCalls?.length && session) {
      const functionResponses = []
      for (const fc of m.toolCall.functionCalls) {
        functionResponses.push({ id: fc.id, name: fc.name, response: await runTool(fc.name ?? '', fc.args ?? {}) })
      }
      if (!closed) session.sendToolResponse({ functionResponses: functionResponses.map((r) => ({ ...r, scheduling: FunctionResponseScheduling.WHEN_IDLE })) })
    }
  }

  async function runTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    try {
      if (name === 'eat_object') {
        const meal = normalizeMeal(args)
        const key = meal.item.toLowerCase()
        const now = Date.now()
        if ((lastEaten.get(key) ?? 0) > now - 8000) return { result: 'You just ate that. Wait for the owner to offer something new.' }
        lastEaten.set(key, now)
        const res = await eat(user.id, meal)
        send({ type: 'pet', pet: res.pet, emote: meal.verdict === 'yum' ? 'eat' : 'yuck', meal: res.meal })
        const part = res.pet.parts.find((p) => p.category === meal.category)
        return {
          result: meal.verdict === 'yum' ? `Ate the ${meal.item}.` : `Spat out the ${meal.item}.`,
          grewPart: meal.verdict === 'yum' && part ? `${part.slot} (now size ${part.count})` : null,
          stats: res.pet.stats,
          stage: res.pet.stage,
        }
      }
      if (name === 'go_to') {
        const zone = ZONES.find((z) => z === args.place)
        if (!zone) return { error: 'Unknown place.' }
        send({ type: 'go', zone })
        return { result: `Driving to the ${zone} now. The owner sees you go there.` }
      }
      if (name === 'remember_owner') {
        const note = String(args.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
        if (!note) return { error: 'Empty note.' }
        const pet = await rememberAbout(user.id, note)
        send({ type: 'pet', pet })
        return { result: 'Remembered.', everythingYouKnow: pet.about }
      }
      if (name === 'do_trick') {
        const trick = TRICKS.find((t) => t === args.trick) ?? 'dance'
        const p = await petForUser(user.id)
        if (p) send({ type: 'pet', pet: (await promptFacts(p)).view, emote: trick })
        return { result: `Did a ${trick}.` }
      }
      return { error: `Unknown tool ${name}` }
    } catch (e) {
      console.error('[live] tool failed', name, safeErr(e))
      return { error: 'That did not work. Tell the owner something went wrong.' }
    }
  }
}

function forwardAudio(session: Session, buf: Buffer) {
  session.sendRealtimeInput({ audio: { data: buf.toString('base64'), mimeType: 'audio/pcm;rate=16000' } })
}

function forward(session: Session, msg: ClientMsg) {
  if (msg.type === 'frame' && typeof msg.data === 'string' && msg.data.length < MAX_FRAME_B64) {
    session.sendRealtimeInput({ video: { data: msg.data, mimeType: 'image/jpeg' } })
  } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
    session.sendRealtimeInput({ text: msg.text.trim().slice(0, 500) })
  } else if (msg.type === 'event' && typeof msg.text === 'string' && msg.text.trim()) {
    session.sendRealtimeInput({ text: `(World event, react in a few words only if it is interesting: ${msg.text.trim().slice(0, 200)})` })
  } else if (msg.type === 'mic_end') {
    session.sendRealtimeInput({ audioStreamEnd: true })
  }
}
