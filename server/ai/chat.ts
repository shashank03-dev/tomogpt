import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai'
import { CHAT_OPENER } from '../../shared/types.ts'
import { textPersona } from './persona.ts'
import { logChat, promptFacts, recentChat, rememberAbout, type PetRow } from '../pet/store.ts'

export const CHAT_MODEL = process.env.CHAT_MODEL || 'gemini-3.8-flash'

// Several keys spread the load: GEMINI_API_KEYS (comma separated) first, then GEMINI_API_KEY.
let clients: GoogleGenAI[] | null = null
let turn = 0
function allClients(): GoogleGenAI[] {
  if (!clients) {
    const keys = [...(process.env.GEMINI_API_KEYS ?? '').split(','), process.env.GEMINI_API_KEY ?? '']
      .map((k) => k.trim())
      .filter(Boolean)
    if (keys.length === 0) throw new Error('GEMINI_API_KEY is not set')
    clients = [...new Set(keys)].map((apiKey) => new GoogleGenAI({ apiKey, apiVersion: 'v1beta' }))
  }
  return clients
}

/** Every client, starting from the next one in turn, so callers can fail over across keys. */
export function genaiPool(): GoogleGenAI[] {
  const all = allClients()
  const start = turn++ % all.length
  return [...all.slice(start), ...all.slice(0, start)]
}

/** The next client in turn. */
export function genai(): GoogleGenAI {
  return genaiPool()[0]
}

/** Error text that is safe to log: never the raw object, which can carry the request URL with the key. */
export function safeErr(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/key=[^&\s'"]+/gi, 'key=REDACTED').slice(0, 300)
}

// Tried in order. A busy model (503) or a slow one moves on to the next instead of hanging the chat.
// The lite models stay responsive when the flash models are overloaded (seen: 3.8/3.5 flash hanging past 20 s).
const CHAT_MODELS = [...new Set([CHAT_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'])]
const CHAT_TIMEOUT_MS = 10_000
const downUntil = new Map<string, number>()

type Contents = { role: string; parts: { text: string }[] }[]

async function generateWithFallback(contents: Contents, systemInstruction: string) {
  let lastErr: unknown
  for (const model of CHAT_MODELS) {
    // Skip a model that just failed, so every message doesn't wait out its timeout again.
    if ((downUntil.get(model) ?? 0) > Date.now() && model !== CHAT_MODELS.at(-1)) continue
    try {
      return await genai().models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          maxOutputTokens: 2048,
          // The reply plus anything worth remembering about the owner, so the chat can learn like voice does.
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              remember: { type: Type.STRING, description: 'A short note about the owner to keep, or empty' },
            },
            required: ['reply', 'remember'],
            propertyOrdering: ['reply', 'remember'],
          },
          ...(model === CHAT_MODEL ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          httpOptions: { timeout: CHAT_TIMEOUT_MS, retryOptions: { attempts: 1 } },
        },
      })
    } catch (e) {
      lastErr = e
      downUntil.set(model, Date.now() + 2 * 60_000)
      console.warn(`[chat] ${model} failed, trying next:`, safeErr(e).slice(0, 120))
    }
  }
  throw lastErr
}

export async function chatWithPet(p: PetRow, message: string): Promise<string> {
  const { view, trait } = await promptFacts(p)
  const history = await recentChat(p.id, 10)
  // A fresh owner sees the bot's question first (the UI shows CHAT_OPENER), so the model sees it too.
  const opener = history.length === 0 && !view.about
  const contents = [
    ...(opener ? [{ role: 'model', parts: [{ text: CHAT_OPENER }] }] : []),
    ...history.map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] })),
    { role: 'user', parts: [{ text: message }] },
  ]
  const res = await generateWithFallback(contents, textPersona(view, trait))
  const { reply, remember } = parseReply(res.text ?? '')
  if (!reply) throw new Error('Empty reply from model')
  if (opener) await logChat(p.id, 'pet', CHAT_OPENER)
  await logChat(p.id, 'user', message)
  await logChat(p.id, 'pet', reply)
  if (remember) await rememberAbout(p.user_id, remember)
  return reply
}

/** Reads the JSON reply. Falls back to plain text if a model ignores the schema. */
export function parseReply(raw: string): { reply: string; remember: string } {
  try {
    const j = JSON.parse(raw) as { reply?: unknown; remember?: unknown }
    const reply = typeof j.reply === 'string' ? j.reply.trim() : ''
    const remember = typeof j.remember === 'string' ? j.remember.replace(/\s+/g, ' ').trim().slice(0, 160) : ''
    return { reply, remember }
  } catch {
    return { reply: raw.trim(), remember: '' }
  }
}
