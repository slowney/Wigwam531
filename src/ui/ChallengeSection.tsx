import { Link } from 'react-router'
import { canConnect } from '../db/account.ts'
import { loadChallenges, seeResults } from '../db/challenges.ts'
import { isGoing, streakOf } from '../engine/challenges.ts'
import { liftText, nameFor, resultNews, weekText } from './challengeText.ts'
import { useLive, useNow } from './hooks.ts'

/** The way in, from Progress and the group. Only once there's a group, or a record from one. */
export function ChallengeLink({ profileId }: { profileId: string }) {
  const data = useLive(() => loadChallenges(profileId), [profileId])
  if (!canConnect || !data || (data.people.length === 0 && data.results.length === 0)) return null
  const mine = data.duels.filter((d) => d.terms.from === data.account || d.terms.to === data.account)
  const asked = mine.filter((d) => d.state === 'asked' && d.terms.to === data.account).length
  const going = mine.filter(isGoing).length
  const hint = asked
    ? 'Someone challenged you'
    : going
      ? `${going} ${going === 1 ? 'duel' : 'duels'} going`
      : 'Goal duels, the group week and your record'
  return (
    <ul className="list card">
      <li>
        <Link to="/challenges" className="list-row">
          <span className="grow stack">
            <strong>Challenges</strong>
            <span className="muted small">{hint}</span>
          </span>
          <span className="chev" aria-hidden="true">
            ›
          </span>
        </Link>
      </li>
    </ul>
  )
}

/** On Home: someone's challenge, or how a duel ended. */
export function ChallengeNews({ profileId }: { profileId: string }) {
  const data = useLive(() => loadChallenges(profileId), [profileId])
  if (!data) return null
  const asked = data.duels.filter((d) => d.state === 'asked' && d.terms.to === data.account && d.from)
  const over = data.results.filter((r) => r.kind === 'duel' && !r.seen)
  return (
    <>
      {asked.map((d) => (
        <section key={d.terms.id} className="backup-banner">
          <p className="no-margin small grow">
            {d.from!.name} challenges you to a duel on {liftText(d.terms.exerciseId, d.terms.lift)}.
          </p>
          <Link to="/challenges" className="btn btn-small">
            Have a look
          </Link>
        </section>
      ))}
      {over.map((r) => (
        <section key={r.id} className="backup-banner">
          <p className="no-margin small grow">{resultNews(r)}</p>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => void seeResults([r.id])}>
            OK
          </button>
        </section>
      ))}
    </>
  )
}

/** On Home, under this week: how the group's is going. Only for those in it. */
export function GroupWeekRow({ profileId }: { profileId: string }) {
  const now = useNow(60_000)
  const data = useLive(() => loadChallenges(profileId), [profileId])
  if (!data?.weeks.some((w) => w.account === data.account)) return null
  const streak = streakOf(data.weeks, now)
  return (
    <li>
      <Link to="/challenges" className="list-row">
        <span className="grow stack">
          <strong>Group week</strong>
          <span className="muted small facts-line">
            {data.weeks.map((w) => (
              <span key={w.account}>
                {nameFor(w, data.account)} {weekText(w, now)}
              </span>
            ))}
          </span>
        </span>
        {streak > 0 && <span className="muted small num nowrap">{streak} in a row</span>}
        <span className="chev">›</span>
      </Link>
    </li>
  )
}
