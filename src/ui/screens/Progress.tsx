import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { exerciseName, findExercise, shortName } from '../../data/exercises.ts'
import type { ProfileRow, SetRow } from '../../db/db.ts'
import { loadPastWorkouts } from '../../db/history.ts'
import { loadProfiles } from '../../db/profiles.ts'
import { loadTraining, type Training } from '../../db/progress.ts'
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
import { Segmented } from '../components/forms.tsx'
import { compared, formatSlots, MAX_COMPARED, parseSlots, toggleSlot } from '../compare.ts'
import { formatDate, signed } from '../format.ts'
import { COMPARE_COLORS, CompareView } from './ProgressCompare.tsx'
import { useLive } from '../hooks.ts'

const RANGES: ReadonlyArray<{ value: Range; label: string }> = [
  { value: '3M', label: '3M' },
  { value: '6M', label: '6M' },
  { value: '1Y', label: '1Y' },
  { value: 'All', label: 'All' },
]

const lb = (n: number) => `${Math.round(n)}`
const SBD = ['squat', 'bench-press', 'deadlift']

export function Progress() {
  const [params, setParams] = useSearchParams()
  const [range, setRange] = useState<Range>('6M')
  const chosen = params.get('p') ?? undefined
  const data = useLive(async () => {
    const profiles = await loadProfiles()
    const profile = profiles.find((p) => p.id === chosen) ?? profiles[0]
    return { profiles, training: profile && (await loadTraining(profile.id)) }
  }, [chosen])
  if (!data) return null
  const { profiles, training } = data
  const profile = training?.profile
  // Read the clock once per render, so every chart shares the same "now".
  const now = Date.now()
  const slots = params.has('c') ? parseSlots(params.get('c')) : undefined
  const mode = slots ? 'compare' : params.has('w') ? 'workouts' : 'one'
  const show = (next: 'one' | 'compare' | 'workouts', id = compared(slots ?? [])[0] ?? profile?.id ?? '') =>
    setParams(next === 'compare' ? { c: id } : { p: id, ...(next === 'workouts' ? { w: '1' } : {}) }, { replace: true })

  const modes = profile && (
    <div className="range-picker">
      <Segmented
        label="Show"
        value={mode}
        onChange={(next) => show(next)}
        options={[
          { value: 'one', label: profiles.length > 1 ? 'One person' : 'Charts' },
          ...(profiles.length > 1 ? [{ value: 'compare' as const, label: 'Compare' }] : []),
          { value: 'workouts', label: 'Workouts' },
        ]}
      />
    </div>
  )

  if (slots) {
    const full = compared(slots).length >= MAX_COMPARED
    return (
      <>
        <h1>Progress</h1>
        {modes}
        <div className="chips person-chips" aria-label="Who to compare">
          {profiles.map((p) => {
            const slot = slots.indexOf(p.id)
            const on = slot >= 0
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                disabled={!on && full}
                className={on ? 'chip chip-on' : 'chip'}
                onClick={() => setParams({ c: formatSlots(toggleSlot(slots, p.id)) }, { replace: true })}
              >
                {on ? (
                  <span className="compare-key" style={{ background: COMPARE_COLORS[slot] }} />
                ) : (
                  <span className="dot" style={{ background: p.color }} />
                )}
                {p.name}
              </button>
            )
          })}
        </div>
        {full && <p className="muted small">Up to three at once, so every line stays easy to tell apart.</p>}
        <div className="range-picker">
          <Segmented label="Range" value={range} onChange={setRange} options={RANGES} />
        </div>
        <CompareView slots={slots} from={rangeStart(range, now)} to={now} />
        <p className="muted small">Volume and bodyweight are per person: switch to One person for those.</p>
      </>
    )
  }

  return (
    <>
      <h1>Progress</h1>
      {modes}
      {profiles.length > 1 && (
        <div className="chips person-chips" role="radiogroup" aria-label="Whose progress">
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={p.id === profile?.id}
              className={p.id === profile?.id ? 'chip chip-on' : 'chip'}
              onClick={() => show(mode, p.id)}
            >
              <span className="dot" style={{ background: p.color }} />
              {p.name}
            </button>
          ))}
        </div>
      )}
      {!training ? (
        <p className="muted">Add a profile to see progress here.</p>
      ) : mode === 'workouts' ? (
        <Workouts key={training.profile.id} profileId={training.profile.id} />
      ) : (
        <>
          <div className="range-picker">
            <Segmented label="Range" value={range} onChange={setRange} options={RANGES} />
          </div>
          <MainLifts training={training} from={rangeStart(range, now)} to={now} />
          <PrBoard training={training} />
          <Volume sets={training.sets} weeks={training.weeks} targets={training.targets} />
          <Bodyweight entries={training.bodyweights} from={rangeStart(range, now)} to={now} />
          {training.profile.advanced && (
            <Advanced profile={training.profile} sets={training.sets} bodyweight={training.bodyweights[0]?.lb} />
          )}
        </>
      )}
      {import.meta.env.DEV && <DemoButton onLoaded={(id) => setParams({ p: id }, { replace: true })} />}
    </>
  )
}

/** Each main lift at a glance: its latest e1RM, which way it's going, and the TM under it. */
function MainLifts({ training, from, to }: { training: Training; from: number; to: number }) {
  const { profile, lifts, tmHistory } = training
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
            <Link key={id} to={`/progress/${profile.id}/${id}`} className="lift-tile">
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

/** Best sets by lift. Each part is kept whole, so a line never breaks inside "245 × 1". */
function PrBoard({ training }: { training: Training }) {
  const { profile, sets } = training
  const lifts = training.lifts.filter((id) => sets.some((s) => s.exerciseId === id))
  // Everything else that's been logged, for the rest of the history.
  const others = [...new Set(sets.filter((s) => !s.warmup).map((s) => s.exerciseId))]
    .filter((id) => !lifts.includes(id))
    .sort((a, b) => exerciseName(a).localeCompare(exerciseName(b)))
  if (lifts.length + others.length === 0) return null
  const link = (id: string) => `/progress/${profile.id}/${id}`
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
                        heaviest {best.heaviest.weight} × {best.heaviest.reps}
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
                          Heaviest {best.heaviest.weight} × {best.heaviest.reps}, {formatDate(best.heaviest.at)}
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
 * This person's finished workouts, newest first. Each opens its summary,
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
          {data.rows.map(({ session, people }) => (
            <li key={session.id}>
              <Link to={`/sessions/${session.id}`} className="list-row workout-row">
                <span className="grow stack">
                  <strong>
                    {formatDate(session.startedAt)} <span className="muted small">{clock(session.startedAt)}</span>
                  </strong>
                  {people.map((p) => (
                    <span key={p.id} className="muted small workout-person">
                      <span className="dot dot-small" style={{ background: p.color }} />
                      {p.name}: {p.day}
                      {p.empty ? ' (nothing logged)' : ''}
                    </span>
                  ))}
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

/** Dev build only: six months of made-up training to check the charts against. */
function DemoButton({ onLoaded }: { onLoaded: (profileId: string) => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className="btn btn-quiet btn-wide"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void import('../../db/demo.ts').then(({ loadDemo }) => loadDemo()).then(onLoaded).finally(() => setBusy(false))
      }}
    >
      Load demo data (dev only)
    </button>
  )
}
