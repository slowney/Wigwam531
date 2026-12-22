import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { exerciseName, findExercise, shortName } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import type { EntryRow, SetRow } from '../../db/db.ts'
import { loadGym } from '../../db/gyms.ts'
import { loadPastWorkout, type PastPerson } from '../../db/history.ts'
import { setRating } from '../../db/library.ts'
import { cycleStepFor, progressionTableFor } from '../../db/profiles.ts'
import { deleteSession, rateEntry, reopenSession } from '../../db/sessions.ts'
import { isExtraDay } from '../../engine/extra.ts'
import { change, workoutStats, type WorkoutStats } from '../../engine/metrics.ts'
import { increaseFor } from '../../engine/progression.ts'
import { TM_TEST_BORDERLINE_REPS, TM_TEST_PASS_REPS } from '../../engine/schemes.ts'
import { prChecks, prKind, type PrKind } from '../../engine/session.ts'
import type { Rating, Stars } from '../../engine/types.ts'
import { BackupReminder } from '../BackupPrompt.tsx'
import { ConditioningNudge } from '../components/Conditioning.tsx'
import { ConfirmButton } from '../components/forms.tsx'
import { milestoneDetail, milestoneTitle } from '../components/Milestones.tsx'
import { StarPicker } from '../components/RatingSheet.tsx'
import { formatDate } from '../format.ts'
import { Icon } from '../icons.tsx'
import { PastSets } from '../PastSets.tsx'
import { Tile, Tiles } from '../Tiles.tsx'
import { useLive } from '../hooks.ts'

const PR_LABEL: Record<PrKind, string> = { e1rm: 'e1RM PR', reps: 'rep PR', heaviest: 'heaviest ever' }
const PR_BADGE: Record<PrKind, string> = { e1rm: 'PR', reps: 'Rep PR', heaviest: 'Heaviest' }

const RATINGS: { value: Stars; word: string }[] = [
  { value: 1, word: 'Rough' },
  { value: 2, word: 'Meh' },
  { value: 3, word: 'OK' },
  { value: 4, word: 'Good' },
  { value: 5, word: 'Great' },
]

/** How the whole workout felt. Tapping the current rating again clears it. */
function WorkoutRating({ entry }: { entry: EntryRow }) {
  const chosen = RATINGS.find((r) => r.value === entry.rating)
  return (
    <div className="workout-rating">
      <span className="label">How was it?{chosen ? ` ${chosen.word}.` : ''}</span>
      <div className="stars" role="radiogroup" aria-label="Workout rating">
        {RATINGS.map((r) => (
          <button
            key={r.value}
            type="button"
            role="radio"
            aria-checked={entry.rating === r.value}
            aria-label={`${r.value}: ${r.word}`}
            className={entry.rating !== undefined && r.value <= entry.rating ? 'star star-on' : 'star'}
            onClick={() => void rateEntry(entry.id, entry.rating === r.value ? undefined : r.value)}
          >
            ★
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Rating what was tried today, while it's fresh. Unrated ones are marked
 * "new"; rated ones can be adjusted too.
 */
function AccessoryRatings(props: { profileId: string; exerciseIds: string[]; ratings: Map<string, Rating> }) {
  if (props.exerciseIds.length === 0) return null
  return (
    <div className="acc-ratings">
      <span className="label">Rate today's accessories</span>
      {props.exerciseIds.map((id) => {
        const rating = props.ratings.get(id)
        return (
          <div key={id} className="acc-rating">
            <span className="grow">
              {exerciseName(id)}
              {!rating?.stars && <span className="badge"> new</span>}
            </span>
            <StarPicker
              label={`Rate ${exerciseName(id)}`}
              stars={rating?.stars}
              onChange={(stars) => void setRating(props.profileId, id, { stars })}
            />
          </div>
        )
      })}
    </div>
  )
}

/** What a 1+ set means for its TM, in the words Start Week will use. */
function tmLine(set: SetRow, person: PastPerson): { set: string; means: string } | undefined {
  const tmId = set.tmExerciseId ?? set.exerciseId
  const lift = exerciseName(set.exerciseId)
  const did = `${set.weight} × ${set.reps}.`
  if (set.progression) {
    const bump = increaseFor(set.reps, progressionTableFor(person.profile, tmId))
    return { set: `${lift} 1+ set: ${did}`, means: bump ? `+${bump} suggested at Start Week.` : 'TM holds.' }
  }
  if (set.tmTest) {
    const means =
      set.reps >= TM_TEST_PASS_REPS
        ? 'The TM is right.'
        : set.reps >= TM_TEST_BORDERLINE_REPS
          ? 'Close, so the TM holds.'
          : 'A lower TM is suggested at Start Week.'
    return { set: `${lift} at 100%: ${did}`, means }
  }
  const cycle = person.cycles[tmId]
  const scheme = set.schemeId ? findScheme(set.schemeId) : undefined
  if (!cycle || !set.amrap || scheme?.kind !== 'percent' || !scheme.cycle) return undefined
  const line = `${lift} ${set.prescribedReps}+ set: ${did}`
  if (set.reps < set.prescribedReps) {
    return { set: line, means: `Short of ${set.prescribedReps}, so the TM holds after this cycle unless you raise it.` }
  }
  if (cycle.missed.length) return { set: line, means: 'Made, but one fell short this cycle, so the TM holds unless you raise it.' }
  return {
    set: line,
    means: cycle.last ? `Cycle done: +${cycleStepFor(person.profile, tmId)} suggested at Start Week.` : 'Made. The TM moves when the cycle ends.',
  }
}

export function SessionSummary() {
  const { id = '' } = useParams()
  const data = useLive(() => loadPastWorkout(id), [id])
  const gym = useLive(() => loadGym(), [])
  if (!data || !gym) return null
  if (!data.session) return <p className="muted">That workout doesn't exist.</p>
  const session = data.session

  return (
    <>
      <h1>Workout done</h1>
      <p className="muted">
        {formatDate(session.startedAt)}
        {session.endedAt ? ` · ${Math.max(1, Math.round((session.endedAt - session.startedAt) / 60_000))} min` : ''}
      </p>

      <BackupReminder only="weekDone" />

      {data.people.map((person) => {
        const { entry, profile, week, history, ratings, lastTime } = person
        const sets = history.filter((s) => s.sessionId === id && !s.warmup).sort((a, b) => a.at - b.at)
        const prs = prChecks(history, person.deloads)
        const highlights = sets.flatMap((s) => {
          const kind = prKind(prs.get(s.id))
          return kind ? [{ set: s, kind }] : []
        })
        // This workout was the one that finished their week.
        const weekDone = week?.completedAt !== undefined && week.completedAt >= session.startedAt

        return (
          <section key={entry.id} className="card">
            {data.people.length > 1 ? (
              <>
                <div className="title-row">
                  <span className="dot" style={{ background: profile.color }} />
                  <h2 className="grow no-margin">{profile.name}</h2>
                </div>
                <p className="muted small no-margin">{person.name}</p>
              </>
            ) : (
              <h2>{person.name}</h2>
            )}
            {sets.length === 0 ? (
              <p className="muted">
                {entry.status === 'done'
                  ? 'No sets left in this workout. Delete it below to put the day back.'
                  : `Nothing logged${isExtraDay(entry.dayId) ? '.' : ', so that day stays open for another time.'}`}
              </p>
            ) : (
              <>
                <WorkoutRating entry={entry} />
                <WorkoutNumbers
                  stats={workoutStats({
                    today: sets,
                    lastTime: lastTime ? history.filter((s) => s.sessionId === lastTime && !s.warmup) : undefined,
                    earlier: history.filter((s) => s.at < session.startedAt && s.sessionId !== id),
                    mainLifts: [...new Set(sets.filter((s) => s.role === 'main').map((s) => s.exerciseId))],
                    load: person.load,
                  })}
                />
                {person.race && (
                  <p className="no-margin">
                    Against {person.race.cycle ? 'last cycle' : 'last time'}, set by set:{' '}
                    <span className="num">
                      {[
                        [person.race.ahead, 'ahead'],
                        [person.race.level, 'level'],
                        [person.race.behind, 'behind'],
                      ]
                        .filter(([n]) => n)
                        .map(([n, word]) => `${n} ${word}`)
                        .join(', ')}
                    </span>
                    .
                  </p>
                )}
                {weekDone && <p className="no-margin">That finishes Week {week!.number}.</p>}
                {sets.map((s) => {
                  const line = tmLine(s, person)
                  return line ? (
                    <p key={s.id} className="no-margin">
                      {line.set} <span className="muted">{line.means}</span>
                    </p>
                  ) : null
                })}
                {person.milestones.length > 0 && (
                  <ul className="pr-list">
                    {person.milestones.map((m) => (
                      <li key={`${m.kind}${m.exerciseId ?? ''}`}>
                        <span className="badge badge-pr">Milestone</span> {milestoneTitle(m)}
                        {milestoneDetail(m) ? ` (${milestoneDetail(m)})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                {highlights.length > 0 && (
                  <ul className="pr-list">
                    {highlights.map(({ set, kind }) => (
                      <li key={set.id}>
                        <span className="badge badge-pr">
                          <Icon name="star" size="1em" /> {PR_BADGE[kind]}
                        </span>{' '}
                        {exerciseName(set.exerciseId)}{' '}
                        <span className="set-text">
                          {set.weight} × {set.reps}
                        </span>{' '}
                        ({PR_LABEL[kind]})
                      </li>
                    ))}
                  </ul>
                )}
                <AccessoryRatings
                  profileId={profile.id}
                  exerciseIds={[...new Set(sets.filter((s) => s.role === 'accessory').map((s) => s.exerciseId))]}
                  ratings={ratings}
                />
                {session.status === 'done' && (
                  <PastSets sets={sets} weightStep={(id) => (findExercise(id)?.load === 'cable' ? gym.cableStep : 5)} />
                )}
              </>
            )}
            {entry.notes && <p className="muted small">“{entry.notes}”</p>}
          </section>
        )
      })}

      {data.people.length === 1 && session.status === 'done' && (
        <ConditioningNudge entry={data.people[0]!.entry} session={session} />
      )}

      <Link to="/" className="btn btn-big">
        Done
      </Link>

      {session.status === 'done' && <FixWorkout sessionId={session.id} />}
    </>
  )
}

const pounds = (n: number) => Math.round(n).toLocaleString()

/** Weight moved and each main lift's best e1RM, against last time. */
function WorkoutNumbers({ stats }: { stats: WorkoutStats }) {
  const vs = change(stats.tonnage, stats.lastTime)
  return (
    <div className="workout-numbers">
      <Tiles>
        <Tile
          value={pounds(stats.tonnage)}
          label="lb moved"
          change={vs !== undefined ? { by: vs, since: 'last time' } : undefined}
        />
        <Tile value={stats.sets} label={stats.sets === 1 ? 'set' : 'sets'} />
        <Tile value={stats.reps} label="reps" />
      </Tiles>
      {stats.lifts.length > 0 && (
        <p className="no-margin small">
          {stats.lifts
            .map((l) => {
              const diff = l.before !== undefined ? Math.round(l.e1rm - l.before) : undefined
              return `${shortName(l.exerciseId)} e1RM ${Math.round(l.e1rm)}${diff !== undefined ? ` (${diff >= 0 ? '+' : '−'}${Math.abs(diff)})` : ''}`
            })
            .join(' · ')}
        </p>
      )}
    </div>
  )
}

/** For a workout finished too early, or a dummy run to clear out. */
function FixWorkout({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string>()
  const failed = (e: unknown) => setError((e as Error).message)
  return (
    <section className="card fix-workout">
      <h2>Fix this workout</h2>
      <div className="actions no-top">
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => reopenSession(sessionId).then(() => navigate('/session'), failed)}
        >
          Reopen
        </button>
        <ConfirmButton
          label="Delete workout"
          confirmLabel="Tap again to delete"
          onConfirm={() => deleteSession(sessionId).then(() => navigate('/', { replace: true }), failed)}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <p className="muted small">
        Reopen picks it back up with everything kept, for a workout finished too early. Delete removes it and every set
        logged in it, and its day goes back to to-do. Neither changes a TM that Start Week has already set from it.
      </p>
    </section>
  )
}
