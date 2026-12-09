import type { LeaderboardRow } from '@shared/types'
import { ErrorBox, SLOT_LABEL, STAGE_LABEL, Swatch } from './common'
import type { BoardState } from './useLeaderboard'

export default function LeaderboardPanel({
  state,
  onRetry,
  me,
}: {
  state: BoardState
  onRetry: () => void
  me: string | null
}) {
  return (
    <div>
      <h3 className="font-display text-[26px] leading-tight font-extrabold text-balance">Happiest bots in the yard</h3>
      <p className="mt-1 text-[14px] text-muted">Ranked by mood. Feed them well, play with them, keep them charged.</p>
      <div className="mt-5">
        {state.kind === 'loading' && (
          <ul className="flex flex-col gap-2" aria-busy="true" aria-label="Loading leaderboard">
            {[0, 1, 2, 3, 4].map((i) => (
              <li key={i} className="skeleton h-[68px]" />
            ))}
          </ul>
        )}
        {state.kind === 'error' && <ErrorBox title="Couldn't load the leaderboard" message={state.message} onRetry={onRetry} />}
        {state.kind === 'ok' && state.rows.length === 0 && (
          <p className="rounded-2xl border border-dashed border-line-strong px-4 py-10 text-center text-muted">
            No bots have hatched yet. Be the first one on the board.
          </p>
        )}
        {state.kind === 'ok' && state.rows.length > 0 && (
          <ol className="-mx-5 divide-y divide-line border-y border-line">
            {state.rows.map((r) => (
              <Row key={`${r.rank}-${r.owner}`} row={r} mine={me === r.owner} />
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}

function Row({ row, mine }: { row: LeaderboardRow; mine: boolean }) {
  const mood = Math.max(0, Math.min(100, row.mood))
  const top = row.rank <= 3
  return (
    <li className={`grid grid-cols-[32px_minmax(0,1fr)_72px] items-center gap-x-3 gap-y-1 px-5 py-3 ${mine ? 'bg-orange/8' : ''}`}>
      <span className={`row-span-2 font-mono text-[15px] font-semibold tnum ${top ? 'text-orange' : 'text-muted'}`}>
        {String(row.rank).padStart(2, '0')}
      </span>
      <p className="truncate font-semibold">
        {row.name}
        <span className="font-normal text-muted"> · @{row.owner}</span>
        {mine && <span className="ml-2 font-mono text-[11px] tracking-[0.06em] text-orange uppercase">you</span>}
      </p>
      <div className="row-span-2 flex flex-col items-end gap-1">
        <span className="font-mono text-[13px] text-pink tnum">{Math.round(mood)}</span>
        <div className="meter-track w-full" role="meter" aria-label="Mood" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(mood)}>
          <div className="meter-fill" style={{ transform: `scaleX(${mood / 100})`, background: 'var(--color-pink)' }} />
        </div>
      </div>
      <div className="col-start-2 flex min-w-0 items-center gap-2 text-[13px]">
        <span className="shrink-0 text-dim">{STAGE_LABEL[row.stage] ?? row.stage}</span>
        <span className="truncate text-ink">{row.archetype}</span>
        {row.parts.length > 0 && (
          <span className="flex shrink-0 gap-1" aria-label={`Parts: ${row.parts.map((p) => SLOT_LABEL[p.slot] ?? p.slot).join(', ')}`}>
            {row.parts.slice(0, 6).map((p) => (
              <span key={p.slot} title={`${SLOT_LABEL[p.slot] ?? p.slot}: ${p.lastItem}`}>
                <Swatch color={p.color} size={11} />
              </span>
            ))}
          </span>
        )}
      </div>
    </li>
  )
}
