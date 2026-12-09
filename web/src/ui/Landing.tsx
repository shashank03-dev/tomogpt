import { useId, useState, type FormEvent } from 'react'
import { api, ApiError, passwordError, usernameError, type User } from '../api'
import { Logo } from './common'

const STEPS = [
  { n: '01', title: 'Hatch', body: 'Crack open a scrap egg and name your bot.' },
  { n: '02', title: 'Feed it real junk on camera', body: 'Go live, hold up a biscuit or a spoon, ask if it wants to eat.' },
  { n: '03', title: 'It becomes what it eats', body: 'Every meal grows a part in that thing’s color and shapes its personality.' },
]

/** Overlay for the logged-out world: pitch, auth and steps on the left over a scrim. */
export default function Landing({ onAuthed }: { onAuthed: (u: User) => void }) {
  return (
    <div className="scroll-thin pointer-events-auto fixed inset-0 z-10 overflow-y-auto md:right-auto md:w-[min(600px,46vw)] md:min-w-[480px]">
      <div className="scrim-left pointer-events-none fixed inset-y-0 left-0 hidden w-[min(860px,70vw)] md:block" aria-hidden="true" />
      <div className="scrim-top pointer-events-none fixed inset-x-0 top-0 h-[55dvh] md:hidden" aria-hidden="true" />
      <div className="relative flex min-h-full flex-col px-5 pt-5 pb-8 md:px-14 md:pt-10 md:pb-10" style={{ paddingTop: 'max(20px, env(safe-area-inset-top))' }}>
        <header className="flex items-center justify-between">
          <Logo />
          <a href="#/leaderboard" className="link btn btn-ghost !min-h-10 !px-3.5 text-[14px] md:hidden">
            Leaderboard
          </a>
        </header>

        <div className="mt-8 md:mt-14">
          <div className="flex items-center gap-3">
            <span className="hazard h-2.5 w-10 rounded-[3px]" aria-hidden="true" />
            <p className="eyebrow">RoboFiesta · TomoGPTchi</p>
          </div>
          <h1 className="font-display mt-4 text-[40px] leading-[1.02] font-extrabold text-balance md:text-[56px]">
            Feed it junk.
            <br />
            <span className="text-orange">It becomes</span>
            <br />
            what it eats.
          </h1>
          <p className="mt-4 max-w-[38ch] text-[17px] text-muted">
            A robot pet you feed with real junk you show it on camera, and what you feed it becomes who it is.
          </p>
        </div>

        {/* Phone: leave a window onto the yard before the sheet. */}
        <div className="h-[18dvh] md:hidden" aria-hidden="true" />

        <div className="mt-8 md:mt-10 md:max-w-[440px]">
          <AuthCard onAuthed={onAuthed} />
        </div>

        <ol className="mt-6 grid gap-px overflow-hidden rounded-2xl border border-line bg-line md:max-w-[440px]">
          {STEPS.map((s) => (
            <Step key={s.n} {...s} />
          ))}
        </ol>

        <a href="#/leaderboard" className="link mt-6 hidden items-center gap-2 self-start text-[14px] font-medium text-muted md:inline-flex">
          See the happiest bots in the yard
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 8h11M9 3.5L13.5 8 9 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      </div>
    </div>
  )
}

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <li className="flex gap-4 bg-panel/90 px-5 py-4 backdrop-blur">
      <p className="pt-0.5 font-mono text-[12px] tracking-[0.08em] text-orange tnum">{n}</p>
      <div>
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-[14px] text-muted">{body}</p>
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
  const [pending, setPending] = useState<'form' | 'demo' | null>(null)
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

  async function demo() {
    setServerError(null)
    setPending('demo')
    try {
      const res = await api.login('demo', 'kabaadi123')
      onAuthed(res.user)
    } catch (err) {
      setServerError((err as ApiError).message)
      setPending(null)
    }
  }

  function switchMode(m: Mode) {
    setMode(m)
    setServerError(null)
    setTouched({ u: false, p: false })
  }

  return (
    <section aria-label="Sign in" className="panel rivets bg-panel/95 p-5 backdrop-blur sm:p-6">
      <div role="tablist" aria-label="Account" className="grid grid-cols-2 gap-1 rounded-xl bg-[#12100d] p-1">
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
            className={`min-h-10 rounded-[9px] text-[14px] font-semibold transition-colors duration-150 ${
              mode === m ? 'bg-panel-3 text-ink' : 'text-muted'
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
            className="field font-mono"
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
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[14px]">
            {serverError}
          </p>
        )}

        <button type="submit" className="btn btn-primary w-full" disabled={pending !== null} aria-busy={pending === 'form'}>
          {pending === 'form' ? (
            <span className="spinner !border-black/20 !border-t-black/70" aria-hidden="true" />
          ) : null}
          {mode === 'signup' ? 'Create account & get egg' : 'Log in'}
        </button>
      </form>

      <div className="my-5 flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        <span className="eyebrow">or</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <button type="button" className="btn btn-ghost w-full" onClick={demo} disabled={pending !== null} aria-busy={pending === 'demo'}>
        {pending === 'demo' && <span className="spinner" aria-hidden="true" />}
        Try the demo bot
      </button>
      <p className="mt-2 text-center text-[13px] text-dim">No sign-up. Logs in as the shared demo account.</p>
    </section>
  )
}
