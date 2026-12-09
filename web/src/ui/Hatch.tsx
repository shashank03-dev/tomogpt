import { useState, type FormEvent } from 'react'
import type { PetView } from '@shared/types'
import { api, ApiError } from '../api'

/** Bottom card over the world while the pet is still an egg. */
export default function HatchCard({ onHatched }: { onHatched: (pet: PetView) => void }) {
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!trimmed) {
      setError('Give it a name first.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const res = await api.hatch(trimmed)
      onHatched(res.pet)
    } catch (err) {
      setError((err as ApiError).message)
      setPending(false)
    }
  }

  return (
    <section aria-labelledby="hatch-h" className="hud-panel pointer-events-auto w-full max-w-[520px] p-5 text-center sm:p-6">
      <p className="eyebrow">Bay 01 · Incubator</p>
      <h1 id="hatch-h" className="font-display mt-1 text-[40px] leading-none text-balance">
        Your scrap egg is warm
      </h1>
      <p className="mt-2 text-[15px] text-muted">Something inside is tapping. Name it and crack it open.</p>
      <form onSubmit={submit} noValidate className="mt-5 text-left">
        <div className="flex flex-col gap-3 sm:flex-row">
          <label htmlFor="hatch-name" className="sr-only">
            Bot name
          </label>
          <input
            id="hatch-name"
            className="field flex-1"
            placeholder="Name your bot, e.g. Tinku"
            maxLength={16}
            autoComplete="off"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              if (error) setError(null)
            }}
            aria-invalid={!!error}
            aria-describedby="hatch-msg"
          />
          <button type="submit" className="btn btn-primary sm:w-36" disabled={pending} aria-busy={pending}>
            {pending && <span className="spinner spinner-on-dark" aria-hidden="true" />}
            {pending ? 'Hatching' : 'Hatch'}
          </button>
        </div>
      </form>
      <p id="hatch-msg" role={error ? 'alert' : undefined} className={`mt-2 text-left text-[13px] ${error ? 'text-danger' : 'text-dim'}`}>
        {error ?? `${trimmed.length}/16 characters`}
      </p>
    </section>
  )
}
