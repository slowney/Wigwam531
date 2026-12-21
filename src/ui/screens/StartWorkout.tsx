import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { findExercise, shortName } from '../../data/exercises.ts'
import { loadStart, type StartData } from '../../db/overview.ts'
import { type Participant, startSession } from '../../db/sessions.ts'
import { EXTRA_DAY_NAME, isExtraDay } from '../../engine/extra.ts'
import { dayLabel } from '../../engine/program.ts'
import { BackLink, ChoiceList } from '../components/forms.tsx'
import { plannedLine } from '../format.ts'
import { useLive } from '../hooks.ts'
import { useMe } from '../me.ts'

/** Choices that aren't a program day or a plan: a new extra day, empty or from a saved one. */
const NEW_EXTRA = 'new-extra'
const FROM_SAVED = 'saved:'

/** Any day but the next one, which Home starts by itself: another of the week's, or an extra. */
export function StartWorkout() {
  const me = useMe()
  const data = useLive(() => loadStart(me.id), [me.id])
  if (!data) return null

  if (data.active) {
    return (
      <>
        <h1>Start workout</h1>
        <p className="muted">A workout is already going.</p>
        <Link to="/session" className="btn btn-big">
          Resume it
        </Link>
      </>
    )
  }
  return <Picker profileId={me.id} {...data} />
}

function Picker(props: StartData & { profileId: string }) {
  const navigate = useNavigate()
  const { overview, plans, profileId } = props
  const days = overview.complete ? [] : overview.pending
  /** Extra days planned ahead. */
  const extras = Object.values(plans).filter((e) => isExtraDay(e.dayId))
  const [picked, setPicked] = useState<string>()
  const [error, setError] = useState<string>()
  const [starting, setStarting] = useState(false)
  const chosen = picked ?? days[0]?.id ?? extras[0]?.dayId ?? NEW_EXTRA

  function participant(): Participant {
    if (chosen === NEW_EXTRA) return { profileId, extra: {} }
    if (chosen.startsWith(FROM_SAVED)) return { profileId, extra: { savedId: chosen.slice(FROM_SAVED.length) } }
    return { profileId, dayId: chosen }
  }

  async function start() {
    setError(undefined)
    setStarting(true)
    try {
      await startSession([participant()])
      navigate('/session', { replace: true })
    } catch (e) {
      setError((e as Error).message)
      setStarting(false)
    }
  }

  return (
    <>
      <BackLink to="/" label="Home" />
      <h1>Start workout</h1>
      {days.length > 0 && (
        <section className="card">
          <h2>This week</h2>
          <ChoiceList
            label="This week's days"
            value={chosen}
            onChange={setPicked}
            options={days.map((d, i) => ({
              value: d.id,
              title: `${dayLabel(d, findExercise)}${i === 0 ? ' (next)' : ''}`,
              ...(plans[d.id] ? { description: plannedLine(plans[d.id]!.accessories, findExercise) } : {}),
            }))}
          />
        </section>
      )}
      <section className="card">
        <h2>On top of the week</h2>
        <ChoiceList
          label="Extra days"
          value={chosen}
          onChange={setPicked}
          options={[
            ...extras.map((e) => ({
              value: e.dayId,
              title: e.extra?.name ?? EXTRA_DAY_NAME,
              description: plannedLine(e.accessories, findExercise),
            })),
            ...props.saved.map((s) => ({
              value: FROM_SAVED + s.id,
              title: s.name,
              description: s.items.map((i) => shortName(i.exerciseId)).join(', '),
            })),
            { value: NEW_EXTRA, title: EXTRA_DAY_NAME, description: 'Empty, to fill with whatever you feel like.' },
          ]}
        />
      </section>

      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-big" disabled={starting} onClick={() => void start()}>
        Start
      </button>
    </>
  )
}
