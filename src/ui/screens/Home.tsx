import { useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { loadHome, type HomeData } from '../../db/overview.ts'
import { planDay } from '../../db/plans.ts'
import { startSession } from '../../db/sessions.ts'
import { loadTogether } from '../../db/together.ts'
import { skipDay, weekState, type WeekOverview } from '../../db/weeks.ts'
import { dayLabel, type ProgramDay } from '../../engine/program.ts'
import { statusOf } from '../../engine/week.ts'
import { AccountReminder } from '../AccountSection.tsx'
import { ChallengeNews, GroupWeekRow } from '../ChallengeSection.tsx'
import { GroupNews } from '../GroupSection.tsx'
import { BackupReminder } from '../BackupPrompt.tsx'
import { ConditioningCard } from '../components/Conditioning.tsx'
import { MenuItem } from '../components/forms.tsx'
import { JoinSheet, whoText } from '../components/JoinSheet.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { clock, plannedLine } from '../format.ts'
import { useLive, useNow } from '../hooks.ts'
import { Chev, Icon } from '../icons.tsx'
import { Wordmark } from '../Mark.tsx'
import { useMe } from '../me.ts'

function weekLine(o: WeekOverview): string {
  if (!o.program) return 'No program'
  const done = o.program.days.filter((d) => o.week && statusOf(weekState(o.week), d.id) === 'done').length
  const type = o.week?.type === 'deload' ? 'Deload · ' : o.week?.type === 'tmTest' ? 'TM test · ' : ''
  return `${type}${done} of ${o.program.days.length} days done`
}

/** One dot per program day: filled done, ringed to do, dashed skipped. */
function WeekDots({ overview, color }: { overview: WeekOverview; color: string }) {
  if (!overview.program) return null
  const state = overview.week ? weekState(overview.week) : undefined
  return (
    <span className="week-dots" aria-hidden="true">
      {overview.program.days.map((d) => {
        const status = state ? statusOf(state, d.id) : 'pending'
        return <span key={d.id} className={`week-dot week-dot-${status}`} style={{ '--person': color } as CSSProperties} />
      })}
    </span>
  )
}

export function Home() {
  const me = useMe()
  // What's next depends on the time too, and the app can sit open overnight.
  const hour = Math.floor(useNow(60_000) / 3_600_000)
  const data = useLive(() => loadHome(me.id), [me.id, hour])
  if (!data) return null
  const { overview, active } = data
  const next = overview.complete ? undefined : overview.pending[0]

  return (
    <>
      <Wordmark />

      {!active && <Training profileId={me.id} />}
      {active && (
        <Link to="/session" className="card card-live">
          <span className="grow stack">
            <strong>Workout in progress</strong>
            <span className="muted small">
              Started {clock(active.startedAt)}
            </span>
          </span>
          <span className="btn btn-small">Resume</span>
        </Link>
      )}

      <GroupNews profileId={me.id} />
      <ChallengeNews profileId={me.id} />
      <AccountReminder />
      <BackupReminder />

      {!active && next && data.timeOff && (
        <section className="card today">
          <h2 className="today-title">Welcome back</h2>
          <p className="muted small">
            It's been {data.timeOff.weeks} weeks. Start a new week and your TMs come back about {data.timeOff.pct}% lighter, or carry on
            where you were.
          </p>
          <Link to="/start-week" className="btn btn-big">
            Start Week {(overview.week?.number ?? 1) + 1}
          </Link>
          <Link to="/workout" className="btn btn-quiet btn-wide today-other">
            Carry on with Week {overview.week?.number ?? 1}
          </Link>
        </section>
      )}
      {!active && next && !data.timeOff && <Today profileId={me.id} day={next} plans={data.plans} />}
      {!active && overview.complete && (
        <section className="card today">
          <h2 className="today-title">Week {overview.week?.number ?? 1} done</h2>
          <p className="muted small">Look over your TMs and start the next one, or add something on top.</p>
          <Link to="/start-week" className="btn btn-big">
            Start Week {(overview.week?.number ?? 1) + 1}
          </Link>
          <Link to="/workout" className="btn btn-quiet btn-wide today-other">
            Do an extra day
          </Link>
        </section>
      )}

      {data.conditioning && <ConditioningCard profileId={me.id} data={data.conditioning} />}

      <ul className="list card">
        <li>
          <Link to="/week" className="list-row">
            <span className="grow stack">
              <strong>Week {overview.week?.number ?? 1}</strong>
              <span className="muted small">{weekLine(overview)}</span>
            </span>
            <WeekDots overview={overview} color={me.color} />
            <Chev />
          </Link>
        </li>
        <GroupWeekRow profileId={me.id} />
      </ul>
    </>
  )
}

/** Others in the group who are at it right now, to join. */
function Training({ profileId }: { profileId: string }) {
  const together = useLive(() => loadTogether(), [])
  // By the workout it was opened for: more people can join it, or start one of their own, meanwhile.
  const [joining, setJoining] = useState<string>()
  return (
    <>
      {together?.joinable.map((people) => {
        const first = people[0]!
        return (
          <section key={first.workout} className="card card-live">
            <span className="grow stack">
              <strong>
                {whoText(people)} {people.length > 1 ? 'are' : 'is'} training
              </strong>
              <span className="muted small">
                {first.day} · started {clock(first.startedAt)}
              </span>
            </span>
            <button type="button" className="btn btn-small" onClick={() => setJoining(first.workout)}>
              Join
            </button>
            {joining === first.workout && <JoinSheet profileId={profileId} people={people} onClose={() => setJoining(undefined)} />}
          </section>
        )
      })}
    </>
  )
}

/** The next day to do, and the one tap that starts it. */
function Today(props: { profileId: string; day: ProgramDay; plans: HomeData['plans'] }) {
  const { profileId, day } = props
  const navigate = useNavigate()
  const [options, setOptions] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string>()
  const name = dayLabel(day, findExercise)
  const plan = props.plans[day.id]

  async function start() {
    setError(undefined)
    setStarting(true)
    try {
      await startSession([{ profileId, dayId: day.id }])
      navigate('/session')
    } catch (e) {
      setError((e as Error).message)
      setStarting(false)
    }
  }

  return (
    <section className="card today">
      <h2 className="today-title">Today</h2>
      <button type="button" className="today-day" onClick={() => setOptions(true)}>
        <span className="grow stack">
          <strong>{name}</strong>
          {plan && <span className="muted small">{plannedLine(plan.accessories, findExercise)}</span>}
        </span>
        <Icon name="more" label="Plan or skip" />
      </button>
      <button type="button" className="btn btn-big" disabled={starting} onClick={() => void start()}>
        <Icon name="barbell" size="1.5rem" />
        Start workout
      </button>
      <Link to="/workout" className="btn btn-quiet btn-wide today-other">
        Do a different day
      </Link>
      {error && <p className="error">{error}</p>}

      {options && (
        <Sheet title={name} onClose={() => setOptions(false)}>
          <div className="menu">
            <MenuItem
              label={plan ? 'Edit the plan' : 'Plan this day'}
              hint="Pick accessories and swaps ahead of time"
              onClick={() => void planDay(profileId, day.id).then((id) => navigate(`/plan/${id}`))}
            />
            <MenuItem
              label="Skip this day"
              hint="Its lifts keep their TMs. The week page can bring it back."
              confirm="Tap again to skip it"
              onClick={() => {
                setOptions(false)
                void skipDay(profileId, day.id)
              }}
            />
          </div>
        </Sheet>
      )}
    </section>
  )
}
