import { shortName } from '../../data/exercises.ts'
import { loadMilestones } from '../../db/milestones.ts'
import { platesASide, type Milestone, type NextMilestone } from '../../engine/milestones.ts'
import { formatDate } from '../format.ts'
import { useLive } from '../hooks.ts'

/** "Squat 315", "900 lb total", "8 finished weeks in a row". */
export function milestoneTitle(m: Pick<Milestone, 'kind' | 'value' | 'exerciseId'>): string {
  switch (m.kind) {
    case 'plates':
      return `${shortName(m.exerciseId!)} ${m.value}`
    case 'total':
      return `${m.value.toLocaleString()} lb total`
    case 'streak':
      return `${m.value} finished weeks in a row`
  }
}

/** What's behind the number, when it needs saying. */
export function milestoneDetail(m: Pick<Milestone, 'kind' | 'value'>): string | undefined {
  if (m.kind === 'total') return 'squat, bench and deadlift e1RMs'
  if (m.kind !== 'plates') return undefined
  const plates = platesASide(m.value)
  return plates === undefined ? undefined : `${plates} ${plates === 1 ? 'plate' : 'plates'} a side`
}

function toGo(n: NextMilestone): string {
  const left = Math.ceil(n.value - n.have)
  return n.kind === 'streak' ? `${left} ${left === 1 ? 'week' : 'weeks'} to go` : `${left} lb to go`
}

const NEXT_SHOWN = 3
const RECENT_SHOWN = 3

/** Progress: the closest ones, and the ones already reached. */
export function MilestonesCard({ profileId }: { profileId: string }) {
  const data = useLive(() => loadMilestones(profileId), [profileId])
  if (!data || data.next.length + data.reached.length === 0) return null
  const reached = [...data.reached].reverse()
  const row = (m: Milestone) => (
    <li key={`${m.kind}${m.exerciseId ?? ''}${m.value}${m.at}`} className="row">
      <span className="grow stack">
        <span>{milestoneTitle(m)}</span>
        {milestoneDetail(m) && <span className="muted small">{milestoneDetail(m)}</span>}
      </span>
      <span className="muted small">{formatDate(m.at)}</span>
    </li>
  )
  return (
    <section className="card">
      <h2>Milestones</h2>
      {data.streak > 0 && (
        <p className="muted small no-margin">
          {data.streak} finished {data.streak === 1 ? 'week' : 'weeks'} in a row. A skipped day pauses it, and deloads count.
        </p>
      )}
      <span className="label section-label">Next</span>
      <ul className="list">
        {data.next.slice(0, NEXT_SHOWN).map((n) => (
          <li key={`${n.kind}${n.exerciseId ?? ''}`} className="row">
            <span className="grow stack">
              <span>{milestoneTitle(n)}</span>
              {milestoneDetail(n) && <span className="muted small">{milestoneDetail(n)}</span>}
            </span>
            <span className="muted small">{toGo(n)}</span>
          </li>
        ))}
      </ul>
      {reached.length > 0 && (
        <>
          <span className="label section-label">Reached</span>
          <ul className="list">{reached.slice(0, RECENT_SHOWN).map(row)}</ul>
          {reached.length > RECENT_SHOWN && (
            <details className="archived">
              <summary>Earlier ones ({reached.length - RECENT_SHOWN})</summary>
              <ul className="list">{reached.slice(RECENT_SHOWN).map(row)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}
