import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { loadStart, type StartData } from '../../db/overview.ts'
import { type Participant, startSession } from '../../db/sessions.ts'
import { skipDay } from '../../db/weeks.ts'
import { EXTRA_DAY_NAME, isExtraDay } from '../../engine/extra.ts'
import { dayLabel, type ProgramDay } from '../../engine/program.ts'
import { BackLink, ConfirmButton } from '../components/forms.tsx'
import { useLive } from '../hooks.ts'

/** Day choices that aren't a program day or a plan: a new extra day, empty or from a saved one. */
const NEW_EXTRA = 'new-extra'
const FROM_SAVED = 'saved:'

export function StartWorkout() {
  const data = useLive(() => loadStart(), [])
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
  return <Picker {...data} />
}

function Picker(props: StartData) {
  const navigate = useNavigate()
  const { profiles, overviews } = props
  /** Extra days planned ahead. */
  const extras = (id: string) => Object.values(props.plans[id] ?? {}).filter((e) => isExtraDay(e.dayId))
  const ready = (id: string) => {
    const o = overviews[id]
    return Boolean(o?.program && !o.complete && o.pending.length > 0)
  }
  // Same group as last time, as long as they have a day to do. Anyone else
  // can still be picked for an extra one.
  const [selected, setSelected] = useState<string[]>(() => {
    const again = props.lastGroup.filter(ready)
    return again.length ? again : profiles.filter((p) => ready(p.id)).slice(0, 1).map((p) => p.id)
  })
  const [days, setDays] = useState<Record<string, string>>({})
  const [error, setError] = useState<string>()
  const [starting, setStarting] = useState(false)

  const dayFor = (id: string) => {
    const picked = days[id]
    if (picked !== undefined) return picked
    const o = overviews[id]
    return (o?.complete ? undefined : o?.pending[0]?.id) ?? extras(id)[0]?.dayId ?? NEW_EXTRA
  }
  const isProgramDay = (id: string) => overviews[id]?.pending.some((d) => d.id === dayFor(id)) ?? false
  const chosen = profiles.filter((p) => selected.includes(p.id))
  const dayNames = new Set(
    chosen.map((p) => overviews[p.id]?.program?.days.find((d) => d.id === dayFor(p.id))?.name ?? 'extra'),
  )
  const label = (day: ProgramDay | undefined) => (day ? dayLabel(day, findExercise) : '—')

  function participant(profileId: string): Participant {
    const day = dayFor(profileId)
    if (day === NEW_EXTRA) return { profileId, extra: {} }
    if (day.startsWith(FROM_SAVED)) return { profileId, extra: { savedId: day.slice(FROM_SAVED.length) } }
    return { profileId, dayId: day }
  }

  async function start() {
    setError(undefined)
    setStarting(true)
    try {
      await startSession(chosen.map((p) => participant(p.id)))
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
      <section className="card">
        <h2>Who's training?</h2>
        {profiles.map((p) => {
          const o = overviews[p.id]
          const on = selected.includes(p.id)
          const weekNumber = o?.week?.number ?? 1
          return (
            <div key={p.id} className={on ? 'person-row person-row-on' : 'person-row'}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                className={on ? 'chip chip-on person-chip' : 'chip person-chip'}
                disabled={!o?.program}
                onClick={() => setSelected(on ? selected.filter((id) => id !== p.id) : [...selected, p.id])}
              >
                <span className="dot" style={{ background: p.color }} />
                {p.name}
              </button>
              {on && o ? (
                <>
                  {isProgramDay(p.id) && (
                    <ConfirmButton
                      small
                      label="Skip"
                      confirmLabel="Skip it?"
                      onConfirm={() => {
                        const dayId = dayFor(p.id)
                        // The next pending day takes its place in the picker.
                        setDays(Object.fromEntries(Object.entries(days).filter(([id]) => id !== p.id)))
                        skipDay(p.id, dayId).catch((e: unknown) => setError((e as Error).message))
                      }}
                    />
                  )}
                  <select
                    className="input select"
                    aria-label={`${p.name}'s day`}
                    value={dayFor(p.id)}
                    onChange={(e) => setDays({ ...days, [p.id]: e.target.value })}
                  >
                    {(o.complete ? [] : o.pending).map((d, i) => (
                      <option key={d.id} value={d.id}>
                        {label(d)}
                        {i === 0 ? ' (next)' : ''}
                      </option>
                    ))}
                    <optgroup label="Extra">
                      {extras(p.id).map((e) => (
                        <option key={e.id} value={e.dayId}>
                          {e.extra?.name ?? EXTRA_DAY_NAME} (planned)
                        </option>
                      ))}
                      <option value={NEW_EXTRA}>{EXTRA_DAY_NAME}</option>
                      {props.saved.map((s) => (
                        <option key={s.id} value={FROM_SAVED + s.id}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </>
              ) : o?.complete ? (
                <Link to={`/start-week?ids=${p.id}`} className="btn btn-quiet btn-small">
                  Start Week {weekNumber + 1}
                </Link>
              ) : (
                <span className="muted small">
                  Week {weekNumber} · next {label(o?.pending[0])}
                </span>
              )}
            </div>
          )
        })}
      </section>

      {dayNames.size > 1 && (
        <p className="muted small">Not everyone is on the same day. That's fine: each person runs their own.</p>
      )}
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-big" disabled={chosen.length === 0 || starting} onClick={() => void start()}>
        Start
      </button>
    </>
  )
}
