import { useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import type { PetView } from '@shared/types'
import { api, ApiError } from '../api'

export interface Msg {
  id: number
  who: 'you' | 'pet'
  text: string
}

let nextId = 0

/** Messages live in the parent so they survive the sheet closing. */
export default function ChatPanel({
  petName,
  onPet,
  msgs,
  setMsgs,
}: {
  petName: string
  onPet: (p: PetView) => void
  msgs: Msg[]
  setMsgs: Dispatch<SetStateAction<Msg[]>>
}) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgs, pending])

  async function send(e: FormEvent) {
    e.preventDefault()
    const message = text.trim()
    if (!message || pending) return
    const mine: Msg = { id: ++nextId, who: 'you', text: message }
    setMsgs((m) => [...m, mine])
    setText('')
    setError(null)
    setPending(true)
    try {
      const res = await api.chat(message)
      setMsgs((m) => [...m, { id: ++nextId, who: 'pet', text: res.reply }])
      onPet(res.pet)
    } catch (err) {
      // Put the message back so nothing typed is lost.
      setMsgs((m) => m.filter((x) => x.id !== mine.id))
      setText(message)
      setError((err as ApiError).message)
    } finally {
      setPending(false)
      inputRef.current?.focus()
    }
  }

  return (
    <section aria-label={`Chat with ${petName}`} className="flex h-full flex-col">
      <p className="mb-3 text-[13px] text-dim">No mic? Type to it here. It answers in text.</p>
      <ol
        ref={listRef}
        aria-live="polite"
        className="scroll-thin flex min-h-[160px] flex-1 flex-col gap-2 overflow-y-auto pr-1"
      >
        {msgs.length === 0 && !pending && (
          <li className="py-2 text-[14px] text-dim">Say hi, ask what it ate today, or how it feels.</li>
        )}
        {msgs.map((m) => (
          <li
            key={m.id}
            className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[14px] leading-snug ${
              m.who === 'you' ? 'self-end rounded-br-md bg-panel-3 ring-1 ring-line-strong ring-inset' : 'self-start rounded-bl-md bg-[#fff8f0] font-semibold text-[#2a1a33]'
            }`}
          >
            {m.who === 'pet' && <span className="sr-only">{petName}: </span>}
            {m.text}
          </li>
        ))}
        {pending && (
          <li className="typing self-start rounded-2xl rounded-bl-md bg-[#fff8f0] px-3.5 py-2.5 text-[14px] text-[#2a1a33]" aria-label={`${petName} is typing`}>
            <span>●</span> <span>●</span> <span>●</span>
          </li>
        )}
      </ol>
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-danger">
          {error}
        </p>
      )}
      <form onSubmit={send} className="mt-3 flex gap-2">
        <label htmlFor="chat-in" className="sr-only">
          Message
        </label>
        <input
          ref={inputRef}
          id="chat-in"
          autoFocus
          className="field flex-1"
          placeholder={`Message ${petName}`}
          maxLength={500}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          readOnly={pending}
          aria-disabled={pending}
        />
        <button type="submit" className="btn btn-primary !min-h-[46px] !w-[46px] !px-0" disabled={pending || !text.trim()} aria-label="Send">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 8h11M9 3.5L13.5 8 9 12.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>
    </section>
  )
}
