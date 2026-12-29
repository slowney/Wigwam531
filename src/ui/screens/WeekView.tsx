import { Link, useNavigate } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import { loadWeekPage } from '../../db/overview.ts'
import { planDay, planExtraDay } from '../../db/plans.ts'
import {
  endWeek,
  ensureFirstWeek,
  setDayStatus,
  setDeloadChoice,
  weekState,
} from '../../db/weeks.ts'
import { DELOAD_STYLES } from '../../engine/deload.ts'
import { EXTRA_DAY_NAME } from '../../engine/extra.ts'
import { planFor } from '../../engine/planner.ts'
import { dayLabel } from '../../engine/program.ts'
import { statusOf, type DayStatus } from '../../engine/week.ts'
import { BackupReminder } from '../BackupPrompt.tsx'
import { ConditioningWeek } from '../components/Conditioning.tsx'
import { DeloadPicker } from '../components/DeloadPicker.tsx'
import { BackLink, ConfirmButton } from '../components/forms.tsx'
import { LineUpCard, RestartCard } from '../components/WeekPlace.tsx'
import { accessoryText, plannedLine } from '../format.ts'
import { useLive } from '../hooks.ts'
import { Chev } from '../icons.tsx'
import { useMe } from '../me.ts'
import { plannedSummary } from '../workout/text.ts'

const STATUS_LABEL: Record<DayStatus, string> = { pending: 'To do', done: 'Done', skipped: 'Skipped' }

export function WeekView() {
  const me = useMe()
  const navigate = useNavigate()
  const data = useLive(async () => ({ page: await loadWeekPage(me.id) }), [me.id])
  if (!data) return null
  const { page } = data
  if (!page?.overview.program) {
    return (
      <>
        <BackLink to="/" label="Home" />
        <p className="muted">Nothing to show.</p>
      </>
    )
  }

  const { overview } = page
  const { week, complete } = overview
  const program = page.overview.program
  const number = week?.number ?? 1
  const label = week?.type === 'deload' ? ' · Deload' : week?.type === 'tmTest' ? ' · TM test' : ''
  const inWorkout = page.training !== undefined

  async function setStatus(dayId: string, status: DayStatus) {
    const w = week ?? (await ensureFirstWeek(me.id))
    await setDayStatus(w.id, dayId, status)
  }

  return (
    <>
      <BackLink to="/" label="Home" />
      <h1>
        Week {number}
        <span className="muted">{label}</span>
      </h1>
      <BackupReminder only="weekDone" />
      {complete &&
        (inWorkout ? (
          <p className="muted small">Finish or cancel the workout to start Week {number + 1}.</p>
        ) : (
          <Link to="/start-week" className="btn btn-big">
            Start Week {number + 1}
          </Link>
        ))}

      {week?.deload && (
        <section className="card">
          <h2>Deload</h2>
          {page.canChangeDeload && page.written ? (
            <DeloadPicker
              program={page.written}
              value={week.deload}
              onChange={(choice) => void setDeloadChoice(week.id, choice)}
            />
          ) : (
            <p className="no-margin">
              {(() => {
                const style = DELOAD_STYLES.find((s) => s.id === week.deload!.style)
                return `${style?.name}: ${style?.summary} ${week.deload.days} days.`
              })()}
            </p>
          )}
        </section>
      )}

      {program.days.map((day) => {
        const status = week ? statusOf(weekState(week), day.id) : 'pending'
        const label = dayLabel(day, findExercise)
        // A day that's over is one line, so the ones still to do aren't pushed down the page.
        if (status === 'done') {
          const workout = page.doneIn[day.id]
          const line = (
            <>
              <span className="grow">{label}</span>
              <span className="status status-done">{STATUS_LABEL.done}</span>
            </>
          )
          return workout ? (
            <Link key={day.id} to={`/sessions/${workout}`} className="card day-line">
              {line}
              <Chev />
            </Link>
          ) : (
            <div key={day.id} className="card day-line">
              {line}
            </div>
          )
        }
        if (status === 'skipped') {
          return (
            <div key={day.id} className="card day-line">
              <span className="grow muted">{label}</span>
              {/* Until the week itself is over: skipping its last day finishes it, and that can be a slip too. */}
              {week?.endedAt !== undefined ? (
                <span className="status status-skipped">{STATUS_LABEL.skipped}</span>
              ) : (
                <button type="button" className="btn btn-quiet btn-small" onClick={() => void setStatus(day.id, 'pending')}>
                  Unskip
                </button>
              )}
            </div>
          )
        }
        const here = page.training === day.id
        const planned = page.plans[day.id]
        const plan = planFor(
          {
            program,
            week,
            weeks: page.weeks,
            tms: page.tms,
            history: page.history,
            gym: page.gym,
            warmups: page.warmups,
            lookup: findExercise,
            schemes: findScheme,
          },
          day.id,
          planned,
        )
        return (
          <section key={day.id} className={`card day day-${status}`}>
            <div className="title-row">
              <h2 className="grow no-margin">{label}</h2>
              <span className={`status status-${status}`}>{here ? 'In progress' : STATUS_LABEL[status]}</span>
            </div>
            {plan?.day.mains.map((slot) => (
              <div key={slot.slotId} className="day-slot">
                <strong>{findExercise(slot.exerciseId)?.name ?? slot.exerciseId}</strong>{' '}
                <span className="muted small">
                  {slot.tier}
                  {slot.wave ? ` · ${slot.wave}` : ''}
                </span>
                <div className="small mono">{plannedSummary(slot, findExercise(slot.exerciseId))}</div>
              </div>
            ))}
            <p className="muted small day-slot">
              {planned
                ? plannedLine(planned.accessories, findExercise)
                : `Accessories: ${
                    week?.deload?.style === 'forever'
                      ? 'band and stability work, two sets each'
                      : `${accessoryText(day, findExercise, week?.type)}${week?.deload ? ', lighter, two sets each' : ''}`
                  }`}
            </p>
            {here && (
              <div className="swap-row">
                <Link to="/session" className="btn btn-quiet btn-small">
                  Resume
                </Link>
              </div>
            )}
            {!complete && !here && (
              <div className="swap-row">
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  onClick={() => void planDay(me.id, day.id).then((entryId) => navigate(`/plan/${entryId}`))}
                >
                  {planned ? 'Edit plan' : 'Plan'}
                </button>
                <button type="button" className="btn btn-quiet btn-small" onClick={() => void setStatus(day.id, 'skipped')}>
                  Skip this day
                </button>
              </div>
            )}
          </section>
        )
      })}

      {page.conditioning && <ConditioningWeek profileId={me.id} data={page.conditioning} />}

      <section className="card">
        <h2>Extra days</h2>
        {page.extras.map((entry) => (
          <div key={entry.id} className="day-slot">
            <div className="title-row">
              <strong className="grow">{entry.extra?.name ?? EXTRA_DAY_NAME}</strong>
              <span className={`status status-${entry.status === 'done' ? 'done' : 'pending'}`}>
                {entry.status === 'done' ? 'Done' : 'Planned'}
              </span>
            </div>
            <p className="muted small no-margin">
              {[...(entry.follow?.plan.day.mains ?? []), ...entry.accessories].map((a) => findExercise(a.exerciseId)?.name ?? a.exerciseId).join(' · ') || 'No exercises yet'}
            </p>
            <div className="swap-row">
              {entry.status === 'done' ? (
                <Link to={`/sessions/${entry.sessionId}`} className="btn btn-quiet btn-small">
                  View workout
                </Link>
              ) : (
                <Link to={`/plan/${entry.id}`} className="btn btn-quiet btn-small">
                  Edit plan
                </Link>
              )}
            </div>
          </div>
        ))}
        <button
          type="button"
          className="btn btn-quiet btn-wide"
          onClick={() => void planExtraDay(me.id).then((entryId) => navigate(`/plan/${entryId}`))}
        >
          + Add an extra day
        </button>
        <p className="muted small">
          For anything on top of the program. It counts toward weekly volume, but not toward finishing the week.
        </p>
      </section>

      {!complete && week && !inWorkout && (
        <section className="card">
          <ConfirmButton label="End this week" confirmLabel="Tap again to end it" onConfirm={() => void endWeek(week.id)} />
          <p className="muted small">Skips any days left, so you can review TMs and start the next week.</p>
        </section>
      )}
      {week && <LineUpCard week={week} program={program} weeks={page.weeks} inWorkout={inWorkout} />}
      {week && <RestartCard week={week} inWorkout={inWorkout} />}
    </>
  )
}
