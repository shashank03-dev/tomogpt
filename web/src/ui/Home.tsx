import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { CHAT_OPENER, SLOT_FOR, type CareAction, type Emote, type Meal, type PetView, type PickupKind, type ZoneId } from '@shared/types'
import World from '../world/World'
import { ZONE_LABEL } from '../world/types'
import { useLive } from '../live/useLive'
import { useShake } from '../live/useShake'
import { api, ApiError, type User } from '../api'
import StatMeters from './Stats'
import TalkDock from './LivePanel'
import ChatPanel, { type Msg } from './ChatPanel'
import HatchCard from './Hatch'
import AboutForm from './About'
import LeaderboardPanel from './Leaderboard'
import Sheet from './Sheet'
import { BuiltFrom, MealsLog } from './Diet'
import { ErrorBox, SLOT_LABEL, Spinner, STAGE_LABEL } from './common'
import { useToast } from './Toasts'
import { useLeaderboard } from './useLeaderboard'
import type { EmoteState } from './types'
import { BRAND } from '../brand'
import Intro from './Intro'

// The opening plays once per page load, not again after logout/login in the same tab.
let introPlayed = false

export type PetState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ok'; pet: PetView }
export type Feast = { item: string; category: string; color: string; verdict: 'yum' | 'yuck'; at: number }

const CARE_ZONES: readonly ZoneId[] = ['snack', 'charge', 'play']
const isCare = (z: ZoneId | null): z is CareAction => !!z && CARE_ZONES.includes(z)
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

type Need = 'belly' | 'battery' | 'mood'
const NEEDS: { stat: Need; low: number; lowWord: string; emptyWord: string; fix: string; lowEvent: (n: number) => string; emptyEvent: string }[] = [
  {
    stat: 'belly', low: 25, lowWord: 'hungry', emptyWord: 'starving', fix: 'Feed it at the Snack heap',
    lowEvent: (n) => `Your belly just dropped to ${n}/100. You are hungry: ask your owner for food in a few words.`,
    emptyEvent: 'Your belly is empty (0/100). You can barely roll and cannot boost or jump. Beg your owner for food, short and dramatic.',
  },
  {
    stat: 'battery', low: 20, lowWord: 'low on power', emptyWord: 'out of power', fix: 'Charge it at the Charging dock',
    lowEvent: (n) => `Your battery just dropped to ${n}/100. No more boosting. Tell your owner you need a charge, sleepily.`,
    emptyEvent: 'Your battery is flat (0/100). You can barely roll. Ask your owner to take you to the charging dock, very sleepily.',
  },
  {
    stat: 'mood', low: 25, lowWord: 'lonely', emptyWord: 'sulking', fix: 'Play with it at the Play pad',
    lowEvent: (n) => `Your mood just dropped to ${n}/100. You feel lonely: ask your owner to play with you.`,
    emptyEvent: 'Your mood is at 0/100. You are sulking. Tell your owner you feel ignored.',
  },
]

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
  const reduce = useReducedMotion()
  const board = useLeaderboard()
  const pet = petState.kind === 'ok' ? petState.pet : null
  const petRef = useRef(pet)
  petRef.current = pet

  const zoneRef = useRef<ZoneId | null>(null)
  const [travel, setTravel] = useState<{ zone: ZoneId; at: number } | null>(null)
  const [heading, setHeading] = useState<CareAction | null>(null)
  const headingRef = useRef<CareAction | null>(null)
  const travelTimer = useRef(0)
  const voiceZone = useRef<ZoneId | null>(null)
  const busyRef = useRef(false)
  const [sheet, setSheet] = useState<'chat' | 'info' | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [intro, setIntro] = useState<'waiting' | 'swoop' | 'done'>(introPlayed ? 'done' : 'waiting')
  const [assets, setAssets] = useState(false)
  const finishIntro = useCallback(() => {
    introPlayed = true
    setIntro('done')
  }, [])
  // Nothing to show on the island if the pet can't load: drop the opening so the error box is visible.
  useEffect(() => {
    if (petState.kind === 'error' && intro === 'waiting') finishIntro()
  }, [petState.kind, intro, finishIntro])
  const [chat, setChat] = useState<Msg[]>([])
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  // The last thing the bot ate on camera, for the world to play its eating scene.
  const [feast, setFeast] = useState<Feast | null>(null)

  // ---- live session ----
  const onLivePet = useCallback(
    ({ pet: next, emote: kind, meal }: { pet: PetView; emote?: Emote; meal?: Meal }) => {
      const prev = petRef.current
      setPet(next)
      if (kind) setEmote({ kind, at: Date.now(), color: meal?.color })
      if (meal) {
        setFeast({ item: meal.item, category: meal.category, color: meal.color, verdict: meal.verdict, at: Date.now() })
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

  // Driving burns belly and battery (reported by the world every few seconds).
  const onExert = useCallback(
    async (e: { distance: number; boost: number; jumps: number }) => {
      try {
        setPet((await api.exert(e)).pet)
      } catch {
        // a dropped report only means a little less drain; nothing to show
      }
    },
    [setPet],
  )

  // When a need gets low, the bot asks for help: out loud while live, as a hint otherwise.
  const needLevel = useRef<Record<Need, number>>({ belly: 0, battery: 0, mood: 0 })
  useEffect(() => {
    // Wait until the world is showing, so the first hint doesn't land on the opening island.
    if (!pet || pet.stage === 'egg' || intro !== 'done') return
    const worse: { need: (typeof NEEDS)[number]; empty: boolean; n: number }[] = []
    for (const need of NEEDS) {
      const v = pet.stats[need.stat]
      const level = v <= 0 ? 2 : v < need.low ? 1 : 0
      if (level > needLevel.current[need.stat]) worse.push({ need, empty: level === 2, n: Math.round(v) })
      needLevel.current[need.stat] = level
    }
    if (!worse.length) return
    const l = liveRef.current
    if (l.status === 'live') {
      lastEvent.current = Date.now()
      for (const w of worse) l.sendEvent(w.empty ? w.need.emptyEvent : w.need.lowEvent(w.n))
    } else if (worse.length === 1) {
      const [w] = worse
      toast({ tone: 'info', title: `${pet.name} is ${w.empty ? w.need.emptyWord : w.need.lowWord}`, detail: w.need.fix })
    } else {
      toast({ tone: 'info', title: `${pet.name} needs you`, detail: worse.map((w) => (w.empty ? w.need.emptyWord : w.need.lowWord)).join(', ').replace(/^./, (c) => c.toUpperCase()) })
    }
  }, [pet, intro, toast])

  const shake = useShake(() => void runCare('play'), !!pet && pet.stage !== 'egg')

  const closeSheet = useCallback(() => setSheet(null), [])
  const closeBoard = useCallback(() => {
    window.location.hash = '#/'
  }, [])

  const isEgg = pet?.stage === 'egg'
  const controlsEnabled = sheet !== 'chat' && !menuOpen

  const fade = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.3, ease: [0.23, 1, 0.32, 1] as const } }
  const showHud = !!pet && !isEgg
  // Right after hatch the bot asks about its owner once (null = not asked yet).
  // While live, the bot asks by voice instead; the typed card is the fallback.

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
          feast={feast}
          onArrive={arrivedAt}
          onZoneChange={onZoneChange}
          onInteract={onInteract}
          onPickup={(k: PickupKind) => void onPickup(k)}
          onExert={(e) => void onExert(e)}
          onPoke={() => setEmote({ kind: 'jump', at: Date.now() })}
          controlsEnabled={controlsEnabled}
          intro={intro}
          onAssetsReady={() => setAssets(true)}
          onIntroDone={finishIntro}
          className="size-full"
        />
      </div>
      {intro !== 'done' && (
        <Intro
          ready={assets && !!pet}
          onStart={() => {
            setIntro('swoop')
            // The start click is the user gesture that lets the browser ask for mic + camera: talk from the first second.
            if (pet && pet.stage !== 'egg' && !liveActive) void live.start({ camera: true })
          }}
        >
          {/* Before entering the world: hatch and talk right here on the island. */}
          {pet && isEgg && (
            <HatchCard
              island
              onHatched={(p) => {
                setPet(p)
                setEmote({ kind: 'hatch', at: Date.now() })
                void live.start({ camera: true })
              }}
            />
          )}
          {pet && !isEgg && (
            <IslandTalk status={live.status} name={pet.name} onTalk={() => void live.start({ camera: true })} onEnd={() => live.stop()} />
          )}
        </Intro>
      )}

      <div
        className="hud pointer-events-none fixed inset-0 z-10 transition-opacity duration-300"
        style={intro === 'done' ? undefined : { opacity: 0, visibility: 'hidden' }}
      >
        {/* top-left: who + how they're doing. Top-right: the one menu. */}
        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 md:p-6">
          {showHud && pet ? (
            <StatsCluster pet={pet} infoOpen={sheet === 'info'} onInfo={() => setSheet(sheet === 'info' ? null : 'info')} />
          ) : (
            <span className="hud-panel font-display inline-flex min-h-11 items-center gap-2 !rounded-full px-4 text-[26px] leading-none">
              <LogoMark />
              {BRAND}
            </span>
          )}
          <Menu open={menuOpen} setOpen={setMenuOpen} user={user} canSkip={showHud} setPet={setPet} onLogout={onLogout} />
        </div>

        {showHud && pet && liveActive && (
          <div className="absolute top-[max(17%,150px)] left-1/2 w-[min(460px,calc(100vw-24px))] -translate-x-1/2">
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
            <div className="hud-panel pointer-events-auto p-5">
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
                  // Straight into a voice chat: the new bot greets you and asks about you.
                  void live.start({ camera: true })
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* bottom: a status chip while the bot drives itself, and the one action dock */}
        {showHud && pet && (
          <motion.div key="hud-bottom" {...fade} transition={{ ...fade.transition, delay: 0.25 }}>
            {heading && (
              <div className="absolute inset-x-0 bottom-6 flex justify-center px-3">
                <HintPill>Heading to the {ZONE_LABEL[heading]}…</HintPill>
              </div>
            )}
            <div className="absolute right-3 bottom-3 md:right-6 md:bottom-6" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
              <TalkDock
                live={live}
                petName={pet.name}
                videoRef={videoRefCb}
                onGoLive={goLive}
                chatOpen={sheet === 'chat'}
                onChat={() => {
                  // The bot opens the chat by asking about you until it knows something.
                  if (sheet !== 'chat' && chat.length === 0 && !pet.about) setChat([{ id: -1, who: 'pet', text: CHAT_OPENER }])
                  setSheet(sheet === 'chat' ? null : 'chat')
                }}
              />
            </div>
          </motion.div>
        )}
        {showHud && shake.supported && shake.needsPermission && (
          <button
            type="button"
            className="btn btn-ghost btn-float pointer-events-auto absolute right-3 bottom-[88px] !min-h-10 !text-[22px] md:hidden"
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
            <InfoBody pet={pet} onPet={setPet} />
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
      <rect x="3" y="6" width="18" height="14" rx="4" fill="#fdf6ef" />
      <rect x="11" y="1.5" width="2" height="5" rx="1" fill="#fdf6ef" />
      <circle cx="12" cy="2" r="1.6" fill="#ff9b5c" />
      <circle cx="8.5" cy="12.5" r="2" fill="#1c1328" />
      <circle cx="15.5" cy="12.5" r="2" fill="#1c1328" />
    </svg>
  )
}

function StatsCluster({ pet, infoOpen, onInfo }: { pet: PetView; infoOpen: boolean; onInfo: () => void }) {
  return (
    <section aria-label={`${pet.name}'s stats`} className="hud-panel pointer-events-auto w-[376px] max-w-[calc(100vw-80px)] px-3 pt-2 pb-3.5">
      <button
        type="button"
        onClick={onInfo}
        aria-expanded={infoOpen}
        title={pet.personality.line}
        className="flex w-full items-center gap-2 rounded-[12px] px-2 py-1.5 text-left transition-[transform,background-color] duration-150 hover:bg-panel-3 active:scale-[0.98]"
      >
        <span className="font-display min-w-0 flex-1 truncate text-[34px] leading-none">{pet.name}</span>
        <span className="eyebrow shrink-0">
          {STAGE_LABEL[pet.stage]} · <span className="tnum">{age(pet.ageHours)}</span>
        </span>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 text-muted transition-transform duration-150 ${infoOpen ? 'rotate-180' : ''}`}>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="sr-only">, bot info and diet</span>
      </button>
      <div className="mt-1 px-2">
        <StatMeters stats={pet.stats} />
      </div>
    </section>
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
                  className="absolute -top-2.5 -right-2.5 grid size-7 place-items-center rounded-full bg-[#2a1a33] text-[#fff8f0] shadow-md"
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
    <p role="status" className="hint-chip font-display max-w-[min(620px,100%)] px-5 py-1.5 text-center text-[26px] leading-tight">
      {children}
    </p>
  )
}

function InfoBody({ pet, onPet }: { pet: PetView; onPet: (p: PetView) => void }) {
  return (
    <div className="flex flex-col gap-7">
      <section>
        <p className="eyebrow">Personality</p>
        <p className="font-display mt-1 text-[36px] leading-none text-white">{pet.personality.archetype}</p>
        <p className="mt-1.5 text-[15px] text-muted">{pet.personality.line}</p>
      </section>
      <section>
        <AboutForm pet={pet} mode="edit" onSaved={onPet} />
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
        className="btn btn-ghost btn-float !min-h-11 !px-4"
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
                <p className="mt-1 text-[13px] text-dim">See how stats drop while you're away.</p>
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
                  <button type="button" className="btn btn-ghost !min-h-11 !px-4" onClick={skip} disabled={pending} aria-busy={pending}>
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

/** Talk to the bot on the opening island, before entering the world. Hand-lettered to match the start label. */
function IslandTalk({ status, name, onTalk, onEnd }: { status: string; name: string; onTalk: () => void; onEnd: () => void }) {
  if (status === 'live' || status === 'connecting') {
    return (
      <div className="flex items-center gap-4" role="status">
        <span className="font-display flex items-center gap-2 text-[26px] text-white">
          <span className="size-2.5 animate-pulse rounded-full bg-[#ff7a5c]" aria-hidden="true" />
          {status === 'live' ? `${name} is listening` : `Waking ${name} up…`}
        </span>
        <button type="button" onClick={onEnd} className="font-display text-[24px] text-white/70 underline decoration-white/30 underline-offset-4 hover:text-white">
          stop
        </button>
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={onTalk}
      className="font-display flex min-h-12 items-center gap-2.5 rounded-full border-2 border-white px-6 text-[28px] leading-none text-white transition-colors hover:bg-white hover:text-[#1c1030] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#ffb27a] active:scale-[0.97]"
    >
      <svg width="18" height="22" viewBox="0 0 18 22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
        <rect x="5" y="1.5" width="8" height="12" rx="4" />
        <path d="M1.5 10.5a7.5 7.5 0 0015 0M9 18v3" />
      </svg>
      {status === 'error' ? `Try talking to ${name} again` : `Talk to ${name} first`}
    </button>
  )
}

