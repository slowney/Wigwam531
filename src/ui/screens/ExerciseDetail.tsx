import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { loadLift } from '../../db/progress.ts'
import { bests, e1rmPrs, e1rmSeries, outsideWeeks, rangeStart, repMaxes, tmSteps, weeklyWork, type Range } from '../../engine/metrics.ts'
import { LineChart, type ChartSeries } from '../charts/LineChart.tsx'
import { WeekColumns } from '../charts/VolumeCharts.tsx'
import { BackLink, Segmented } from '../components/forms.tsx'
import { formatDate } from '../format.ts'
import { useLive } from '../hooks.ts'
import { useMe } from '../me.ts'
import { weightText } from '../workout/text.ts'

const RANGES: ReadonlyArray<{ value: Range; label: string }> = [
  { value: '3M', label: '3M' },
  { value: '6M', label: '6M' },
  { value: '1Y', label: '1Y' },
  { value: 'All', label: 'All' },
]

/** One exercise: its chart, rep maxes and every workout it was in. */
export function ExerciseDetail() {
  const me = useMe()
  const { exerciseId = '' } = useParams()
  const [range, setRange] = useState<Range>('All')
  const data = useLive(() => loadLift(me.id, exerciseId), [me.id, exerciseId])
  if (!data) return null
  const exercise = findExercise(exerciseId)
  const name = exercise?.name ?? exerciseId
  const { profile, sets } = data
  const now = Date.now()

  const timed = exercise?.unit === 'seconds'
  // Deload weeks are light on purpose: off the lines, so they don't read as a drop.
  const strength = outsideWeeks(sets, data.deloads)
  const series = e1rmSeries(strength, exerciseId)
  const steps = tmSteps(data.tmHistory, exerciseId)
  const prs = e1rmPrs(series)
  const best = bests(sets, exerciseId)

  const byWorkout = new Map<string, typeof sets>()
  for (const s of [...sets].sort((a, b) => a.at - b.at)) byWorkout.set(s.sessionId, [...(byWorkout.get(s.sessionId) ?? []), s])
  const workouts = [...byWorkout.entries()].map(([sessionId, list]) => {
    const top = list.reduce((a, b) => (b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a))
    return { sessionId, at: list[0]!.at, weight: top.weight, reps: top.reps, list, deload: data.deloads.has(top.weekId) }
  })
  // Timed holds and high-rep work have no e1RM, so they chart their top set
  // instead: its weight, or its reps when there's never been any weight on it.
  const tops = workouts.filter((w) => !w.deload)
  const unloaded = tops.every((t) => t.weight === 0)
  const weigh = (weight: number) => weightText(weight, exercise)
  const useE1rm = series.length > 0 && !timed
  const chartSeries: ChartSeries[] = useE1rm
    ? [
        ...(steps.length
          ? [{ name: 'TM', color: 'var(--chart-2)', step: true, points: steps.map((s, i) => ({ x: s.at, y: s.lb, key: `tm${i}` })) }]
          : []),
        { name: 'e1RM', color: 'var(--chart-1)', dots: true, points: series.map((p) => ({ x: p.at, y: p.e1rm, key: p.setId })) },
      ]
    : [
        {
          name: 'Top set',
          color: 'var(--chart-1)',
          dots: true,
          points: tops.map((t) => ({ x: t.at, y: unloaded ? t.reps : t.weight, key: t.sessionId })),
        },
      ]

  // Pounds say nothing about bodyweight work with no bodyweight logged, so reps stand in.
  const work = weeklyWork(sets, data.weeks, data.load)
  const inLb = work.some((w) => w.lb > 0)

  return (
    <>
      <BackLink to="/progress" label="Progress" />
      <h1>{name}</h1>

      {sets.length === 0 ? (
        <p className="muted">Nothing logged yet.</p>
      ) : (
        <>
          <section className="card">
            <div className="range-picker">
              <Segmented label="Range" value={range} onChange={setRange} options={RANGES} />
            </div>
            <LineChart
              label={`${name}: ${useE1rm ? 'e1RM' : 'top set'} over time`}
              from={rangeStart(range, now)}
              to={now}
              marked={useE1rm ? prs : undefined}
              goal={useE1rm ? profile.goals?.[exerciseId] : undefined}
              series={chartSeries}
              readout={(x) => {
                if (useE1rm) {
                  const p = series.find((q) => q.at === x)
                  return p ? (
                    <>
                      {formatDate(p.at)} · e1RM <strong>{Math.round(p.e1rm)}</strong> ({p.weight} × {p.reps})
                      {prs.has(p.setId) ? ' · PR' : ''}
                    </>
                  ) : null
                }
                const t = tops.find((q) => q.at === x)
                return t ? (
                  <>
                    {formatDate(t.at)} · top set <strong>{weigh(t.weight)}</strong> × {t.reps}
                    {timed ? ' s' : ''}
                  </>
                ) : null
              }}
            />
          </section>

          {!timed && work.some((w) => w.reps > 0) && (
            <section className="card">
              <h2>{inLb ? 'Weight moved each week' : 'Reps each week'}</h2>
              <WeekColumns
                label={`${name}: ${inLb ? 'pounds moved' : 'reps'} in each of the last ${work.length} weeks`}
                unit={inLb ? 'lb' : 'reps'}
                format={(n) => Math.round(n).toLocaleString()}
                weeks={work.map((w) => ({ number: w.number, value: inLb ? w.lb : w.reps, deload: w.deload }))}
              />
            </section>
          )}

          <section className="card">
            <h2>Bests</h2>
            <dl className="stat-grid">
              {best.e1rm && (
                <>
                  <dt>Best e1RM</dt>
                  <dd>
                    {Math.round(best.e1rm.e1rm)} <span className="muted small">{formatDate(best.e1rm.at)}</span>
                  </dd>
                </>
              )}
              {best.heaviest && (
                <>
                  <dt>{best.heaviest.weight > 0 ? 'Heaviest' : 'Best set'}</dt>
                  <dd>
                    {weigh(best.heaviest.weight)} × {best.heaviest.reps}
                    {timed ? ' s' : ''}{' '}
                    <span className="muted small">{formatDate(best.heaviest.at)}</span>
                  </dd>
                </>
              )}
            </dl>
            {!timed && (
              <table className="rep-table">
                <caption className="label">Heaviest for each number of reps</caption>
                <thead>
                  <tr>
                    <th scope="col">Reps</th>
                    <th scope="col">Weight</th>
                    <th scope="col">When</th>
                  </tr>
                </thead>
                <tbody>
                  {repMaxes(sets, exerciseId).map((r, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td>{r ? weigh(r.weight) : '—'}</td>
                      <td className="muted">{r ? formatDate(r.at) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="card">
            <h2>History</h2>
            <ul className="list">
              {[...workouts].reverse().map((t) => (
                <li key={t.sessionId}>
                  <Link to={`/sessions/${t.sessionId}`} className="list-row history-row">
                    <span className="muted small history-date">{formatDate(t.at)}</span>
                    <span className="grow small mono facts-line">
                      {t.list.map((s) => (
                        <span key={s.id}>
                          {weigh(s.weight)}×{s.reps}
                          {timed ? 's' : ''}
                        </span>
                      ))}
                      {t.deload && <span className="muted">deload</span>}
                    </span>
                    <span className="chev" aria-hidden="true">
                      ›
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  )
}
