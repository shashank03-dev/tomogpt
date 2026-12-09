import type { Stats } from '@shared/types'
import { useAnimatedNumber } from './common'

const METERS = [
  { key: 'belly', label: 'Belly', color: '#f2a93b', low: 'Hungry' },
  { key: 'battery', label: 'Battery', color: '#3aa7d9', low: 'Low power' },
  { key: 'mood', label: 'Mood', color: '#e8608f', low: 'Lonely' },
] as const

export default function StatMeters({ stats }: { stats: Stats }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {METERS.map((m) => (
        <Meter key={m.key} label={m.label} color={m.color} low={m.low} value={stats[m.key]} />
      ))}
    </div>
  )
}

function Meter({ label, color, low, value }: { label: string; color: string; low: string; value: number }) {
  const v = Math.max(0, Math.min(100, value))
  const shown = useAnimatedNumber(v)
  const warn = v < 25
  return (
    <div className={warn ? 'meter-warn' : undefined}>
      <div className="mb-1.5 flex items-center justify-between gap-1.5">
        <span className="eyebrow flex items-center gap-1.5 !text-[20px] whitespace-nowrap">
          {warn && <span className="warn-dot size-1.5 rounded-full bg-danger" aria-hidden="true" />}
          <span className={warn ? 'text-danger' : undefined}>{warn ? low : label}</span>
        </span>
        <span className="text-[14px] font-extrabold tnum" style={{ color: warn ? 'var(--color-danger)' : undefined }}>
          {Math.round(shown)}
        </span>
      </div>
      <div
        className="meter-track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v)}
        aria-valuetext={`${Math.round(v)} of 100${warn ? `, ${low.toLowerCase()}` : ''}`}
      >
        <div
          className="meter-fill"
          style={{ transform: `scaleX(${v / 100})`, background: warn ? 'var(--color-warn)' : color }}
        />
      </div>
    </div>
  )
}
