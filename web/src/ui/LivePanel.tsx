import type { RefCallback } from 'react'
import type { useLive } from '../live/useLive'

type Live = ReturnType<typeof useLive>

/**
 * The one action dock, bottom-right. Idle: Go live (voice + camera) with typed chat attached.
 * Live: mirrored camera preview, mic/camera switches, a usage tip, privacy note and End.
 * The <video> stays mounted in every state so the World billboard can keep using the same element.
 */
export default function TalkDock({
  live,
  petName,
  videoRef,
  onGoLive,
  chatOpen,
  onChat,
}: {
  live: Live
  petName: string
  videoRef: RefCallback<HTMLVideoElement>
  onGoLive: () => void
  chatOpen: boolean
  onChat: () => void
}) {
  const { status, error, micOn, cameraOn, cameraError } = live
  const isLive = status === 'live'
  const active = status === 'live' || status === 'connecting'

  return (
    <section aria-label={`Talk to ${petName}`} className={`hud-panel pointer-events-auto overflow-hidden ${active ? 'w-[320px]' : ''}`}>
      {active && (
        <div className="flex items-center justify-between gap-3 border-b border-line py-2 pr-2 pl-4">
          <div className="flex items-center gap-2.5">
            {isLive ? <span className="rec-dot" aria-hidden="true" /> : <span className="spinner" aria-hidden="true" />}
            <h2 className="eyebrow !text-ink">{isLive ? 'Live now' : `Waking ${petName} up`}</h2>
          </div>
          <button type="button" className="btn btn-ghost !min-h-10 !px-4 text-[14px]" onClick={() => live.stop()}>
            End
          </button>
        </div>
      )}

      <div className={active ? 'p-3' : 'hidden'}>
        <div className="grid grid-cols-[96px_1fr] items-start gap-3">
          <div className="relative aspect-[3/4] overflow-hidden rounded-lg border border-line bg-[#0d0716]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`size-full -scale-x-100 object-cover ${cameraOn && !cameraError ? '' : 'invisible'}`}
            />
            {(!cameraOn || cameraError) && (
              <div className="absolute inset-0 grid place-items-center p-1.5 text-center text-[12px] leading-snug text-ink/80">
                {cameraError ? 'No camera' : 'Camera off'}
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <SensorToggle label="Mic" on={micOn} disabled={!isLive} onToggle={() => live.setMicOn(!micOn)} />
            <SensorToggle label="Camera" on={cameraOn} disabled={!isLive} onToggle={() => live.setCameraOn(!cameraOn)} />
            {cameraError && <p className="text-[12px] leading-snug text-danger">{cameraError}</p>}
          </div>
        </div>
        <p className="mt-3 text-[13px] leading-snug text-muted">
          Hold junk up to the camera and ask “Want to eat this?” Or say “Go charge yourself.”
        </p>
        <p className="mt-2 flex gap-2 text-[12px] leading-snug text-dim">
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" className="mt-px shrink-0">
            <path d="M8 1l6 2.5v4C14 11 11.5 14 8 15 4.5 14 2 11 2 7.5v-4z" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          Frames and audio go to Gemini through our server for this moment only. Nothing is saved.
        </p>
      </div>

      {!active && (
        <div className="p-1.5">
          {status === 'error' && (
            <p role="alert" className="max-w-[220px] px-2.5 pt-1.5 pb-2 text-[13px] leading-snug text-danger">
              {error || 'Live session dropped.'} Check mic and camera permissions.
            </p>
          )}
          <div className="flex gap-1.5">
            <button
              type="button"
              className="btn btn-primary !min-h-12 !px-5 text-[16px]"
              onClick={onGoLive}
              title={`Talk to ${petName} and show it real junk on camera`}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <rect x="1" y="4" width="10" height="8" rx="2" fill="currentColor" />
                <path d="M11.5 7l3.5-2v6l-3.5-2z" fill="currentColor" />
              </svg>
              {status === 'error' ? 'Try again' : 'Go live'}
            </button>
            <button
              type="button"
              className={`btn !min-h-12 !w-12 !px-0 btn-ghost ${chatOpen ? '!border-ink !bg-panel-3' : ''}`}
              onClick={onChat}
              aria-pressed={chatOpen}
              aria-label={`Type to ${petName}`}
              title={`Type to ${petName}`}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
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
        on ? 'border-warn/50 bg-warn/15 text-ink' : 'btn-ghost !text-muted'
      }`}
    >
      {on ? <span className="rec-dot" aria-hidden="true" /> : <span className="size-2 rounded-full border border-dim" aria-hidden="true" />}
      {label} {on ? 'on' : 'off'}
    </button>
  )
}
