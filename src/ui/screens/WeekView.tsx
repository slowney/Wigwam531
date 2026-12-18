import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useNavigate, useParams } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { HOME_GYM } from '../../data/gym.ts'
import { findScheme } from '../../data/schemes.ts'
import { db, type EntryRow } from '../../db/db.ts'
import { loadProgram, loadTms } from '../../db/profiles.ts'
import { activeSession, loadPlans, planDay, planExtraDay } from '../../db/sessions.ts'
import {
  canChangeDeload,
  endWeek,
  ensureFirstWeek,
  loadWeekOverview,
  setDayStatus,
  setDeloadChoice,
  weekState,
} from '../../db/weeks.ts'
import { DELOAD_STYLES } from '../../engine/deload.ts'
import { EXTRA_DAY_NAME, isExtraDay } from '../../engine/extra.ts'
import { waveIndex, type PlannedSlot } from '../../engine/plan.ts'
import { dayLabel } from '../../engine/program.ts'
import { deloadWeekIds, normalWeekIds, planEntry } from '../../engine/session.ts'
import { liveWeeks, statusOf, type DayStatus } from '../../engine/week.ts'
import { BackupReminder } from '../BackupPrompt.tsx'
import { DeloadPicker } from '../components/DeloadPicker.tsx'
import { BackLink, ConfirmButton } from '../components/forms.tsx'
import { LineUpCard, RestartCard } from '../components/WeekPlace.tsx'
import { accessoryText, plannedLine } from '../format.ts'

const STATUS_LABEL: Record<DayStatus, string> = { pending: 'To do', done: 'Done', skipped: 'Skipped' }

function setsText(slot: PlannedSlot): string {
  if (slot.missingTm) return 'No TM entered yet'
  const texts = slot.sets.map((s) => {
    const reps = s.repsMax !== undefined ? `${s.reps}-${s.repsMax}` : `${s.reps}${s.amrap ? '+' : ''}`
    const text = `${s.weight ?? '?'}×${reps}`
    return s.progression ? `[${text}]` : text
  })
  // Runs of the same set (BBB's 5 × 10, BBS's 10 × 5) read better counted.
  const runs: Array<{ text: string; count: number }> = []
  for (const text of texts) {
    const last = runs.at(-1)
    if (last?.text === text) last.count++
    else runs.push({ text, count: 1 })
  }
  return runs.map((r) => (r.count > 1 ? `${r.text} (×${r.count})` : r.text)).join(' · ')
}

export function WeekView() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const data = useLiveQuery(async () => {
    const profile = await db.profiles.get(id)
    if (!profile) return { profile }
    const overview = await loadWeekOverview(id)
    // Which workout did each day this week, so a done day can open it.
    const doneIn: Record<string, string> = {}
    const extras: EntryRow[] = []
    if (overview.week) {
      for (const entry of await db.entries.where('weekId').equals(overview.week.id).toArray()) {
        if (isExtraDay(entry.dayId)) {
          if (entry.status === 'done' || entry.status === 'planned') extras.push(entry)
        } else if (entry.status === 'done') doneIn[entry.dayId] = entry.sessionId
      }
    }
    return {
      profile,
      overview,
      doneIn,
      extras: extras.sort((a, b) => Number(a.status === 'planned') - Number(b.status === 'planned')),
      tms: await loadTms(id),
      written: await loadProgram(id),
      canChangeDeload: overview.week ? await canChangeDeload(overview.week) : false,
      plans: overview.week ? await loadPlans(id, overview.week.id) : {},
      inWorkout: (await activeSession())?.participants.includes(id) ?? false,
      weeks: await db.weeks.where('profileId').equals(id).toArray(),
      history: await db.sets.where('profileId').equals(id).toArray(),
      gym: (await db.gyms.get('home')) ?? HOME_GYM,
    }
  }, [id])
  if (!data) return null
  const { profile, overview } = data
  if (!profile || !overview?.program || !data.gym) {
    return (
      <>
        <BackLink to="/profiles" label="Profiles" />
        <p className="muted">Nothing to show.</p>
      </>
    )
  }

  const { week, program, complete } = overview
  const number = week?.number ?? 1
  const label = week?.type === 'deload' ? ' · Deload' : week?.type === 'tmTest' ? ' · TM test' : ''

  async function setStatus(dayId: string, status: DayStatus) {
    const w = week ?? (await ensureFirstWeek(profile!.id))
    await setDayStatus(w.id, dayId, status)
  }

  return (
    <>
      <BackLink to={`/profiles/${profile.id}`} label={profile.name} />
      <h1>
        Week {number}
        <span className="muted">{label}</span>
      </h1>
      <p className="muted">{profile.name}</p>
      <BackupReminder only="weekDone" />

      {week?.deload && (
        <section className="card">
          <h2>Deload</h2>
          {data.canChangeDeload && data.written ? (
            <DeloadPicker
              program={data.written}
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

      {week && <LineUpCard week={week} program={program} weeks={data.weeks ?? []} inWorkout={data.inWorkout ?? false} />}

      {program.days.map((day) => {
        const status = week ? statusOf(weekState(week), day.id) : 'pending'
        const planned = data.plans?.[day.id]
        const plan = planEntry({
          program,
          dayId: day.id,
          swaps: {},
          accessories: [],
          weekType: week?.type ?? 'normal',
          ...(week?.type === 'deload' && week.deload ? { deloadStyle: week.deload.style } : {}),
          deloadWeeks: deloadWeekIds(data.weeks ?? []),
          waveIndex: week ? waveIndex(liveWeeks(data.weeks ?? []), week.number) : 0,
          normalWeeks: normalWeekIds(liveWeeks(data.weeks ?? [])),
          weekId: week?.id,
          tms: data.tms ?? {},
          history: data.history ?? [],
          sessionId: '',
          gym: data.gym!,
          lookup: findExercise,
          schemes: findScheme,
        })
        return (
          <section key={day.id} className={`card day day-${status}`}>
            <div className="title-row">
              <h2 className="grow no-margin">{dayLabel(day, findExercise)}</h2>
              <span className={`status status-${status}`}>{STATUS_LABEL[status]}</span>
            </div>
            {plan?.day.mains.map((slot) => (
              <div key={slot.slotId} className="day-slot">
                <strong>{findExercise(slot.exerciseId)?.name ?? slot.exerciseId}</strong>{' '}
                <span className="muted small">
                  {slot.tier}
                  {slot.wave ? ` · ${slot.wave}` : ''}
                </span>
                <div className="small mono">{setsText(slot)}</div>
              </div>
            ))}
            <p className="muted small day-slot">
              {planned && status === 'pending'
                ? plannedLine(planned.accessories, findExercise)
                : `Accessories: ${
                    week?.deload?.style === 'forever'
                      ? 'band and stability work, two sets each'
                      : `${accessoryText(day, findExercise)}${week?.deload ? ', lighter, two sets each' : ''}`
                  }`}
            </p>
            {!complete && status === 'pending' && (
              <div className="swap-row">
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  onClick={() => void planDay(profile.id, day.id).then((entryId) => navigate(`/plan/${entryId}`))}
                >
                  {planned ? 'Edit plan' : 'Plan'}
                </button>
                <button type="button" className="btn btn-quiet btn-small" onClick={() => void setStatus(day.id, 'skipped')}>
                  Skip this day
                </button>
              </div>
            )}
            {!complete && status === 'skipped' && (
              <button type="button" className="btn btn-quiet btn-small" onClick={() => void setStatus(day.id, 'pending')}>
                Unskip
              </button>
            )}
            {status === 'done' && data.doneIn?.[day.id] && (
              <Link to={`/sessions/${data.doneIn[day.id]}`} className="btn btn-quiet btn-small">
                View workout
              </Link>
            )}
          </section>
        )
      })}

      <section className="card">
        <h2>Extra days</h2>
        {(data.extras ?? []).map((entry) => (
          <div key={entry.id} className="day-slot">
            <div className="title-row">
              <strong className="grow">{entry.extra?.name ?? EXTRA_DAY_NAME}</strong>
              <span className={`status status-${entry.status === 'done' ? 'done' : 'pending'}`}>
                {entry.status === 'done' ? 'Done' : 'Planned'}
              </span>
            </div>
            <p className="muted small no-margin">
              {entry.accessories.map((a) => findExercise(a.exerciseId)?.name ?? a.exerciseId).join(' · ') || 'No exercises yet'}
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
          onClick={() => void planExtraDay(profile.id).then((entryId) => navigate(`/plan/${entryId}`))}
        >
          + Add an extra day
        </button>
        <p className="muted small">
          For anything on top of the program. It counts toward weekly volume, but not toward finishing the week.
        </p>
      </section>

      {complete ? (
        <Link to={`/start-week?ids=${profile.id}`} className="btn btn-big">
          Start Week {number + 1}
        </Link>
      ) : (
        week && (
          <section className="card">
            <ConfirmButton
              label="End this week"
              confirmLabel="Tap again to end it"
              onConfirm={() => void endWeek(week.id)}
            />
            <p className="muted small">Skips any days left, so you can review TMs and start the next week.</p>
          </section>
        )
      )}
      {week && <RestartCard week={week} profileId={profile.id} inWorkout={data.inWorkout ?? false} />}
    </>
  )
}
