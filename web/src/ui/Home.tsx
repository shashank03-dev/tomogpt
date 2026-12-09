import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { SLOT_FOR, type CareAction, type Emote, type Meal, type PetView, type PickupKind, type ZoneId } from '@shared/types'
import World from '../world/World'
import { ZONE_LABEL } from '../world/types'
import { useLive } from '../live/useLive'
import { useShake } from '../live/useShake'
import { api, ApiError, type User } from '../api'
import StatMeters from './Stats'
import LiveCard from './LivePanel'
import ChatPanel, { type Msg } from './ChatPanel'
import HatchCard from './Hatch'
import LeaderboardPanel from './Leaderboard'
import Sheet from './Sheet'
import { BuiltFrom, MealsLog } from './Diet'
import { ErrorBox, SLOT_LABEL, Spinner, STAGE_LABEL, useIsDesktop } from './common'
import { useToast } from './Toasts'
import { useLeaderboard } from './useLeaderboard'
import type { EmoteState } from './types'

export type PetState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ok'; pet: PetView }

const CARE_ZONES: readonly ZoneId[] = ['snack', 'charge', 'play']
const isCare = (z: ZoneId | null): z is CareAction => !!z && CARE_ZONES.includes(z)
const CARE_LABEL: Record<CareAction, string> = { snack: 'Snack', charge: 'Charge', play: 'Play' }
const CARE_DONE: Record<CareAction, string> = {
  snack: 'The owner gave you a snack.',
  charge: 'The owner plugged you in to charge.',
  play: 'The owner played with you.',
}
const PICKUP: Record<PickupKind, { stat: 'belly' | 'battery' | 'mood'; label: string; color: string }> = {
  bolt: { stat: 'belly', label: 'Belly', color: '#f2a93b' },
  cell: { stat: 'battery', label: 'Battery', color: '#3aa7d9' },
  gear: { stat: 'mood', label: 'Mood', color: '#e8608f' },
}
// If the world never reports arrival (bot stuck), still do the care after this long.
const TRAVEL_TIMEOUT_MS = 9000
const EVENT_GAP_MS = 4000

function age(hours: number) {
  if (hours < 1) return '<1h'
  if (hours < 48) return `${Math.floor(hours)}h`
  return `${Math.floor(hours / 24)}d`
}

export default function Home({
  user,
  petState,
  reloadPet,
  setPet,
  emote,
  setEmote,
  boardOpen,
  onLogout,
}: {
  user: User
  petState: PetState
  reloadPet: () => void
  setPet: (p: PetView) => void
  emote: EmoteState
  setEmote: (e: EmoteState) => void
  boardOpen: boolean
  onLogout: () => void
}) {
  const toast = useToast()
  const desktop = useIsDesktop()
  const reduce = useReducedMotion()
  const board = useLeaderboard()
  const pet = petState.kind === 'ok' ? petState.pet : null
  const petRef = useRef(pet)
  petRef.current = pet

  const [zone, setZone] = useState<ZoneId | null>(null)
  const zoneRef = useRef<ZoneId | null>(null)
  const [travel, setTravel] = useState<{ zone: ZoneId; at: number } | null>(null)
  const [heading, setHeading] = useState<CareAction | null>(null)
  const headingRef = useRef<CareAction | null>(null)
  const travelTimer = useRef(0)
  const voiceZone = useRef<ZoneId | null>(null)
  const [busy, setBusy] = useState<CareAction | null>(null)
  const busyRef = useRef(false)
  const [sheet, setSheet] = useState<'chat' | 'info' | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [chat, setChat] = useState<Msg[]>([])
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)

  // ---- live session ----
  const onLivePet = useCallback(
    ({ pet: next, emote: kind, meal }: { pet: PetView; emote?: Emote; meal?: Meal }) => {
      const prev = petRef.current
      setPet(next)
      if (kind) setEmote({ kind, at: Date.now(), color: meal?.color })
      if (meal) {
        const slot = SLOT_FOR[meal.category]
        const before = prev?.parts.find((p) => p.slot === slot)?.count ?? 0
        const after = next.parts.find((p) => p.slot === slot)?.count ?? 0
        toast({
          tone: meal.verdict === 'yum' ? 'meal' : 'yuck',
          color: meal.color,
          title: meal.verdict === 'yum' ? `Ate ${meal.item}` : `Yuck! ${meal.item}`,
          detail: after > before ? `${SLOT_LABEL[slot]} ${before === 0 ? 'grew' : 'got bigger'}` : undefined,
        })
      }
    },
    [setPet, setEmote, toast],
  )
  const onGoRef = useRef<(z: ZoneId) => void>(() => {})
  const live = useLive({
    onPet: onLivePet,
    onError: (m) => toast({ tone: 'error', title: 'Live session problem', detail: m }),
    onGo: (z) => onGoRef.current(z),
  })
  const liveActive = live.status === 'live' || live.status === 'connecting'
  const liveRef = useRef(live)
  liveRef.current = live

  const videoRefCb = useCallback(
    (el: HTMLVideoElement | null) => {
      live.videoRef.current = el
      setVideoEl(el)
    },
    [live.videoRef],
  )

  // At most one world event every 4 s, only while live.
  const lastEvent = useRef(0)
  const sendEvent = useCallback((text: string) => {
    const l = liveRef.current
    if (l.status !== 'live') return
    const now = Date.now()
    if (now - lastEvent.current < EVENT_GAP_MS) return
    lastEvent.current = now
    l.sendEvent(text)
  }, [])

  // ---- care ----
  const runCare = useCallback(
    async (action: CareAction) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy(action)
      try {
        const res = await api.care(action)
        setPet(res.pet)
        setEmote({ kind: res.emote, at: Date.now() })
        sendEvent(CARE_DONE[action])
        void board.reload(true)
      } catch (err) {
        const e = err as ApiError
        if (e.status !== 401) toast({ tone: 'error', title: `Couldn't ${action}`, detail: e.message })
      } finally {
        busyRef.current = false
        setBusy(null)
      }
    },
    [setPet, setEmote, toast, sendEvent, board],
  )

  const clearHeading = () => {
    window.clearTimeout(travelTimer.current)
    headingRef.current = null
    setHeading(null)
  }

  const arrivedAt = useCallback(
    (z: ZoneId) => {
      if (headingRef.current && headingRef.current === z) {
        clearHeading()
        void runCare(z as CareAction)
      }
    },
    [runCare],
  )

  const requestCare = useCallback(
    (action: CareAction) => {
      if (zoneRef.current === action) {
        clearHeading()
        void runCare(action)
        return
      }
      headingRef.current = action
      setHeading(action)
      setTravel({ zone: action, at: Date.now() })
      window.clearTimeout(travelTimer.current)
      // Safety net only: act if the bot did reach the place but the arrive event was missed.
      // If the user drove somewhere else, drop the request instead of caring from afar.
      travelTimer.current = window.setTimeout(() => {
        if (zoneRef.current === action) arrivedAt(action)
        else if (headingRef.current === action) clearHeading()
      }, TRAVEL_TIMEOUT_MS)
    },
    [runCare, arrivedAt],
  )
  useEffect(() => () => window.clearTimeout(travelTimer.current), [])

  const goLive = useCallback(() => {
    setTravel({ zone: 'live', at: Date.now() })
    void live.start({ camera: true })
  }, [live])

  onGoRef.current = (z: ZoneId) => {
    voiceZone.current = z
    if (isCare(z)) requestCare(z)
    else setTravel({ zone: z, at: Date.now() })
  }

  const onZoneChange = useCallback(
    (z: ZoneId | null) => {
      zoneRef.current = z
      setZone(z)
      if (!z) return
      sendEvent(voiceZone.current === z ? `You drove yourself to the ${ZONE_LABEL[z]}.` : `The owner drove you to the ${ZONE_LABEL[z]}.`)
      if (voiceZone.current === z) voiceZone.current = null
      arrivedAt(z)
    },
    [arrivedAt, sendEvent],
  )

  const onInteract = useCallback(
    (z: ZoneId) => {
      if (isCare(z)) {
        clearHeading()
        void runCare(z)
      } else if (z === 'live') {
        if (liveRef.current.status === 'live' || liveRef.current.status === 'connecting') liveRef.current.stop()
        else void liveRef.current.start({ camera: true })
      } else if (z === 'leaderboard') {
        window.location.hash = '#/leaderboard'
      }
    },
    [runCare],
  )

  const onPickup = useCallback(
    async (kind: PickupKind) => {
      const before = petRef.current?.stats[PICKUP[kind].stat]
      try {
        const res = await api.scavenge(kind)
        setPet(res.pet)
        const gain = before === undefined ? null : Math.round(res.pet.stats[PICKUP[kind].stat] - before)
        toast({
          tone: 'meal',
          color: PICKUP[kind].color,
          title: `+ ${kind}${gain && gain > 0 ? ` · ${PICKUP[kind].label} +${gain}` : ''}`,
        })
        sendEvent(`You picked up a glowing ${kind}.`)
      } catch (err) {
        const e = err as ApiError
        if (e.status !== 429 && e.status !== 401) toast({ tone: 'error', title: "Couldn't pick that up", detail: e.message })
      }
    },
    [setPet, toast, sendEvent],
  )

  const shake = useShake(() => void runCare('play'), !!pet && pet.stage !== 'egg')

  const closeSheet = useCallback(() => setSheet(null), [])
  const closeBoard = useCallback(() => {
    window.location.hash = '#/'
  }, [])

  const isEgg = pet?.stage === 'egg'
  const controlsEnabled = sheet !== 'chat' && !menuOpen

  // ---- hint ----
  let hint: ReactNode = null
  if (live.status === 'connecting') hint = `Waking ${pet?.name ?? 'your bot'} up…`
  else if (live.status === 'live')
    hint = (
      <>
        Hold an object up to the camera and ask: “Want to eat this?”
        <span className="block text-muted">Try saying: “Go charge yourself” or “Let’s go to the snack heap”</span>
      </>
    )
  else if (heading) hint = `Heading to the ${ZONE_LABEL[heading]}…`
  else if (zone) {
    const verb = desktop ? 'press E or click' : 'tap'
    hint = isCare(zone)
      ? `At the ${ZONE_LABEL[zone]}: ${verb} ${CARE_LABEL[zone]}`
      : zone === 'live'
        ? `At the ${ZONE_LABEL[zone]}: ${verb} Go live`
        : `At the ${ZONE_LABEL[zone]}: ${desktop ? 'press E' : 'tap the sign'} to see the top bots`
  }

  const fade = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.3, ease: [0.23, 1, 0.32, 1] as const } }
  const showHud = !!pet && !isEgg

  return (
    <>
      <div className="fixed inset-0">
        <World
          mode="play"
          pet={pet}
          emote={emote}
          levelRef={live.petLevelRef}
          listening={live.status === 'live' && live.micOn}
          leaderboard={board.rows}
          videoEl={live.status === 'live' && live.cameraOn ? videoEl : null}
          travel={travel}
          onArrive={arrivedAt}
          onZoneChange={onZoneChange}
          onInteract={onInteract}
          onPickup={(k: PickupKind) => void onPickup(k)}
          onPoke={() => setEmote({ kind: 'jump', at: Date.now() })}
          controlsEnabled={controlsEnabled}
          className="size-full"
        />
      </div>

      <div className="hud pointer-events-none fixed inset-0 z-10">
        {/* top row */}
        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 md:p-6">
          <div className="flex min-w-0 flex-col gap-2">
            {showHud && pet ? (
              <div className="flex items-stretch gap-2">
                <PetChip pet={pet} onOpen={() => setSheet(sheet === 'info' ? null : 'info')} />
                {desktop && (
                  <div className="flex items-start gap-2">
                    <PillButton label="Chat" pressed={sheet === 'chat'} onClick={() => setSheet(sheet === 'chat' ? null : 'chat')} icon={<ChatIcon />} />
                    <PillButton label="Bot info" pressed={sheet === 'info'} onClick={() => setSheet(sheet === 'info' ? null : 'info')} icon={<InfoIcon />} />
                  </div>
                )}
              </div>
            ) : (
              <a href="#/" className="btn btn-ghost pointer-events-auto !min-h-11 !px-4 text-[15px]">
                <LogoMark />
                Kabaadi Bot
              </a>
            )}
          </div>
          <div className="flex items-start gap-2">
            {showHud && pet && desktop && (
              <div className="hud-panel w-[380px] !rounded-[22px] px-5 py-3">
                <StatMeters stats={pet.stats} />
              </div>
            )}
            <Menu
              open={menuOpen}
              setOpen={setMenuOpen}
              user={user}
              canSkip={showHud}
              setPet={setPet}
              onLogout={onLogout}
            />
          </div>
        </div>

        {/* phone: stats strip + live card under the top row */}
        {!desktop && showHud && pet && (
          <div className="absolute inset-x-3 top-[104px] flex flex-col gap-2">
            <div className="hud-panel px-3.5 py-2.5">
              <StatMeters stats={pet.stats} />
            </div>
            {liveActive && <LiveCard live={live} petName={pet.name} videoRef={videoRefCb} onGoLive={goLive} compact />}
            {liveActive && <Transcript lines={live.transcript} petName={pet.name} />}
          </div>
        )}

        {desktop && showHud && pet && liveActive && (
          <div className="absolute top-[17%] left-1/2 w-[460px] -translate-x-1/2">
            <Transcript lines={live.transcript} petName={pet.name} />
          </div>
        )}

        {/* loading / error / hatch */}
        {petState.kind === 'loading' && (
          <div className="absolute inset-x-0 bottom-10 flex justify-center">
            <div className="hud-panel px-4 py-3">
              <Spinner label="Finding your bot" />
            </div>
          </div>
        )}
        {petState.kind === 'error' && (
          <div className="absolute inset-x-4 bottom-10 mx-auto max-w-[420px]">
            <div className="hud-panel pointer-events-auto p-1">
              <ErrorBox title="Couldn't load your bot" message={petState.message} onRetry={reloadPet} />
            </div>
          </div>
        )}
        <AnimatePresence>
          {isEgg && (
            <motion.div
              key="hatch"
              {...fade}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
              className="absolute inset-x-4 bottom-6 flex justify-center md:bottom-10"
              style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
            >
              <HatchCard
                onHatched={(p) => {
                  setPet(p)
                  setEmote({ kind: 'hatch', at: Date.now() })
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* bottom: hint + actions + live */}
        {showHud && pet && (
          <motion.div key="hud-bottom" {...fade} transition={{ ...fade.transition, delay: 0.25 }}>
            {desktop ? (
              <>
                {/* Centered; the world draws its key legend bottom-left (up to ~470px), so keep this bar narrow. */}
                <div className="absolute inset-x-0 bottom-6 flex flex-col items-center gap-3">
                  {hint && <HintPill>{hint}</HintPill>}
                  <div className="hud-panel pointer-events-auto flex items-stretch gap-2 p-2">
                    {CARE_ZONES.map((z) => (
                      <CareButton key={z} action={z as CareAction} busy={busy} heading={heading} here={zone === z} onPress={requestCare} />
                    ))}
                  </div>
                </div>
                <div className="absolute right-6 bottom-6 w-[320px]">
                  <LiveCard live={live} petName={pet.name} videoRef={videoRefCb} onGoLive={goLive} compact={false} />
                </div>
              </>
            ) : (
              <>
                {hint && (
                  <div className="absolute inset-x-3 bottom-[156px] flex justify-center" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
                    <HintPill>{hint}</HintPill>
                  </div>
                )}
                {/* Right-aligned so the world's joystick (bottom-left) stays clear. */}
                <div className="absolute right-3 bottom-3 flex w-[232px] flex-col gap-2" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
                  <div className="flex gap-2">
                    {!liveActive && (
                      <button type="button" className="btn btn-primary pointer-events-auto flex-1 !px-3" onClick={goLive}>
                        Go live
                      </button>
                    )}
                    <IconButton label="Chat" pressed={sheet === 'chat'} onClick={() => setSheet(sheet === 'chat' ? null : 'chat')} icon={<ChatIcon />} square />
                    <IconButton label="Bot info" pressed={sheet === 'info'} onClick={() => setSheet(sheet === 'info' ? null : 'info')} icon={<InfoIcon />} square />
                  </div>
                  <div className="hud-panel pointer-events-auto grid grid-cols-3 gap-1.5 p-1.5">
                    {CARE_ZONES.map((z) => (
                      <CareButton key={z} action={z as CareAction} busy={busy} heading={heading} here={zone === z} onPress={requestCare} small />
                    ))}
                  </div>
                </div>
              </>
            )}
          </motion.div>
        )}
        {showHud && shake.supported && shake.needsPermission && (
          <button
            type="button"
            className="btn btn-ghost pointer-events-auto absolute right-3 bottom-[204px] !min-h-10 text-[13px] md:hidden"
            onClick={() => void shake.requestPermission()}
          >
            Enable shake to play
          </button>
        )}
      </div>

      {pet && (
        <>
          <Sheet open={sheet === 'chat' && showHud} onClose={closeSheet} title={`Chat with ${pet.name}`}>
            <ChatPanel petName={pet.name} onPet={setPet} msgs={chat} setMsgs={setChat} />
          </Sheet>
          <Sheet open={sheet === 'info' && showHud} onClose={closeSheet} title="Bot info">
            <InfoBody pet={pet} />
          </Sheet>
        </>
      )}
      <Sheet open={boardOpen} onClose={closeBoard} title="Hall of bots">
        <LeaderboardPanel state={board.state} onRetry={() => void board.reload()} me={user.username} />
      </Sheet>
    </>
  )
}

// ---------------------------------------------------------------- pieces

function LogoMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" className="block">
      <rect x="3" y="6" width="18" height="14" rx="4" fill="#2b211b" />
      <rect x="11" y="1.5" width="2" height="5" rx="1" fill="#2b211b" />
      <circle cx="12" cy="2" r="1.6" fill="#f2a93b" />
      <circle cx="8.5" cy="12.5" r="2" fill="#fffaf0" />
      <circle cx="15.5" cy="12.5" r="2" fill="#fffaf0" />
    </svg>
  )
}

function PetChip({ pet, onOpen }: { pet: PetView; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={pet.personality.line}
      className="hud-panel group pointer-events-auto flex max-w-[min(360px,calc(100vw-90px))] items-center gap-3 py-2.5 pr-3 pl-3.5 text-left transition-transform duration-150 active:scale-[0.98]"
    >
      <span className="min-w-0">
        <span className="eyebrow block">
          {STAGE_LABEL[pet.stage]} · age <span className="tnum">{age(pet.ageHours)}</span>
        </span>
        <span className="font-display block truncate text-[22px] leading-tight font-extrabold">{pet.name}</span>
        <span className="block truncate text-[13px] font-semibold text-orange">{pet.personality.archetype}</span>
      </span>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="ml-1 shrink-0 text-muted">
        <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="sr-only">Open bot info</span>
    </button>
  )
}

function Transcript({ lines, petName }: { lines: { id: number; who: 'user' | 'pet'; text: string }[]; petName: string }) {
  // Closing hides the current lines; the next new line brings the bubbles back.
  const [hiddenUpTo, setHiddenUpTo] = useState(-1)
  const shown = lines.filter((l) => l.id > hiddenUpTo).slice(-3)
  if (shown.length === 0) return null
  const lastPet = [...shown].reverse().find((l) => l.who === 'pet')
  return (
    <div className="flex flex-col gap-2">
      <ol aria-label="Live transcript" aria-live="polite" className="flex flex-col gap-2">
        {shown.map((t) =>
          t.who === 'pet' ? (
            <li key={t.id} className={`bubble pointer-events-auto self-start py-2.5 pr-10 pl-4 text-[15px] leading-snug font-bold ${t === lastPet ? 'mb-2' : 'opacity-80'}`}>
              <span className="sr-only">{petName}: </span>
              {t.text}
              {t === lastPet && (
                <button
                  type="button"
                  onClick={() => setHiddenUpTo(lines[lines.length - 1]?.id ?? -1)}
                  className="absolute -top-2.5 -right-2.5 grid size-7 place-items-center rounded-full bg-ink text-cream shadow-md"
                  aria-label="Hide transcript"
                >
                  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
              )}
            </li>
          ) : (
            <li key={t.id} className="hint-chip self-end px-3.5 py-1.5 text-[14px] leading-snug">
              <span className="sr-only">You: </span>
              {t.text}
            </li>
          ),
        )}
      </ol>
    </div>
  )
}

function HintPill({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="hint-chip max-w-[min(620px,100%)] px-5 py-2 text-center text-[14px] leading-snug">
      {children}
    </p>
  )
}

const CARE_ICON: Record<CareAction, ReactNode> = {
  snack: (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="6" width="16" height="12" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="9" cy="11" r="1.2" fill="currentColor" />
      <circle cx="15" cy="10" r="1.2" fill="currentColor" />
      <circle cx="12" cy="14" r="1.2" fill="currentColor" />
    </svg>
  ),
  charge: (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M13 2L5 13h6l-1 9 8-11h-6z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  ),
  play: (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4.5 9.5c5 1.5 10 1.5 15 0M4.5 14.5c5-1.5 10-1.5 15 0" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  ),
}
const CARE_COLOR: Record<CareAction, string> = { snack: '#f2a93b', charge: '#3aa7d9', play: '#e8608f' }
const CARE_GAIN: Record<CareAction, string> = { snack: '+ Belly', charge: '+ Battery', play: '+ Mood' }

function CareButton({
  action,
  busy,
  heading,
  here,
  onPress,
  small,
}: {
  action: CareAction
  busy: CareAction | null
  heading: CareAction | null
  here: boolean
  onPress: (a: CareAction) => void
  small?: boolean
}) {
  const working = busy === action
  const going = heading === action
  return (
    <button
      type="button"
      className={`care !gap-1 ${small ? '!min-h-[60px] !px-2.5 !py-2' : '!min-h-[68px] w-[100px] !px-3.5 !py-2.5'} ${here ? '!border-[var(--care-color)]' : ''}`}
      style={{ '--care-color': CARE_COLOR[action] } as CSSProperties}
      onClick={() => onPress(action)}
      disabled={busy !== null && !working}
      aria-busy={working || going}
    >
      <span style={{ color: CARE_COLOR[action] }} className="grid h-6 place-items-center">
        {working || going ? <span className="spinner" aria-hidden="true" /> : CARE_ICON[action]}
      </span>
      <span>
        <span className="block text-[15px] leading-tight font-semibold">{CARE_LABEL[action]}</span>
        {!small && <span className="block font-mono text-[11px] whitespace-nowrap text-muted">{going ? 'on the way' : CARE_GAIN[action]}</span>}
      </span>
    </button>
  )
}

function IconButton({ label, icon, onClick, pressed, square }: { label: string; icon: ReactNode; onClick: () => void; pressed: boolean; square?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={square ? label : undefined}
      className={`pointer-events-auto flex flex-col items-center justify-center gap-1 rounded-[12px] border text-[12px] font-medium transition-[transform,background-color,border-color] duration-150 active:scale-[0.96] ${
        square ? 'hud-panel size-11 !rounded-[12px]' : 'min-h-[60px] w-[68px]'
      } ${pressed ? 'bg-ink !text-cream' : 'text-ink'}`}
    >
      {icon}
      {!square && label}
    </button>
  )
}

function PillButton({ label, icon, onClick, pressed }: { label: string; icon: ReactNode; onClick: () => void; pressed: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={pressed} className={`btn pointer-events-auto !min-h-11 !px-4 text-[14px] ${pressed ? 'btn-primary' : 'btn-ghost'}`}>
      {icon}
      {label}
    </button>
  )
}

function ChatIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  )
}
function InfoIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 9h8M8 12.5h8M8 16h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

function InfoBody({ pet }: { pet: PetView }) {
  return (
    <div className="flex flex-col gap-7">
      <section>
        <p className="eyebrow">Personality</p>
        <p className="font-display mt-1 text-[22px] leading-tight font-bold text-orange">{pet.personality.archetype}</p>
        <p className="mt-1 text-[15px] text-muted">{pet.personality.line}</p>
      </section>
      <BuiltFrom parts={pet.parts} />
      <MealsLog meals={pet.meals.recent} total={pet.meals.total} />
    </div>
  )
}

const HOURS = [1, 3, 6, 12, 24]

function Menu({
  open,
  setOpen,
  user,
  canSkip,
  setPet,
  onLogout,
}: {
  open: boolean
  setOpen: (o: boolean) => void
  user: User
  canSkip: boolean
  setPet: (p: PetView) => void
  onLogout: () => void
}) {
  const toast = useToast()
  const reduce = useReducedMotion()
  const [hours, setHours] = useState(6)
  const [pending, setPending] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        btn.current?.focus()
      }
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, setOpen])

  async function skip() {
    setPending(true)
    try {
      const res = await api.timeskip(hours)
      setPet(res.pet)
      toast({ tone: 'info', title: `Skipped ${hours} hour${hours === 1 ? '' : 's'}`, detail: 'Stats dropped like real time passed.' })
    } catch (err) {
      const e = err as ApiError
      if (e.status !== 401) toast({ tone: 'error', title: "Couldn't fast-forward", detail: e.message })
    } finally {
      setPending(false)
    }
  }

  return (
    <div ref={wrap} className="pointer-events-auto relative">
      <button
        ref={btn}
        type="button"
        className="btn btn-ghost !min-h-11 !px-4 text-[14px]"
        aria-expanded={open}
        aria-controls="hud-menu"
        onClick={() => setOpen(!open)}
      >
        <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        Menu
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            id="hud-menu"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -4 }}
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            style={{ transformOrigin: 'top right' }}
            className="hud-panel absolute top-[calc(100%+8px)] right-0 z-40 w-[280px] p-1.5"
          >
            <p className="px-3 pt-2 pb-1 text-[13px] text-dim">
              Signed in as <span className="font-extrabold text-muted">@{user.username}</span>
            </p>
            <a href="#/leaderboard" onClick={() => setOpen(false)} className="menu-item">
              Leaderboard
            </a>
            {canSkip && (
              <div className="mt-1 rounded-[14px] bg-panel-3/70 p-3">
                <p className="eyebrow">Fast-forward time (demo)</p>
                <p className="mt-0.5 text-[12px] text-dim">See how stats drop while you're away.</p>
                <div className="mt-2 flex gap-2">
                  <label htmlFor="ff-hours" className="sr-only">
                    Hours to skip
                  </label>
                  <select id="ff-hours" className="field !min-h-11 !w-auto flex-1 !px-2.5 tnum" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {h} hour{h === 1 ? '' : 's'}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-ghost !min-h-11 !px-3 text-[14px]" onClick={skip} disabled={pending} aria-busy={pending}>
                    {pending && <span className="spinner" aria-hidden="true" />}
                    Skip
                  </button>
                </div>
              </div>
            )}
            <button type="button" className="menu-item mt-1 w-full" onClick={onLogout}>
              Log out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
