import { Link } from 'react-router'
import { exerciseName } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { canConnect } from '../db/account.ts'
import { loadFollowed, loadProgramNews, markNewsSeen } from '../db/following.ts'
import { forgetLostGroup, loadGroupState, loadLostGroup } from '../db/group.ts'
import { changeText, listed } from './format.ts'
import { useLive } from './hooks.ts'
import { VERSION_TEXT } from './screens/FollowedProgram.tsx'

export const peopleText = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`

/** The way into the group, from Settings and from Progress. On Progress only once there is one. */
export function GroupLink({ profileId, always }: { profileId: string; always?: boolean }) {
  const state = useLive(() => loadGroupState(profileId), [profileId])
  if (!canConnect || !state) return null
  const { group, invitation } = state
  if (!group && !always) return null
  const hint = group
    ? group.people.length > 1
      ? `${peopleText(group.people.length)}: everyone's TMs, e1RMs and best sets`
      : 'Only you so far'
    : invitation
      ? `${invitation.from} invited you to ${invitation.group}`
      : 'See each other’s numbers and share a program, each on your own phone'
  return (
    <ul className="list card">
      <li>
        <Link to="/group" className="list-row">
          <span className="grow stack">
            <strong>{group?.name ?? 'Garage group'}</strong>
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

const SHOWN = 6

/** On Home: an invitation, or what the group's leader changed. */
export function GroupNews({ profileId }: { profileId: string }) {
  const data = useLive(
    async () => ({
      state: await loadGroupState(profileId),
      news: await loadProgramNews(profileId),
      version: (await loadFollowed(profileId))?.version,
      lost: await loadLostGroup(),
    }),
    [profileId],
  )
  if (!data) return null
  const { state, news, version, lost } = data
  const leader = state.group?.leader ?? 'Your group'
  return (
    <>
      {state.invitation && !state.group && (
        <section className="backup-banner">
          <p className="no-margin small grow">
            {state.invitation.from} invited you to {state.invitation.group}.
          </p>
          <Link to="/group" className="btn btn-small">
            Have a look
          </Link>
        </section>
      )}
      {lost && (
        <section className="backup-banner">
          <p className="no-margin small grow">
            You're not in the group any more, so the program you followed is your own now, just as it was. Nothing you logged changed.
          </p>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => void forgetLostGroup()}>
            OK
          </button>
        </section>
      )}
      {version === 'needsUpdate' && (
        <section className="backup-banner">
          <p className="no-margin small grow">
            {leader} changed the program. {VERSION_TEXT.needsUpdate}
          </p>
        </section>
      )}
      {news && (
        <section className="card">
          <h2>{leader} changed the program</h2>
          <ul className="plain-list small">
            {news.changes.slice(0, SHOWN).map((c, i) => (
              <li key={i}>{changeText(c, exerciseName, findScheme)}</li>
            ))}
            {news.changes.length > SHOWN && <li className="muted">and {news.changes.length - SHOWN} more</li>}
          </ul>
          {news.missing.length > 0 && (
            <p className="small warn-text">
              It needs a TM for {listed(news.missing.map(exerciseName))}. <Link to="/profile">Set {news.missing.length === 1 ? 'it' : 'them'}</Link>
            </p>
          )}
          <div className="actions">
            <button type="button" className="btn btn-quiet grow" onClick={() => void markNewsSeen(profileId)}>
              Got it
            </button>
            <Link to="/profile/program" className="btn btn-quiet grow">
              Show it
            </Link>
          </div>
        </section>
      )}
    </>
  )
}
