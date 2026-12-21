import type { CSSProperties } from 'react'
import { useNow } from '../hooks.ts'
import { Icon } from '../icons.tsx'
import type { EntryRow } from '../../db/db.ts'
import { mmss } from '../format.ts'
import { clock, restLeft } from './text.ts'
import type { View } from './view.ts'

// The parts that count down. They keep their own clock, so a second passing
// redraws them and not the whole workout.

/** Everyone in the workout: how far along they are, and their rest. */
export function PersonTabs(props: { views: View[]; active: View; onPick: (profileId: string) => void }) {
  const now = useNow(1000)
  return (
    <div className="ptabs" role="tablist">
      {props.views.map((v) => {
        const { entry, profile } = v.person
        const on = v === props.active
        const left = restLeft(entry, now)
        return (
          <button
            key={profile.id}
            type="button"
            role="tab"
            aria-selected={on}
            className={on ? 'ptab ptab-on' : 'ptab'}
            style={{ '--person': profile.color } as CSSProperties}
            onClick={() => props.onPick(profile.id)}
          >
            <span className="ptab-name">
              <span className="grow">{profile.name}</span>
              {left !== undefined && <RestRing left={left} total={entry.restSeconds} />}
            </span>
            <span className="ptab-bar" aria-hidden="true">
              <span style={{ width: `${v.progress.total ? (v.progress.done / v.progress.total) * 100 : 0}%` }} />
            </span>
            <span className="small muted num">
              {v.progress.done}/{v.progress.total}
              {left !== undefined && (left > 0 ? ` · ${mmss(left)}` : ' · ready')}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** The same with one person in it: no name needed, and their rest is right below. */
export function DayProgress({ view }: { view: View }) {
  const { done, total } = view.progress
  return (
    <div className="day-progress" style={{ '--person': view.person.profile.color } as CSSProperties}>
      <span className="row">
        <strong className="grow">{view.dayName}</strong>
        <span className="small muted num">
          {done}/{total}
        </span>
      </span>
      <span className="ptab-bar" aria-hidden="true">
        <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </span>
    </div>
  )
}

export function RestBar(props: { entry: EntryRow; onChange: (endsAt: number | undefined, seconds: number | undefined) => void }) {
  const { restEndsAt, restSeconds: total } = props.entry
  const now = useNow(1000, restEndsAt !== undefined)
  if (restEndsAt === undefined) return null
  const left = restLeft(props.entry, now) ?? 0
  if (left === 0) {
    return (
      <button type="button" className="restbar restbar-ready" onClick={() => props.onChange(undefined, undefined)}>
        <Icon name="check" size="1.5rem" />
        <strong className="grow">Rest's up. Go.</strong>
        <span className="small">Dismiss</span>
      </button>
    )
  }
  const pct = total ? Math.min(100, (left / total) * 100) : 0
  return (
    <div className="restbar" style={{ '--rest-left': `${pct}%` } as CSSProperties}>
      <span className="grow stack">
        <strong className="rest-time num">{mmss(left)}</strong>
        <span className="muted small">Rest, until {clock(restEndsAt)}</span>
      </span>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => props.onChange(restEndsAt - 30_000, total)}>
        −30
      </button>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => props.onChange(restEndsAt + 30_000, total)}>
        +30
      </button>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => props.onChange(undefined, undefined)}>
        Skip
      </button>
    </div>
  )
}

/** A person's rest as a ring that empties; full and green once it's up. */
function RestRing({ left, total }: { left: number; total?: number }) {
  const r = 7
  const length = 2 * Math.PI * r
  const share = left > 0 && total ? Math.min(1, left / total) : 0
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" className={left > 0 ? 'rest-ring' : 'rest-ring rest-ring-ready'} aria-hidden="true">
      <circle cx="9" cy="9" r={r} className="rest-ring-track" />
      <circle
        cx="9"
        cy="9"
        r={r}
        className="rest-ring-left"
        strokeDasharray={length}
        strokeDashoffset={left > 0 ? length * (1 - share) : 0}
        transform="rotate(-90 9 9)"
      />
    </svg>
  )
}
