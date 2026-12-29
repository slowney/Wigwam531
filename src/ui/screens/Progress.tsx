import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { exerciseName, findExercise, shortName } from '../../data/exercises.ts'
import type { ProfileRow, SetRow } from '../../db/db.ts'
import { loadPastWorkouts } from '../../db/history.ts'
import { loadTraining, type Training } from '../../db/progress.ts'
import { loadReviewBlocks } from '../../db/review.ts'
import {
  bests,
  dots,
  e1rmSeries,
  outsideWeeks,
  rangeStart,
  tmSteps,
  weeklyVolume,
  type Range,
} from '../../engine/metrics.ts'
import { MUSCLE_LABELS, MUSCLES, type Muscle, type MuscleTargets } from '../../engine/types.ts'
import { LineChart } from '../charts/LineChart.tsx'
import { MiniChart } from '../charts/MiniChart.tsx'
import { TargetBars, WeekColumns } from '../charts/VolumeCharts.tsx'
import { Calendar } from '../components/Calendar.tsx'
import { DemoButton } from '../components/DemoButton.tsx'
import { Segmented } from '../components/forms.tsx'
import { MilestonesCard } from '../components/Milestones.tsx'
import { ChallengeLink } from '../ChallengeSection.tsx'
import { formatDate, signed } from '../format.ts'
import { useLive } from '../hooks.ts'
import { useMe } from '../me.ts'
import { weightText } from '../workout/text.ts'

const RANGES: ReadonlyArray<{ value: Range; label: string }> = [
  { value: '3M', label: '3M' },
  { value: '6M', label: '6M' },
  { value: '1Y', label: '1Y' },
  { value: 'All', label: 'All' },
]

const lb = (n: number) => `${Math.round(n)}`
const SBD = ['squat', 'bench-press', 'deadlift']

export function Progress() {
  const me = useMe()
  const [params, setParams] = useSearchParams()
  const [range, setRange] = useState<Range>('6M')
  const training = useLive(() => loadTraining(me.id), [me.id])
  if (!training) return null
  // Read the clock once per render, so every chart shares the same "now".
  const now = Date.now()
  const mode = params.has('w') ? 'workouts' : 'charts'

  return (
    <>
      <h1>Progress</h1>
      <ChallengeLink profileId={me.id} />
      <div className="range-picker">
        <Segmented
          label="Show"
          value={mode}
          onChange={(next) => setParams(next === 'workouts' ? { w: '1' } : {}, { replace: true })}
          options={[
            { value: 'charts', label: 'Charts' },
            { value: 'workouts', label: 'Workouts' },
          ]}
        />
      </div>
      {mode === 'workouts' ? (
        <>
          <Calendar profileId={me.id} />
          <Workouts profileId={me.id} />
        </>
      ) : (
        <>
          <div className="range-picker">
            <Segmented label="Range" value={range} onChange={setRange} options={RANGES} />
          </div>
          <MainLifts training={training} from={rangeStart(range, now)} to={now} />
          <ReviewLink profileId={me.id} />
          <PrBoard training={training} />
          <MilestonesCard profileId={me.id} />
          <Volume sets={training.sets} weeks={training.weeks} targets={training.targets} />
          <Bodyweight entries={training.bodyweights} from={rangeStart(range, now)} to={now} />
          {training.profile.advanced && (
            <Advanced profile={training.profile} sets={training.sets} bodyweight={training.bodyweights[0]?.lb} />
          )}
        </>
      )}
      {import.meta.env.DEV && <DemoButton />}
    </>
  )
}

/** Each main lift at a glance: its latest e1RM, which way it's going, and the TM under it. */
function MainLifts({ training, from, to }: { training: Training; from: number; to: number }) {
  const { lifts, tmHistory } = training
  // Deload weeks are light on purpose, so they'd read as a drop.
  const sets = outsideWeeks(training.sets, training.deloads)
  const shown = lifts.map((id) => ({ id, series: e1rmSeries(sets, id, 'week'), steps: tmSteps(tmHistory, id) }))
  if (shown.length === 0) return null
  return (
    <>
      <div className="lift-tiles">
        {shown.map(({ id, series, steps }) => {
          const inRange = series.filter((p) => p.at >= from)
          const [first, last] = [inRange[0], inRange.at(-1)]
          const by = first && last ? Math.round(last.e1rm) - Math.round(first.e1rm) : 0
          return (
            <Link key={id} to={`/progress/${id}`} className="lift-tile">
              <span className="lift-tile-name">{shortName(id)}</span>
              <span className="tile-value">
                {last ? lb(last.e1rm) : '–'} <span className="tile-label">e1RM</span>
              </span>
              <MiniChart
                label={`${exerciseName(id)}: e1RM and TM over time`}
                e1rm={series.map((p) => ({ x: p.at, y: p.e1rm, key: p.setId }))}
                tm={steps.map((p, i) => ({ x: p.at, y: p.lb, key: `tm${i}` }))}
                from={from}
                to={to}
              />
              <span className={`tile-change${by > 0 ? ' tile-up' : by < 0 ? ' tile-down' : ''}`}>
                {!first || first === last ? 'Nothing to compare yet' : by ? `${signed(by)} lb since ${formatDate(first.at)}` : `Same as ${formatDate(first.at)}`}
              </span>
            </Link>
          )
        })}
      </div>
      <div className="chart-legend lift-legend">
        <span className="chart-key">
          <svg width="18" height="10" aria-hidden="true">
            <path d="M1,5H17" stroke="var(--chart-1)" strokeWidth="2" fill="none" />
          </svg>
          e1RM, best each week
        </span>
        <span className="chart-key">
          <svg width="18" height="10" aria-hidden="true">
            <path d="M1,8H9V2H17" stroke="var(--chart-2)" strokeWidth="2" fill="none" />
          </svg>
          TM
        </span>
      </div>
    </>
  )
}

/** The way into the last cycle's review, once there is one. */
function ReviewLink({ profileId }: { profileId: string }) {
  const blocks = useLive(() => loadReviewBlocks(profileId), [profileId])
  const last = blocks?.at(-1)
  if (!last) return null
  return (
    <ul className="list card">
      <li>
        <Link to="/review" className="list-row">
          <span className="grow stack">
            <strong>How the last weeks went</strong>
            <span className="muted small">
              Weeks {last[0]!.number}–{last.at(-1)!.number}: what went up, what stalled, what to change
            </span>
          </span>
          <span className="chev">›</span>
        </Link>
      </li>
    </ul>
  )
}

/** "heaviest 225 × 3", or "best set BW × 12" for something never done with weight. */
function bestSetText(set: { weight: number; reps: number }, exerciseId: string): string {
  const exercise = findExercise(exerciseId)
  const seconds = exercise?.unit === 'seconds' ? ' s' : ''
  return `${set.weight > 0 ? 'heaviest' : 'best set'} ${weightText(set.weight, exercise)} × ${set.reps}${seconds}`
}

/** Best sets by lift. Each part is kept whole, so a line never breaks inside "245 × 1". */
function PrBoard({ training }: { training: Training }) {
  const { sets } = training
  const lifts = training.lifts.filter((id) => sets.some((s) => s.exerciseId === id))
  // Everything else that's been logged, for the rest of the history.
  const others = [...new Set(sets.filter((s) => !s.warmup).map((s) => s.exerciseId))]
    .filter((id) => !lifts.includes(id))
    .sort((a, b) => exerciseName(a).localeCompare(exerciseName(b)))
  if (lifts.length + others.length === 0) return null
  const link = (id: string) => `/progress/${id}`
  return (
    <section className="card">
      <h2>PRs</h2>
      <ul className="list">
        {lifts.map((id) => {
          const best = bests(sets, id)
          return (
            <li key={id}>
              <Link to={link(id)} className="list-row">
                <span className="grow stack">
                  <strong>{exerciseName(id)}</strong>
                  <span className="muted small facts-line">
                    {best.e1rm ? (
                      <>
                        <span>e1RM {lb(best.e1rm.e1rm)}</span>
                        <span>
                          from {best.e1rm.weight} × {best.e1rm.reps}, {formatDate(best.e1rm.at)}
                        </span>
                      </>
                    ) : (
                      <span>No e1RM yet</span>
                    )}
                    {best.heaviest && (
                      <span>
                        {bestSetText(best.heaviest, id)}
                      </span>
                    )}
                  </span>
                </span>
                <span className="chev">›</span>
              </Link>
            </li>
          )
        })}
      </ul>
      {others.length > 0 && (
        <details className="archived">
          <summary>Every other exercise ({others.length})</summary>
          <ul className="list">
            {others.map((id) => {
              const best = bests(sets, id)
              return (
                <li key={id}>
                  <Link to={link(id)} className="list-row">
                    <span className="grow stack">
                      <span>{exerciseName(id)}</span>
                      {best.heaviest && (
                        <span className="muted small">
                          {bestSetText(best.heaviest, id).replace(/^./, (c) => c.toUpperCase())}, {formatDate(best.heaviest.at)}
                        </span>
                      )}
                    </span>
                    <span className="chev">›</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </section>
  )
}

function Volume(props: { sets: SetRow[]; weeks: { id: string; number: number }[]; targets: MuscleTargets }) {
  const [muscle, setMuscle] = useState<Muscle>()
  const weeks = weeklyVolume(props.sets, props.weeks, findExercise, 8)
  const current = weeks.at(-1)
  if (!current) return null
  const rows = MUSCLES.filter((m) => props.targets[m] > 0).map((m) => ({
    key: m,
    label: MUSCLE_LABELS[m],
    value: current.counts[m] ?? 0,
    target: props.targets[m],
  }))
  return (
    <section className="card">
      <h2>Sets per muscle, Week {current.number}</h2>
      <p className="muted small no-margin">Against each weekly target (the tick). Tap a muscle for its last 8 weeks.</p>
      <TargetBars rows={rows} selected={muscle} onSelect={(m) => setMuscle(muscle === m ? undefined : (m as Muscle))} />
      {muscle && (
        <WeekColumns
          label={`${MUSCLE_LABELS[muscle]} sets, last 8 weeks`}
          target={props.targets[muscle]}
          unit="sets"
          weeks={weeks.map((w) => ({ number: w.number, value: w.counts[muscle] ?? 0, deload: w.deload }))}
        />
      )}
    </section>
  )
}

function Bodyweight(props: { entries: { id: string; lb: number; at: number }[]; from: number; to: number }) {
  if (props.entries.length === 0) return null
  const points = [...props.entries].reverse().map((b) => ({ x: b.at, y: b.lb, key: b.id }))
  return (
    <section className="card">
      <h2>Bodyweight</h2>
      <LineChart
        label="Bodyweight over time"
        from={props.from}
        to={props.to}
        series={[{ name: 'Bodyweight', color: 'var(--chart-1)', dots: true, points }]}
        formatY={(y) => String(Math.round(y))}
        readout={(x) => {
          const p = points.find((q) => q.x === x)
          return p ? (
            <>
              {formatDate(p.x)} · <strong>{p.y}</strong> lb
            </>
          ) : null
        }}
      />
    </section>
  )
}

/** Lift ÷ bodyweight, the estimated total and DOTS, from each lift's best e1RM. */
function Advanced(props: { profile: ProfileRow; sets: SetRow[]; bodyweight?: number }) {
  const best = (id: string) => bests(props.sets, id).e1rm?.e1rm
  const lifts = ['bench-press', 'squat', 'overhead-press', 'deadlift'].filter((id) => best(id) !== undefined)
  const total = SBD.every((id) => best(id) !== undefined) ? SBD.reduce((sum, id) => sum + best(id)!, 0) : undefined
  return (
    <section className="card">
      <h2>Advanced</h2>
      {props.bodyweight === undefined && <p className="muted small">Log a bodyweight to see lifts against it.</p>}
      <dl className="stat-grid">
        {props.bodyweight !== undefined &&
          lifts.map((id) => (
            <div key={id} className="contents">
              <dt>{exerciseName(id)} ÷ bodyweight</dt>
              <dd>{(best(id)! / props.bodyweight!).toFixed(2)}×</dd>
            </div>
          ))}
        {total !== undefined && (
          <>
            <dt>Squat + bench + deadlift</dt>
            <dd>{lb(total)}</dd>
          </>
        )}
        {total !== undefined && props.bodyweight !== undefined && props.profile.sex && (
          <>
            <dt>DOTS</dt>
            <dd>{dots(total, props.bodyweight, props.profile.sex).toFixed(1)}</dd>
          </>
        )}
      </dl>
      <p className="muted small">
        From each lift's best e1RM and the latest bodyweight.
        {!props.profile.sex ? ' DOTS appears once sex is set on Edit profile.' : ''}
      </p>
    </section>
  )
}

const SHOWN = 15

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/**
 * Finished workouts, newest first. Each opens its summary,
 * which is also where one can be reopened or deleted.
 */
function Workouts({ profileId }: { profileId: string }) {
  const [all, setAll] = useState(false)
  const data = useLive(() => loadPastWorkouts(profileId, all ? Infinity : SHOWN), [all, profileId])
  if (!data) return null

  return (
    <section>
      {data.total === 0 && <p className="muted">None finished yet.</p>}
      {data.rows.length > 0 && (
        <ul className="list card">
          {data.rows.map(({ session, day, empty }) => (
            <li key={session.id}>
              <Link to={`/sessions/${session.id}`} className="list-row workout-row">
                <span className="grow stack">
                  <strong>{day}</strong>
                  <span className="muted small">
                    {formatDate(session.startedAt)}, {clock(session.startedAt)}
                    {empty ? ' · nothing logged' : ''}
                  </span>
                </span>
                <span className="chev">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!all && data.total > SHOWN && (
        <button type="button" className="btn btn-quiet btn-wide" onClick={() => setAll(true)}>
          Show all {data.total}
        </button>
      )}
    </section>
  )
}
