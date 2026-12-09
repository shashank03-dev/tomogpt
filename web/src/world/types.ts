import type { MutableRefObject } from 'react'
import type { Emote, LeaderboardRow, PetView, PickupKind, ZoneId } from '@shared/types'
export type { PickupKind, ZoneId }

export const ZONE_LABEL: Record<ZoneId, string> = {
  snack: 'Snack heap',
  charge: 'Charging dock',
  play: 'Play pad',
  live: 'Live screen',
  leaderboard: 'Hall of bots',
}

export interface WorldProps {
  /** landing: slow cinematic camera over the yard, no controls. play: the user drives the bot. */
  mode: 'landing' | 'play'
  /** null while loading. In landing mode a null pet shows a generic idle bot. stage 'egg' = egg in the yard, no driving. */
  pet: PetView | null
  /** Play once each time `at` changes. */
  emote: { kind: Emote; at: number; color?: string } | null
  /** 0..1 loudness of the pet's voice, read every frame. */
  levelRef?: MutableRefObject<number>
  /** User's mic is open. */
  listening?: boolean
  /** Top bots, shown as small statues at the Hall of bots. */
  leaderboard?: LeaderboardRow[]
  /** Live camera element. When set and playing, the Live screen billboard shows it as a video texture. */
  videoEl?: HTMLVideoElement | null
  /** Ask the bot to drive itself to a zone (e.g. HUD button pressed). Acts once each time `at` changes. */
  travel?: { zone: ZoneId; at: number } | null
  /** The bot arrived at the zone requested by `travel`. */
  onArrive?: (zone: ZoneId) => void
  /** The zone the bot is standing at changed (null = none). */
  onZoneChange?: (zone: ZoneId | null) => void
  /** User asked to use the current zone: pressed E / Enter, or clicked the zone's floating prompt or the zone object. */
  onInteract?: (zone: ZoneId) => void
  /** User clicked/tapped the bot itself. */
  onPoke?: () => void
  /** The bot drove over a glowing scrap pickup (the World spawns and respawns them itself). */
  onPickup?: (kind: PickupKind) => void
  /** Every few seconds while the bot moves: world units driven, of which boosted, and jumps. Drains belly and battery. */
  onExert?: (e: { distance: number; boost: number; jumps: number }) => void
  /** Turn off keyboard driving while the user types in an overlay input. */
  controlsEnabled?: boolean
  /**
   * Opening intro (see ui/Intro.tsx). waiting: close diorama view, only the bot on its island, no driving.
   * swoop: camera flies into the follow view and the world pops in. done / undefined: normal world.
   */
  intro?: 'waiting' | 'swoop' | 'done'
  /** The swoop finished (or was skipped for reduced motion). Set `intro` to 'done' here. */
  onIntroDone?: () => void
  /** The world's own assets (font, letters, models) are in. Fires once. */
  onAssetsReady?: () => void
  /**
   * Feeding cut-scene. Plays once each time `at` changes: the item drops from the sky near the bot, the camera
   * moves in, the bot rolls to it and eats it (verdict picks the eat or yuck emote). Any key or click skips it.
   */
  feast?: FeastEvent | null
  className?: string
}

export interface FeastEvent {
  item: string
  /** food | metal | paper | electronics | cloth | plastic | glass | other: picks the dropped object's shape. */
  category: string
  color: string
  verdict: 'yum' | 'yuck'
  at: number
}
