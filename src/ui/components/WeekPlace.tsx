import { useState } from 'react'
import { useNavigate } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import type { WeekRow } from '../../db/db.ts'
import { restartWeek, setPlace, type Place } from '../../db/weeks.ts'
import { cycleWeeks, waveIndex } from '../../engine/plan.ts'
import { dayLabel, type Program } from '../../engine/program.ts'
import { liveWeeks, statusOf } from '../../engine/week.ts'
import { weekState } from '../../db/weeks.ts'
import { ConfirmButton, Segmented } from './forms.tsx'

/**
 * Lining up with a training partner on their own phone: put this week on
 * their cycle week and their next day.
 */
export function LineUpCard(props: {
  week: WeekRow
  /** The program as it runs this week. */
  program: Program
  weeks: ReadonlyArray<WeekRow>
  inWorkout: boolean
}) {
  const { week, program } = props
  const [error, setError] = useState<string>()
  const names = week.type === 'normal' ? cycleWeeks(program, findScheme) : []
  const open = program.days.filter((d) => statusOf(weekState(week), d.id) !== 'done')
  const next = program.days.find((d) => statusOf(weekState(week), d.id) === 'pending')
  const [dayId, setDayId] = useState(next?.id ?? open[0]?.id ?? '')
  if (week.endedAt !== undefined || (names.length === 0 && open.length < 2)) return null

  const apply = (place: Place) => {
    setError(undefined)
    setPlace(week.id, place).catch((e: unknown) => setError((e as Error).message))
  }
  const wave = names.length ? waveIndex(liveWeeks(props.weeks), week.number) % names.length : 0

  return (
    <section className="card">
      <h2>Line up</h2>
      <p className="muted small">Training with someone on a different week? Put yourself where they are.</p>
      {props.inWorkout ? (
        <p className="muted small no-margin">Finish or cancel the workout first.</p>
      ) : (
        <div className="stack">
          {names.length > 0 && (
            <>
              <span className="label">Cycle week</span>
              <Segmented
                label="Cycle week"
                value={String(wave)}
                onChange={(v) => apply({ wave: Number(v) })}
                options={names.map((name, i) => ({ value: String(i), label: name.replace(/ week$/, '') }))}
              />
            </>
          )}
          {open.length > 1 && (
            <>
              <span className="label">Next day</span>
              <div className="row">
                <select className="input select grow" aria-label="Next day" value={dayId} onChange={(e) => setDayId(e.target.value)}>
                  {open.map((d) => (
                    <option key={d.id} value={d.id}>
                      {dayLabel(d, findExercise)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={!dayId || dayId === next?.id}
                  onClick={() => apply({ nextDayId: dayId })}
                >
                  Go to it
                </button>
              </div>
              <p className="muted small no-margin">Days before it that aren't done get skipped. Done days stay done.</p>
            </>
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}

/** Undo Start Week: back to it, to pick the week type, deload and TMs again. */
export function RestartCard(props: { week: WeekRow; profileId: string; inWorkout: boolean }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string>()
  const first = props.week.number === 1
  const restart = () =>
    restartWeek(props.week.id).then(
      (next) => {
        if (next === 'startWeek') navigate(`/start-week?ids=${props.profileId}`)
      },
      (e: unknown) => setError((e as Error).message),
    )
  return (
    <section className="card">
      {props.inWorkout ? (
        <p className="muted small no-margin">Finish or cancel the workout to restart this week.</p>
      ) : (
        <>
          <ConfirmButton label="Restart this week" confirmLabel="Tap again to restart it" onConfirm={() => void restart()} />
          <p className="muted small">
            {first
              ? 'Starts Week 1 over.'
              : `Back to Start Week to pick Week ${props.week.number}'s type, deload and TMs again. The TM changes it made are undone.`}{' '}
            Workouts already logged stay in your history, but don't count toward this week.
          </p>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}
