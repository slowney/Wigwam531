import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { exerciseName } from '../../data/exercises.ts'
import { loadReview } from '../../db/review.ts'
import { REVIEW_WEEKS, type ReviewChange, type ReviewLift } from '../../engine/review.ts'
import { MUSCLE_LABELS } from '../../engine/types.ts'
import { BackLink } from '../components/forms.tsx'
import { formatDate, signed } from '../format.ts'
import { useLive } from '../hooks.ts'
import { useMe } from '../me.ts'
import { Tile, Tiles } from '../Tiles.tsx'

const VERDICT: Record<ReviewLift['verdict'], { word: string; look: string }> = {
  up: { word: 'Up', look: 'verdict verdict-up' },
  level: { word: 'Held', look: 'verdict' },
  down: { word: 'Down', look: 'verdict verdict-down' },
  stalled: { word: 'Stalled', look: 'verdict verdict-down' },
  new: { word: 'First one', look: 'verdict' },
  skipped: { word: 'Not done', look: 'verdict' },
}

/** What went up, what stalled and what to change, for a finished cycle. */
export function CycleReview() {
  const me = useMe()
  const [back, setBack] = useState(0)
  const data = useLive(async () => ({ page: await loadReview(me.id, back) }), [me.id, back])
  if (!data) return null
  const { page } = data
  if (!page) {
    return (
      <>
        <BackLink to="/progress" label="Progress" />
        <h1>Cycle review</h1>
        <p className="muted">
          The first one comes after a whole 5/3/1 cycle, or {REVIEW_WEEKS} finished weeks on any other program.
        </p>
      </>
    )
  }
  const { review } = page
  const { weeks } = review
  const since = page.cycle ? 'the last cycle' : `the ${REVIEW_WEEKS} weeks before`
  return (
    <>
      <BackLink to="/progress" label="Progress" />
      <h1>{page.cycle ? 'Cycle review' : `${REVIEW_WEEKS}-week review`}</h1>
      <div className="pager">
        <button type="button" className="btn btn-quiet step" aria-label="Earlier" disabled={back >= page.count - 1} onClick={() => setBack(back + 1)}>
          ‹
        </button>
        <span className="grow stack center">
          <strong>
            {weeks.from === weeks.to ? `Week ${weeks.from}` : `Weeks ${weeks.from}–${weeks.to}`}
          </strong>
          <span className="muted small">
            {formatDate(weeks.startedAt)} to {formatDate(weeks.endedAt)}
          </span>
        </span>
        <button type="button" className="btn btn-quiet step" aria-label="Later" disabled={back === 0} onClick={() => setBack(back - 1)}>
          ›
        </button>
      </div>

      <Tiles>
        <Tile value={`${review.daysDone}/${review.daysPlanned}`} label="days done" />
        <Tile value={page.prs} label={page.prs === 1 ? 'PR' : 'PRs'} />
        <Tile
          value={review.tonnage >= 100_000 ? `${Math.round(review.tonnage / 1000)}k` : Math.round(review.tonnage).toLocaleString()}
          label="lb moved"
          change={review.tonnageChange !== undefined ? { by: review.tonnageChange, since } : undefined}
        />
      </Tiles>

      <section className="card">
        <h2>Lifts</h2>
        {review.lifts.map((l) => (
          <div key={l.exerciseId} className="cond-row">
            <span className="grow stack">
              <strong>{exerciseName(l.exerciseId)}</strong>
              <span className="muted small">
                {l.best ? (
                  <>
                    e1RM <span className="num">{Math.round(l.best.e1rm)}</span>
                    {l.before !== undefined && ` (${signed(l.best.e1rm - l.before)})`} from{' '}
                    <span className="num">
                      {l.best.weight} × {l.best.reps}
                    </span>
                  </>
                ) : (
                  'Nothing logged'
                )}
              </span>
              <span className="muted small">
                <TmMove lift={l} pending={page.pending} />
                {l.missed > 0 && ` · ${l.missed} + ${l.missed === 1 ? 'set' : 'sets'} short`}
              </span>
            </span>
            <span className={VERDICT[l.verdict].look}>{VERDICT[l.verdict].word}</span>
          </div>
        ))}
        <p className="muted small">Best e1RM of these weeks against {since}.</p>
      </section>

      <section className="card">
        <h2>What to change</h2>
        {review.changes.length === 0 ? (
          <p className="no-margin">Nothing. Keep going.</p>
        ) : (
          <ul className="review-changes">
            {review.changes.map((c) => (
              <li key={c.kind === 'reset' ? c.exerciseId : c.kind}>{changeText(c, page.pending)}</li>
            ))}
          </ul>
        )}
      </section>

      {(page.conditioning.sessions > 0 || review.rating !== undefined) && (
        <p className="muted small">
          {[
            ...(page.conditioning.sessions > 0
              ? [`Conditioning: ${page.conditioning.sessions} ${page.conditioning.sessions === 1 ? 'session' : 'sessions'}, ${page.conditioning.minutes} min`]
              : []),
            ...(review.rating !== undefined ? [`Workouts rated ${review.rating.toFixed(1)} out of 5`] : []),
          ].join(' · ')}
        </p>
      )}
    </>
  )
}

function TmMove({ lift, pending }: { lift: ReviewLift; pending: boolean }) {
  const { tmFrom, tmTo } = lift
  if (tmTo === undefined) return <>No TM</>
  if (tmFrom === undefined || tmFrom === tmTo) return <>TM {tmTo}</>
  return (
    <>
      TM {tmFrom} → {tmTo}
      {pending && ' at Start Week'}
    </>
  )
}

function changeText(c: ReviewChange, pending: boolean): ReactNode {
  switch (c.kind) {
    case 'reset':
      return (
        <>
          <strong>{exerciseName(c.exerciseId)}</strong> hasn't moved, and nor has its TM. Dropping it to {c.tm} and building back
          up usually gets it going. <Link to={pending ? '/start-week' : '/profile'}>{pending ? 'Start Week' : 'Change the TM'}</Link>
        </>
      )
    case 'days':
      return (
        <>
          {c.done} of {c.planned} days got done. A program with fewer days might fit better than one with skipped ones.{' '}
          <Link to="/profile/program">Edit the program</Link>
        </>
      )
    case 'muscles':
      return (
        <>
          Well under target most weeks: {c.muscles.map((m) => MUSCLE_LABELS[m].toLowerCase()).join(', ')}. A focus puts more of
          them in the suggestions. <Link to="/profile">Add a focus</Link>
        </>
      )
    case 'ratings':
      return <>Workouts averaged {c.average.toFixed(1)} stars. A deload next, or fewer accessories, may be worth it.</>
  }
}
