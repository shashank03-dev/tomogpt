import { useId, useState, type FormEvent } from 'react'
import { api, ApiError, passwordError, usernameError, type User } from '../api'

const STEPS = [
  { n: '01', title: 'Hatch', body: 'Crack open a scrap egg and name your bot.' },
  { n: '02', title: 'Feed it real junk on camera', body: 'Go live, hold up a biscuit or a spoon, ask if it wants to eat.' },
  { n: '03', title: 'It becomes what it eats', body: 'Every meal grows a part in that thing’s color and shapes its personality.' },
]

const ARROW = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 8h11M9 3.5L13.5 8 9 12.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

/** Overlay for the logged-out world: story card top-left, auth panel right, demo pill bottom-center. */
export default function Landing({ onAuthed }: { onAuthed: (u: User) => void }) {
  return (
    <div className="scroll-thin fixed inset-0 z-10 overflow-y-auto md:pointer-events-none md:overflow-visible">
      <div className="flex min-h-full flex-col gap-4 p-4 md:block md:p-0" style={{ paddingTop: 'max(16px, env(safe-area-inset-top))' }}>
        <section aria-labelledby="hero-h" className="panel pointer-events-auto p-5 md:absolute md:top-4 md:left-4 md:w-[440px] md:p-6">
          <p className="eyebrow">Kabaadi Bot · RoboFiesta</p>
          <h1 id="hero-h" className="font-display mt-2 text-[32px] leading-[1.08] font-bold md:text-[36px]">
            Feed it junk.
            <br />
            It becomes what it eats.
          </h1>
          <p className="mt-3 text-[16px] text-muted">
            A robot pet you feed with real junk you show it on camera, and what you feed it becomes who it is.
          </p>
          <ol className="mt-4 flex flex-col gap-2.5 border-t border-line pt-4">
            {STEPS.map((s) => (
              <Step key={s.n} {...s} />
            ))}
          </ol>
        </section>

        <a
          href="#/leaderboard"
          className="btn btn-ghost pointer-events-auto self-end !min-h-11 !px-4 text-[14px] md:absolute md:top-4 md:right-4"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 2h8v3a4 4 0 01-8 0zM6 12h4M8 9v3M4 3H2v1a2 2 0 002 2M12 3h2v1a2 2 0 01-2 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Leaderboard
        </a>

        <div className="pointer-events-auto md:absolute md:top-[76px] md:right-4 md:w-[380px]">
          <AuthCard onAuthed={onAuthed} />
        </div>

        <DemoCta onAuthed={onAuthed} />
      </div>
    </div>
  )
}

function DemoCta({ onAuthed }: { onAuthed: (u: User) => void }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function demo() {
    setError(null)
    setPending(true)
    try {
      const res = await api.login('demo', 'kabaadi123')
      onAuthed(res.user)
    } catch (err) {
      setError((err as ApiError).message)
      setPending(false)
    }
  }
  return (
    <div className="flex flex-col items-center gap-3 py-2 md:absolute md:inset-x-0 md:bottom-6 md:py-0">
      <button type="button" className="btn btn-primary pointer-events-auto !min-h-14 !px-8 text-[18px]" onClick={demo} disabled={pending} aria-busy={pending}>
        {pending && <span className="spinner spinner-on-dark" aria-hidden="true" />}
        Try the demo bot {ARROW}
      </button>
      {error ? (
        <p role="alert" className="hint-chip pointer-events-auto px-4 py-1.5 text-[14px] !text-danger">
          {error}
        </p>
      ) : (
        <div className="flex flex-wrap justify-center gap-2">
          <span className="hint-chip px-4 py-1.5 text-[14px]">No sign-up needed</span>
          <span className="hint-chip px-4 py-1.5 text-[14px]">Logs in as the shared demo account</span>
        </div>
      )}
    </div>
  )
}

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <li className="flex gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[13px] font-extrabold text-cream tnum">{Number(n)}</span>
      <div>
        <p className="leading-snug font-extrabold">{title}</p>
        <p className="text-[14px] leading-snug text-muted">{body}</p>
      </div>
    </li>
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
    <section aria-label="Sign in" className="panel p-5 sm:p-6">
      <p className="eyebrow mb-3">Get your egg</p>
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
              mode === m ? 'bg-white text-ink shadow-[0_1px_3px_rgb(80_50_20/0.18)]' : 'text-muted'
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
          <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-[14px] font-bold text-danger">
            {serverError}
          </p>
        )}

        <button type="submit" className="btn btn-primary w-full" disabled={pending !== null} aria-busy={pending === 'form'}>
          {pending === 'form' ? (
            <span className="spinner spinner-on-dark" aria-hidden="true" />
          ) : null}
          {mode === 'signup' ? 'Create account & get egg' : 'Log in'} {ARROW}
        </button>
      </form>

    </section>
  )
}
