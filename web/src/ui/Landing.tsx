import { useId, useState, type FormEvent } from 'react'
import { api, ApiError, passwordError, usernameError, type User } from '../api'
import { BRAND } from '../brand'

/** Logged-out overlay: the bot's island fills the screen; a small sign-in sits beside it, nothing else. */
export default function Landing({ onAuthed }: { onAuthed: (u: User) => void }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-10">
      <p className="font-display absolute top-5 left-6 text-[30px] leading-none text-ink">{BRAND}</p>
      <a href="#/leaderboard" className="font-display pointer-events-auto absolute top-5 right-6 text-[26px] leading-none text-white/75 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white hover:decoration-white">
        Leaderboard
      </a>
      <div className="pointer-events-auto absolute top-1/2 right-[clamp(16px,10vw,180px)] w-[min(280px,calc(100vw-32px))] -translate-y-1/2 isolate max-md:top-auto max-md:right-4 max-md:bottom-4 max-md:translate-y-0">
        <div aria-hidden="true" className="absolute -inset-16 -z-10" style={{ background: 'radial-gradient(closest-side, rgb(10 5 22 / 0.88), rgb(10 5 22 / 0))' }} />
        {/* hand-drawn arrow pointing back at the island, like the start label */}
        <svg width="92" height="56" viewBox="0 0 92 56" aria-hidden="true" className="absolute top-10 -left-24 max-md:hidden">
          <path d="M88 10C62 2 30 8 12 40" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M6 28l5 14 13-6" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <AuthCard onAuthed={onAuthed} />
        <DemoLink onAuthed={onAuthed} />
      </div>
    </div>
  )
}

function DemoLink({ onAuthed }: { onAuthed: (u: User) => void }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function demo() {
    setError(null)
    setPending(true)
    try {
      const res = await api.login('demo', 'tomopals123')
      onAuthed(res.user)
    } catch (err) {
      setError((err as ApiError).message)
      setPending(false)
    }
  }
  return (
    <div className="mt-3 text-center">
      <button type="button" className="font-display text-[24px] text-white/75 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white hover:decoration-white" onClick={demo} disabled={pending} aria-busy={pending}>
        {pending ? 'Opening the demo bot…' : 'or try the demo bot'}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-[13px] text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

type Mode = 'login' | 'signup'

function AuthCard({ onAuthed }: { onAuthed: (u: User) => void }) {
  const [mode, setMode] = useState<Mode>('signup')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [touched, setTouched] = useState({ u: false, p: false })
  const [pending, setPending] = useState<'form' | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const id = useId()

  const uErr = usernameError(username)
  const pErr = passwordError(password)
  // Login only needs non-empty fields; signup checks the full rules.
  const showU = touched.u && (mode === 'signup' ? uErr : username ? null : uErr)
  const showP = touched.p && (mode === 'signup' ? pErr : password ? null : pErr)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setTouched({ u: true, p: true })
    setServerError(null)
    if (mode === 'signup' ? uErr || pErr : !username || !password) return
    setPending('form')
    try {
      const res = mode === 'signup' ? await api.signup(username, password) : await api.login(username, password)
      onAuthed(res.user)
    } catch (err) {
      const e = err as ApiError
      if (mode === 'login' && e.status === 401) setServerError('Wrong username or password.')
      else if (mode === 'signup' && e.status === 409) setServerError('That username is taken. Try another.')
      else setServerError(e.message)
      setPending(null)
    }
  }

  function switchMode(m: Mode) {
    setMode(m)
    setServerError(null)
    setTouched({ u: false, p: false })
  }

  return (
    <section aria-label="Sign in" className="island-auth">
      <div role="tablist" aria-label="Account" className="grid grid-cols-2 gap-1 rounded-full bg-panel-3 p-1">
        {(['signup', 'login'] as const).map((m) => (
          <button
            key={m}
            role="tab"
            type="button"
            id={`${id}-tab-${m}`}
            aria-selected={mode === m}
            aria-controls={`${id}-panel`}
            tabIndex={mode === m ? 0 : -1}
            onClick={() => switchMode(m)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                const next = m === 'signup' ? 'login' : 'signup'
                switchMode(next)
                document.getElementById(`${id}-tab-${next}`)?.focus()
              }
            }}
            className={`min-h-10 rounded-full text-[14px] font-extrabold transition-colors duration-150 ${
              mode === m ? 'bg-orange text-on-accent' : 'text-muted'
            }`}
          >
            {m === 'signup' ? 'New bot' : 'Log in'}
          </button>
        ))}
      </div>

      <form
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${mode}`}
        onSubmit={submit}
        noValidate
        className="mt-5 flex flex-col gap-4"
      >
        <div>
          <label htmlFor={`${id}-u`} className="eyebrow mb-1.5 block">
            Username
          </label>
          <input
            id={`${id}-u`}
            className="field"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={20}
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))}
            onBlur={() => setTouched((t) => ({ ...t, u: true }))}
            aria-invalid={!!showU}
            aria-describedby={`${id}-u-msg`}
            placeholder="scrap_master"
          />
          <p id={`${id}-u-msg`} className={`mt-1.5 text-[13px] ${showU ? 'text-danger' : 'text-dim'}`}>
            {showU || (mode === 'signup' ? '3 to 20 characters: a-z, 0-9, _' : ' ')}
          </p>
        </div>
        <div>
          <label htmlFor={`${id}-p`} className="eyebrow mb-1.5 block">
            Password
          </label>
          <input
            id={`${id}-p`}
            type="password"
            className="field"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            maxLength={72}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, p: true }))}
            aria-invalid={!!showP}
            aria-describedby={`${id}-p-msg`}
          />
          <p id={`${id}-p-msg`} className={`mt-1.5 text-[13px] ${showP ? 'text-danger' : 'text-dim'}`}>
            {showP || (mode === 'signup' ? 'At least 6 characters' : ' ')}
          </p>
        </div>

        {serverError && (
          <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-[14px] font-bold text-danger ring-1 ring-danger/25 ring-inset">
            {serverError}
          </p>
        )}

        <button type="submit" className="btn btn-primary w-full" disabled={pending !== null} aria-busy={pending === 'form'}>
          {pending === 'form' ? (
            <span className="spinner" aria-hidden="true" />
          ) : null}
          {mode === 'signup' ? 'Create account' : 'Log in'}
        </button>
      </form>

    </section>
  )
}
