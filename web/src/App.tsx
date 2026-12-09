import { useCallback, useEffect, useRef, useState } from 'react'
import type { PetView } from '@shared/types'
import { api, ApiError, setUnauthorizedHandler, type User } from './api'
import World from './world/World'
import Landing from './ui/Landing'
import Home, { type PetState } from './ui/Home'
import LeaderboardPanel from './ui/Leaderboard'
import Sheet from './ui/Sheet'
import { useLeaderboard } from './ui/useLeaderboard'
import { ErrorBox, Spinner } from './ui/common'
import { ToastProvider, useToast } from './ui/Toasts'
import type { EmoteState } from './ui/types'

type Route = 'home' | 'leaderboard'
const readRoute = (): Route => (window.location.hash.startsWith('#/leaderboard') ? 'leaderboard' : 'home')

type Auth = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'out' } | { kind: 'in'; user: User }

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  )
}

function Shell() {
  const toast = useToast()
  const [route, setRoute] = useState<Route>(readRoute)
  const [auth, setAuth] = useState<Auth>({ kind: 'loading' })
  const [petState, setPetState] = useState<PetState>({ kind: 'loading' })
  const [emote, setEmote] = useState<EmoteState>(null)
  // Bumped on every pet write so a slow background refresh can't overwrite a newer result.
  const petVersion = useRef(0)

  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const checkSession = useCallback(async () => {
    setAuth({ kind: 'loading' })
    try {
      const res = await api.me()
      setAuth({ kind: 'in', user: res.user })
    } catch (err) {
      const e = err as ApiError
      setAuth(e.status === 401 ? { kind: 'out' } : { kind: 'error', message: e.message })
    }
  }, [])

  useEffect(() => {
    void checkSession()
  }, [checkSession])

  const authRef = useRef(auth)
  authRef.current = auth
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (authRef.current.kind !== 'in') return
      authRef.current = { kind: 'out' }
      toast({ tone: 'info', title: 'Session expired', detail: 'Log in again to see your bot.' })
      setAuth({ kind: 'out' })
      setPetState({ kind: 'loading' })
      setEmote(null)
    })
    return () => setUnauthorizedHandler(null)
  }, [toast])

  const setPet = useCallback((pet: PetView) => {
    petVersion.current++
    setPetState({ kind: 'ok', pet })
  }, [])

  const loadPet = useCallback(async (background: boolean) => {
    const v = petVersion.current
    if (!background) setPetState({ kind: 'loading' })
    try {
      const res = await api.pet()
      if (petVersion.current !== v) return
      petVersion.current++
      setPetState({ kind: 'ok', pet: res.pet })
    } catch (err) {
      const e = err as ApiError
      // A failed background refresh keeps the pet on screen.
      if (!background && e.status !== 401) setPetState({ kind: 'error', message: e.message })
    }
  }, [])

  const loggedIn = auth.kind === 'in'
  useEffect(() => {
    if (!loggedIn) return
    void loadPet(false)
    const tick = () => {
      if (document.visibilityState === 'visible') void loadPet(true)
    }
    const id = window.setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [loggedIn, loadPet])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // Cookie may already be gone; log out locally either way.
    }
    setAuth({ kind: 'out' })
    setPetState({ kind: 'loading' })
    setEmote(null)
    window.location.hash = '#/'
  }, [])

  // Enter/Space on a focused HUD control activates that control only. Stop it here (document, bubble
  // phase) so the World's window keydown listener doesn't also treat it as "interact".
  useEffect(() => {
    const guard = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const t = e.target
      if (t instanceof Element && t.closest('button, a[href], [role="switch"], [role="tab"], select, input, textarea')) e.stopPropagation()
    }
    document.addEventListener('keydown', guard)
    return () => document.removeEventListener('keydown', guard)
  }, [])

  return (
    <>
      {auth.kind === 'in' ? (
        <Home
          user={auth.user}
          petState={petState}
          reloadPet={() => void loadPet(false)}
          setPet={setPet}
          emote={emote}
          setEmote={setEmote}
          boardOpen={route === 'leaderboard'}
          onLogout={logout}
        />
      ) : (
        <Outside auth={auth} route={route} onRetry={() => void checkSession()} onAuthed={(u) => setAuth({ kind: 'in', user: u })} />
      )}
      {/* Printed-paper feel: above the canvas, below the HUD. */}
      <div className="paper-grain" aria-hidden="true" />
      <div className="paper-vignette" aria-hidden="true" />
    </>
  )
}

/** Logged out (or still checking): the yard as a cinematic backdrop with the pitch and auth over it. */
function Outside({
  auth,
  route,
  onRetry,
  onAuthed,
}: {
  auth: Exclude<Auth, { kind: 'in' }>
  route: Route
  onRetry: () => void
  onAuthed: (u: User) => void
}) {
  const board = useLeaderboard()
  const closeBoard = useCallback(() => {
    window.location.hash = '#/'
  }, [])
  return (
    <>
      <div className="fixed inset-0">
        <World mode="landing" pet={null} emote={null} leaderboard={board.rows} intro="waiting" className="size-full" />
      </div>
      {auth.kind === 'loading' && (
        <div className="fixed inset-x-0 bottom-10 z-10 flex justify-center">
          <div className="hud-panel px-4 py-3">
            <Spinner label="Opening the workshop" />
          </div>
        </div>
      )}
      {auth.kind === 'error' && (
        <div className="fixed inset-x-4 bottom-10 z-10 mx-auto max-w-[420px]">
          <div className="hud-panel p-1">
            <ErrorBox title="Can't reach the workshop" message={auth.message} onRetry={onRetry} />
          </div>
        </div>
      )}
      {auth.kind === 'out' && <Landing onAuthed={onAuthed} />}
      <Sheet open={route === 'leaderboard'} onClose={closeBoard} title="Hall of bots" side="right">
        <LeaderboardPanel state={board.state} onRetry={() => void board.reload()} me={null} />
      </Sheet>
    </>
  )
}
