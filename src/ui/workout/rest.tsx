import type { CSSProperties } from 'react'
import { useNow } from '../hooks.ts'
import { Icon } from '../icons.tsx'
import type { EntryRow } from '../../db/db.ts'
import { mmss } from '../format.ts'
import { clock, restLeft, shiftRest } from './text.ts'
import type { View } from './view.ts'

// The parts that count down. They keep their own clock, so a second passing
// redraws them and not the whole workout.

/** Someone in the workout, on this phone or their own. */
export interface PersonTab {
  id: string
  name: string
  color: string
  /** Undefined until their phone has said. */
  progress?: { done: number; total: number }
  restEndsAt?: number
  restSeconds?: number
  /** It's their go on the bar. */
  up?: boolean
  finished?: boolean
}

export const tabOf = (view: View): PersonTab => {
  const { profile, entry } = view.person
  return {
    id: profile.id,
    name: profile.name,
    color: profile.color,
    progress: view.progress,
    restEndsAt: entry.restEndsAt,
    restSeconds: entry.restSeconds,
  }
}

/** Everyone in the workout: how far along they are, and their rest. */
export function PersonTabs(props: {
  tabs: PersonTab[]
  active: string
  onPick: (id: string) => void
  /** Others training by themselves, to train together with. Up here, since the rest of the page is scrolled to the next set. */
  join?: { name: string; color: string; onTap: () => void }
}) {
  const now = useNow(1000)
  return (
    <div className="ptabs" role="tablist">
      {props.tabs.map((tab) => {
        const { progress } = tab
        const on = tab.id === props.active
        const left = tab.finished ? undefined : restLeft(tab, now)
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={on}
            className={on ? 'ptab ptab-on' : 'ptab'}
            style={{ '--person': tab.color } as CSSProperties}
            onClick={() => props.onPick(tab.id)}
          >
            <span className="ptab-name">
              <span className="grow">{tab.name}</span>
              {tab.up && <span className="badge ptab-up">up</span>}
              {left !== undefined && <RestRing left={left} total={tab.restSeconds} />}
            </span>
            <span className="ptab-bar" aria-hidden="true">
              <span style={{ width: `${progress?.total ? (progress.done / progress.total) * 100 : 0}%` }} />
            </span>
            <span className="small muted num">
              {tab.finished ? 'done' : progress ? `${progress.done}/${progress.total}` : 'training'}
              {left !== undefined && (left > 0 ? ` · ${mmss(left)}` : ' · ready')}
            </span>
          </button>
        )
      })}
      {props.join && (
        <button type="button" className="ptab ptab-join" style={{ '--person': props.join.color } as CSSProperties} onClick={props.join.onTap}>
          <span className="ptab-name">{props.join.name}</span>
          <span className="small">Train together</span>
        </button>
      )}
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
  const shift = (by: number) => {
    const { endsAt, seconds } = shiftRest(props.entry, by, Date.now())
    props.onChange(endsAt, seconds)
  }
  return (
    <div className="restbar" style={{ '--rest-left': `${pct}%` } as CSSProperties}>
      <span className="grow stack">
        <strong className="rest-time num">{mmss(left)}</strong>
        <span className="muted small">Rest, until {clock(restEndsAt)}</span>
      </span>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => shift(-30)}>
        −30
      </button>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => shift(30)}>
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
