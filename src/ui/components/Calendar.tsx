import { useState } from 'react'
import { Link } from 'react-router'
import { activityName, EFFORTS } from '../../data/conditioning.ts'
import { loadCalendar } from '../../db/history.ts'
import { dayKey, monthGrid, monthOf, monthStart } from '../../engine/calendar.ts'
import { useLive } from '../hooks.ts'
import { Icon } from '../icons.tsx'

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

const longDate = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

/** A month of training: a bar for lifting, a ring for conditioning, a star where there was a PR. */
export function Calendar({ profileId }: { profileId: string }) {
  const today = Date.now()
  const [month, setMonth] = useState(() => monthOf(today))
  const [picked, setPicked] = useState<string>()
  const data = useLive(() => loadCalendar(profileId), [profileId])
  if (!data || data.firstAt === undefined) return null
  const chosen = picked ? data.days[picked] : undefined
  const step = (by: number) => {
    setMonth(month + by)
    setPicked(undefined)
  }

  return (
    <section className="calendar" aria-label="Calendar">
      <div className="pager">
        <button type="button" className="btn btn-quiet step" aria-label="Month before" disabled={month <= monthOf(data.firstAt)} onClick={() => step(-1)}>
          ‹
        </button>
        <strong className="grow center">
          {new Date(monthStart(month)).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </strong>
        <button type="button" className="btn btn-quiet step" aria-label="Month after" disabled={month >= monthOf(today)} onClick={() => step(1)}>
          ›
        </button>
      </div>
      <div className="cal-grid cal-head" aria-hidden="true">
        {WEEKDAYS.map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      {monthGrid(month).map((week) => (
        <div key={week[0]!.key} className="cal-grid">
          {week.map(({ key, day, outside }) => {
            const here = outside ? undefined : data.days[key]
            const look = `cal-day${key === dayKey(today) ? ' cal-today' : ''}${key === picked ? ' cal-picked' : ''}`
            if (outside) return <span key={key} className="cal-day" />
            if (!here) {
              return (
                <span key={key} className={`${look} cal-empty`}>
                  <span className="num">{day}</span>
                </span>
              )
            }
            const [lifted, cardio, pr] = [here.workouts.length > 0, here.conditioning.length > 0, here.workouts.some((w) => w.prs > 0)]
            return (
              <button
                key={key}
                type="button"
                className={look}
                aria-pressed={key === picked}
                aria-label={`${day}: ${[lifted && 'lifting', cardio && 'conditioning', pr && 'a PR'].filter(Boolean).join(', ')}`}
                onClick={() => setPicked(key === picked ? undefined : key)}
              >
                <span className="num">{day}</span>
                <span className="cal-marks">
                  {lifted && (pr ? <Icon name="star" size="0.75rem" /> : <span className="cal-lift" />)}
                  {cardio && <span className="cal-cardio" />}
                </span>
              </button>
            )
          })}
        </div>
      ))}
      <div className="chart-legend cal-legend">
        <span className="chart-key">
          <span className="cal-lift" /> Lifting
        </span>
        <span className="chart-key cal-star">
          <Icon name="star" size="0.75rem" /> with a PR
        </span>
        <span className="chart-key">
          <span className="cal-cardio" /> Conditioning
        </span>
      </div>

      {chosen && (
        <div className="card">
          <h2>{longDate((chosen.workouts[0]?.at ?? chosen.conditioning[0]?.at)!)}</h2>
          <ul className="list">
            {chosen.workouts.map((w) => (
              <li key={w.sessionId}>
                <Link to={`/sessions/${w.sessionId}`} className="list-row workout-row">
                  <span className="grow stack">
                    <strong>{w.name}</strong>
                    <span className="muted small">
                      {w.sets} {w.sets === 1 ? 'set' : 'sets'}
                      {w.prs > 0 && `, ${w.prs} ${w.prs === 1 ? 'PR' : 'PRs'}`}
                    </span>
                  </span>
                  <span className="chev">›</span>
                </Link>
              </li>
            ))}
            {chosen.conditioning.map((c) => (
              <li key={c.id} className="row">
                <span className="grow stack">
                  <span>
                    {activityName(c.activity)}, {c.minutes} min
                  </span>
                  <span className="muted small">
                    {EFFORTS[c.effort].name} conditioning{c.note ? ` · ${c.note}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
