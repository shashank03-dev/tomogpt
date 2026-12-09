import { describe, expect, it } from 'vitest'
import { parseReply } from './chat.ts'

describe('parseReply', () => {
  it('reads the reply and the note', () => {
    expect(parseReply('{"reply":" Hi Priya! ","remember":"Owner is  Priya."}')).toEqual({ reply: 'Hi Priya!', remember: 'Owner is Priya.' })
  })
  it('keeps an empty note empty', () => {
    expect(parseReply('{"reply":"Bzzt","remember":""}')).toEqual({ reply: 'Bzzt', remember: '' })
  })
  it('falls back to plain text when a model ignores the schema', () => {
    expect(parseReply('Whirr, hello!')).toEqual({ reply: 'Whirr, hello!', remember: '' })
  })
  it('ignores wrong types and caps long notes', () => {
    expect(parseReply('{"reply":5,"remember":null}')).toEqual({ reply: '', remember: '' })
    expect(parseReply(`{"reply":"ok","remember":"${'a'.repeat(400)}"}`).remember).toHaveLength(160)
  })
})
