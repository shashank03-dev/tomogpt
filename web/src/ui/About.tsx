import { useId, useState, type FormEvent } from 'react'
import type { PetView } from '@shared/types'
import { api, ApiError } from '../api'

export const ABOUT_MAX = 500
const PLACEHOLDER = "I'm a student, I love cricket and lo-fi, I'm stressed about exams…"

/**
 * What the owner tells the bot about themselves. The bot reads it in chat and live voice.
 * `onboard`: the one-time card after hatch, with Save and Skip (Skip stores '').
 * `edit`: the same field inside Bot info; saving an empty box clears it.
 */
export default function AboutForm({
  pet,
  mode,
  onSaved,
}: {
  pet: PetView
  mode: 'onboard' | 'edit'
  onSaved: (pet: PetView) => void
}) {
  const id = useId()
  const saved = pet.about ?? ''
  const [text, setText] = useState(saved)
  const [pending, setPending] = useState<'save' | 'skip' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const clean = text.replace(/\s+/g, ' ').trim()
  const dirty = clean !== saved
  const canSave = mode === 'onboard' ? clean.length > 0 : dirty

  async function send(value: string, kind: 'save' | 'skip') {
    setPending(kind)
    setError(null)
    setDone(false)
    try {
      const res = await api.setAbout(value)
      setText(res.pet.about ?? '')
      setDone(mode === 'edit')
      onSaved(res.pet)
    } catch (err) {
      const e = err as ApiError
      if (e.status !== 401) setError(e.message)
    } finally {
      setPending(null)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSave || pending) return
    void send(clean, 'save')
  }

  const status = error ?? (done && !dirty ? 'Saved.' : `${text.length}/${ABOUT_MAX}`)
  const field = (
    <>
      <label htmlFor={`${id}-t`} className={mode === 'onboard' ? 'sr-only' : 'eyebrow block'}>
        About you
      </label>
      <textarea
        id={`${id}-t`}
        className={`field ${mode === 'onboard' ? 'h-[112px]' : 'mt-2 h-[120px]'}`}
        placeholder={PLACEHOLDER}
        maxLength={ABOUT_MAX}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          if (error) setError(null)
          if (done) setDone(false)
        }}
        disabled={!!pending}
        aria-invalid={!!error}
        aria-describedby={`${id}-m`}
      />
      <div className="mt-1.5 flex items-start justify-between gap-3 text-[13px]">
        {mode === 'edit' ? <p className="text-muted">{pet.name} uses this to get to know you when you chat or go live.</p> : <span />}
        <p id={`${id}-m`} role={error ? 'alert' : 'status'} className={`shrink-0 tnum ${error ? 'text-danger' : 'text-dim'}`}>
          {status}
        </p>
      </div>
    </>
  )

  if (mode === 'edit') {
    return (
      <form onSubmit={submit} noValidate>
        {field}
        <button type="submit" className="btn btn-ghost mt-3 !min-h-11 text-[14px]" disabled={!canSave || !!pending} aria-busy={pending === 'save'}>
          {pending === 'save' && <span className="spinner" aria-hidden="true" />}
          {pending === 'save' ? 'Saving' : clean || !saved ? 'Save' : 'Clear'}
        </button>
      </form>
    )
  }

  return (
    <section aria-labelledby={`${id}-h`} className="hud-panel pointer-events-auto w-full max-w-[520px] p-5 sm:p-6">
      <p className="eyebrow">Getting to know you</p>
      <h2 id={`${id}-h`} className="font-display mt-1 text-[40px] leading-none text-balance">
        Tell {pet.name} about you
      </h2>
      <p className="mt-2 text-[15px] text-muted">What you do, what you like, what's on your mind. {pet.name} will remember it when you chat or talk live.</p>
      <form onSubmit={submit} noValidate className="mt-4">
        {field}
        <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-quiet" onClick={() => void send('', 'skip')} disabled={!!pending} aria-busy={pending === 'skip'}>
            {pending === 'skip' && <span className="spinner" aria-hidden="true" />}
            Skip
          </button>
          <button type="submit" className="btn btn-primary sm:w-36" disabled={!canSave || !!pending} aria-busy={pending === 'save'}>
            {pending === 'save' && <span className="spinner spinner-on-dark" aria-hidden="true" />}
            {pending === 'save' ? 'Saving' : 'Save'}
          </button>
        </div>
      </form>
    </section>
  )
}
