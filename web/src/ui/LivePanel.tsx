import type { RefCallback } from 'react'
import type { useLive } from '../live/useLive'

type Live = ReturnType<typeof useLive>

/**
 * Live session card. Idle: a Go live call to action. Active: sensor chips with toggles,
 * mirrored camera preview, privacy note and End. The <video> stays mounted so the
 * World billboard can keep using the same element.
 */
export default function LiveCard({
  live,
  petName,
  videoRef,
  onGoLive,
  compact,
}: {
  live: Live
  petName: string
  videoRef: RefCallback<HTMLVideoElement>
  onGoLive: () => void
  compact: boolean
}) {
  const { status, error, micOn, cameraOn, cameraError } = live
  const isLive = status === 'live'
  const active = status === 'live' || status === 'connecting'

  return (
    <section aria-labelledby="live-h" className="hud-panel pointer-events-auto overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line py-2 pr-2 pl-4">
        <div className="flex items-center gap-2.5">
          {isLive ? <span className="rec-dot" aria-hidden="true" /> : <span className="size-2 rounded-full bg-dim" aria-hidden="true" />}
          <h2 id="live-h" className="eyebrow !text-ink">
            {isLive ? 'Live now' : status === 'connecting' ? 'Connecting' : 'Live feeding'}
          </h2>
        </div>
        {active ? (
          <button type="button" className="btn btn-ghost !min-h-10 !px-4 text-[14px]" onClick={() => live.stop()}>
            End
          </button>
        ) : (
          <span className="h-10" aria-hidden="true" />
        )}
      </div>

      <div className={active ? 'p-3' : 'hidden'}>
        <div className={`grid items-start gap-3 ${compact ? 'grid-cols-[72px_1fr]' : 'grid-cols-[128px_1fr]'}`}>
          <div className="relative aspect-[3/4] overflow-hidden rounded-lg border border-line bg-[#0b0a08]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`size-full -scale-x-100 object-cover ${cameraOn && !cameraError ? '' : 'invisible'}`}
            />
            {(!cameraOn || cameraError) && (
              <div className="absolute inset-0 grid place-items-center p-1.5 text-center text-[12px] leading-snug text-muted">
                {cameraError ? 'No camera' : 'Camera off'}
              </div>
            )}
            {status === 'connecting' && (
              <div className="absolute inset-0 grid place-items-center bg-black/50">
                <span className="spinner" aria-hidden="true" />
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <SensorToggle label="Mic" on={micOn} disabled={!isLive} onToggle={() => live.setMicOn(!micOn)} />
            <SensorToggle label="Camera" on={cameraOn} disabled={!isLive} onToggle={() => live.setCameraOn(!cameraOn)} />
            {cameraError && <p className="text-[12px] leading-snug text-danger">{cameraError}</p>}
          </div>
        </div>
        <p className="mt-3 flex gap-2 text-[12px] leading-snug text-dim">
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" className="mt-px shrink-0">
            <path d="M8 1l6 2.5v4C14 11 11.5 14 8 15 4.5 14 2 11 2 7.5v-4z" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          Camera frames and audio go to Gemini through our server for this moment only. Nothing is recorded or saved.
        </p>
      </div>

      {!active && (
        <div className="p-4">
          {status === 'error' ? (
            <p role="alert" className="mb-3 text-[13px] leading-snug text-danger">
              {error || 'Live session dropped.'} Check mic and camera permissions.
            </p>
          ) : (
            !compact && (
              <p className="mb-3 text-[14px] leading-snug text-muted">
                Talk to {petName} and hold real junk up to your camera. It eats it and grows a part.
              </p>
            )
          )}
          <button type="button" className="btn btn-primary w-full" onClick={onGoLive}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="1" y="4" width="10" height="8" rx="2" fill="currentColor" />
              <path d="M11.5 7l3.5-2v6l-3.5-2z" fill="currentColor" />
            </svg>
            {status === 'error' ? 'Try again' : 'Go live'}
          </button>
        </div>
      )}
    </section>
  )
}

function SensorToggle({ label, on, disabled, onToggle }: { label: string; on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      className={`btn !min-h-11 !justify-start !gap-2 !rounded-full !px-3.5 text-[13px] ${
        on ? 'border-danger/40 bg-danger/12 text-ink' : 'btn-ghost !text-muted'
      }`}
    >
      {on ? <span className="rec-dot" aria-hidden="true" /> : <span className="size-2 rounded-full border border-dim" aria-hidden="true" />}
      {label} {on ? 'on' : 'off'}
    </button>
  )
}
