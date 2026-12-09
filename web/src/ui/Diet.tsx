import type { ReactNode } from 'react'
import type { Meal, Part } from '@shared/types'
import { categoryCount, relTime, SectionHead, SLOT_LABEL, Swatch } from './common'

export function BuiltFrom({ parts }: { parts: Part[] }) {
  const sorted = [...parts].sort((a, b) => b.count - a.count)
  return (
    <section aria-labelledby="built-h">
      <SectionHead id="built-h" label="Built from" right={<span className="font-mono text-[12px] text-dim tnum">{parts.length}/8 parts</span>} />
      {sorted.length === 0 ? (
        <EmptyNote>It's only eaten air. Go live and show it something.</EmptyNote>
      ) : (
        <ul className="divide-y divide-line">
          {sorted.map((p) => (
            <li key={p.slot} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <Swatch color={p.color} size={20} />
              <div className="min-w-0 flex-1">
                <p className="text-[14px]">
                  <span className="font-semibold">{SLOT_LABEL[p.slot] ?? p.slot}</span>
                  <span className="text-muted"> · {categoryCount(p.category, p.count)}</span>
                </p>
                <p className="truncate text-[13px] text-dim">last: {p.lastItem}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function MealsLog({ meals, total }: { meals: Meal[]; total: number }) {
  return (
    <section aria-labelledby="meals-h">
      <SectionHead id="meals-h" label="Recent meals" right={<span className="font-mono text-[12px] text-dim tnum">{total} total</span>} />
      {meals.length === 0 ? (
        <EmptyNote>No meals yet. The first thing it eats shows up here.</EmptyNote>
      ) : (
        <ul className="flex flex-col gap-2">
          {meals.map((m) => (
            <li key={m.id} className="flex items-center gap-3 text-[14px]">
              <span
                className={`w-11 shrink-0 rounded-md py-0.5 text-center font-mono text-[11px] font-semibold tracking-[0.06em] uppercase ${
                  m.verdict === 'yum' ? 'bg-ok/15 text-ok' : 'bg-danger/12 text-danger'
                }`}
              >
                {m.verdict}
              </span>
              <Swatch color={m.color} />
              <span className="min-w-0 flex-1 truncate">{m.item}</span>
              <time dateTime={m.at} className="shrink-0 text-[12px] text-dim tnum">
                {relTime(m.at)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-[14px] text-muted">
      {children}
    </p>
  )
}
