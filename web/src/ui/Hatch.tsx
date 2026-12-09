import { useState, type FormEvent } from 'react'
import type { PetView } from '@shared/types'
import { api, ApiError } from '../api'

/**
 * Name-and-hatch form while the pet is still an egg. Over the world it is a panel;
 * `island` draws it straight onto the opening island scene, boxless like the sign-in.
 */
export default function HatchCard({ onHatched, island = false }: { onHatched: (pet: PetView) => void; island?: boolean }) {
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
    <section
      aria-labelledby="hatch-h"
      className={`pointer-events-auto relative isolate w-full max-w-[520px] text-center ${island ? 'island-auth' : 'hud-panel p-5 sm:p-6'}`}
    >
      {island && (
        <div
          aria-hidden="true"
          className="absolute -inset-x-16 -inset-y-10 -z-10"
          style={{ background: 'radial-gradient(closest-side, rgb(10 5 22 / 0.9), rgb(10 5 22 / 0))' }}
        />
      )}
      <p className="eyebrow">Bay 01 · Incubator</p>
      <h1 id="hatch-h" className="font-display mt-1 text-[40px] leading-none text-balance">
        Your scrap egg is warm
      </h1>
      <p className={`mt-2 text-[15px] ${island ? 'text-white/80' : 'text-muted'}`}>Something inside is tapping. Name it and crack it open.</p>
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
            {pending && <span className="spinner" aria-hidden="true" />}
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
