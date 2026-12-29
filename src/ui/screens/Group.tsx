import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { findExercise, shortName } from '../../data/exercises.ts'
import { canConnect, syncOf } from '../../db/account.ts'
import { SENDER } from '../../db/connection.ts'
import type { ProfileRow } from '../../db/db.ts'
import { loadFollowed } from '../../db/following.ts'
import {
  acceptInvitation,
  createGroup,
  declineInvitation,
  invite,
  leaveGroup,
  loadGroupState,
  removeFromGroup,
  renameGroup,
  settleGroup,
  type Group as GroupData,
  type GroupGuest,
  type GroupPerson,
  type Invitation,
} from '../../db/group.ts'
import { setShowsTraining } from '../../db/together.ts'
import type { CardLift } from '../../engine/card.ts'
import { ConfirmButton, MenuItem, Segmented, TextInput } from '../components/forms.tsx'
import { FollowSheet } from '../components/FollowSheet.tsx'
import { ChallengeLink } from '../ChallengeSection.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { formatDate, listed } from '../format.ts'
import { useLive } from '../hooks.ts'
import { Chev } from '../icons.tsx'
import { useMe } from '../me.ts'
import { NoticesSection } from '../NoticesSection.tsx'
import { VERSION_TEXT } from './FollowedProgram.tsx'

/**
 * Does something in the group, then tells the server. Without a connection it's
 * still done here and goes out later, so that isn't a failure.
 */
function useSend() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [note, setNote] = useState<string>()
  async function send(work: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError(undefined)
    setNote(undefined)
    let done = false
    try {
      await work()
      done = true
      // The server has to know they're in before their numbers can follow.
      await syncOf()()
        .then(() => settleGroup())
        .catch(() => setNote("Couldn't reach the server. It goes out when there's a connection."))
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
    return done
  }
  const said = (
    <>
      {error && <p className="error">{error}</p>}
      {note && <p className="muted small">{note}</p>}
    </>
  )
  return { busy, send, said }
}

/** The people who train together: their numbers, the leader's program, and who's in. */
export function Group() {
  const me = useMe()
  const data = useLive(async () => ({ ...(await loadGroupState(me.id)), followed: await loadFollowed(me.id) }), [me.id])
  // Someone may have trained, or answered, since this was last open.
  const connected = data?.connected
  useEffect(() => {
    if (connected) void syncOf()().catch(() => {})
  }, [connected])
  if (!data) return null
  const { group, invitation, email, followed } = data

  if (group) {
    return (
      <>
        <h1>{group.name}</h1>
        {group.waiting && <p className="muted small">You're in as soon as the server has heard. That takes a connection.</p>}
        {group.people.length > 1 && <Numbers people={group.people} />}
        {group.people.length > 0 && <People group={group} />}
        <ChallengeLink profileId={me.id} />
        <NoticesSection profileId={me.id} />
        <SharedProgram profileId={me.id} group={group} version={followed?.version} />
        {group.leads && <Invite group={group} />}
        <WhatIsShared me={me} />
        <Leave group={group} />
      </>
    )
  }
  return (
    <>
      <h1>Garage group</h1>
      {!data.connected ? (
        <section className="card">
          <p>
            Everyone who trains together, each on their own phone. You see each other's TMs, e1RMs and best sets, and can all follow one
            program.
          </p>
          <p className="muted small">
            {canConnect ? 'It works through your account, so automatic backup has to be on first.' : "It isn't available in this version."}
          </p>
          {canConnect && (
            <Link to="/settings/account" className="btn">
              Turn on automatic backup
            </Link>
          )}
        </section>
      ) : invitation ? (
        <Asked invitation={invitation} />
      ) : (
        <Start email={email} />
      )}
    </>
  )
}

const SHARED = "your name, color and what your program is called, how many weeks you've finished, and each main lift's TM, e1RM and best set"
const TOLD = SENDER ? " Their phones can tell them about your new bests, unless you turn that off on the group's page." : ''
const PRIVATE = `While you train, they see your day (its lifts, sets and percentages, and the accessories you picked) and can join you or do the same day, unless you turn that off on the group's page. Once someone trains with you, your sets go to the group too as you log them, until you're done. In a challenge, everyone sees your goal in it, where you started and how you're doing.${TOLD} Nothing else is shared: not your bodyweight, notes, other goals or older sets. Anyone in the group could look up the email address of your account, though.`

function Asked({ invitation }: { invitation: Invitation }) {
  const { busy, send, said } = useSend()
  const { groupId, group, from } = invitation
  return (
    <section className="card">
      <p>
        <strong>{from}</strong> invited you to <strong>{group}</strong>.
      </p>
      <p>If you join, everyone in it sees {SHARED}. You see theirs.</p>
      <p className="muted small">
        {PRIVATE} You can leave any time, and your training stays with you.
      </p>
      {said}
      <div className="actions">
        <button type="button" className="btn grow" disabled={busy} onClick={() => void send(() => acceptInvitation(groupId))}>
          {busy ? 'One moment…' : 'Join'}
        </button>
        <ConfirmButton label="No thanks" confirmLabel="Tap again to say no" onConfirm={() => void send(() => declineInvitation(groupId))} />
      </div>
    </section>
  )
}

function Start({ email }: { email?: string }) {
  const [name, setName] = useState('Garage')
  const { busy, send, said } = useSend()
  return (
    <>
      <section className="card">
        <h2>Invited by someone?</h2>
        <p className="muted small no-margin">
          The invitation shows up here and on Home. They need the address you're signed in with: <strong>{email}</strong>
        </p>
      </section>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault()
          void send(() => createGroup(name))
        }}
      >
        <h2>Start one</h2>
        <p className="muted small">
          You lead it: you invite people, and they can follow your program from their own phones. Everyone in it sees {SHARED}. {PRIVATE}
        </p>
        <TextInput label="What to call it" value={name} onChange={setName} />
        {said}
        <button type="submit" className="btn btn-big" disabled={busy || !name.trim()}>
          {busy ? 'One moment…' : 'Start the group'}
        </button>
      </form>
    </>
  )
}

const MEASURES = [
  { value: 'e1rm', label: 'e1RM' },
  { value: 'tm', label: 'TM' },
  { value: 'best', label: 'Best' },
] as const
type Measure = (typeof MEASURES)[number]['value']

const liftName = (l: CardLift) => (findExercise(l.exerciseId) ? shortName(l.exerciseId) : (l.name ?? l.exerciseId))

/** The main lifts side by side. Nobody is ranked: people of different sizes and years aren't in a race. */
function Numbers({ people }: { people: GroupPerson[] }) {
  const [measure, setMeasure] = useState<Measure>('e1rm')
  const lifts = new Map(people.flatMap((p) => p.lifts).map((l) => [l.exerciseId, liftName(l)]))
  if (lifts.size === 0) return null
  const cell = (lift: CardLift | undefined) => {
    if (measure !== 'best') return lift?.[measure] ?? '–'
    return lift?.best ? (
      <span className="stack">
        <span>{lift.best.e1rm}</span>
        <span className="muted small nowrap">
          {lift.best.weight} × {lift.best.reps}
        </span>
        <span className="muted small nowrap">{formatDate(lift.best.at)}</span>
      </span>
    ) : (
      '–'
    )
  }
  return (
    <section className="card">
      <Segmented label="Compare" value={measure} onChange={setMeasure} options={MEASURES} />
      <div className="group-numbers">
        <table className="rep-table">
          <thead>
            <tr>
              <th scope="col" aria-label="Lift" />
              {people.map((p) => (
                <th key={p.account} scope="col">
                  <span className="group-name">
                    <span className="dot dot-small" style={{ background: p.color }} />
                    <span>{p.mine ? 'You' : p.name}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...lifts].map(([exerciseId, name]) => (
              <tr key={exerciseId}>
                <th scope="row">{name}</th>
                {people.map((p) => (
                  <td key={p.account} className="num">
                    {cell(p.lifts.find((l) => l.exerciseId === exerciseId))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small no-margin">
        {measure === 'e1rm'
          ? 'From the last week each of you trained the lift.'
          : measure === 'tm'
            ? 'Training maxes, as they are now.'
            : 'The best e1RM ever, and the set it came from.'}
      </p>
    </section>
  )
}

function People({ group }: { group: GroupData }) {
  const [open, setOpen] = useState<GroupPerson>()
  return (
    <section className="card">
      <h2>Who's in it</h2>
      <ul className="list">
        {group.people.map((p) => {
          const line = (
            <>
              <span className="dot" style={{ background: p.color }} />
              <span className="grow stack">
                <span>
                  {p.name}
                  {p.mine ? ' (you)' : ''}
                  {p.leads && <span className="badge group-badge">Leader</span>}
                </span>
                <span className="muted small">
                  {p.weeks} {p.weeks === 1 ? 'week' : 'weeks'} finished
                  {p.program ? ` · ${p.follows ? `follows ${group.leads ? 'your' : `${group.leader}'s`} program` : p.program}` : ''}
                </span>
              </span>
            </>
          )
          return (
            <li key={p.account}>
              {group.leads && !p.mine ? (
                <button type="button" className="picker-item" onClick={() => setOpen(p)}>
                  {line}
                  <Chev />
                </button>
              ) : (
                <div className="picker-item">{line}</div>
              )}
            </li>
          )
        })}
      </ul>
      {open && <PersonSheet groupId={group.id} person={open} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

function PersonSheet({ groupId, person, onClose }: { groupId: string; person: GroupPerson; onClose: () => void }) {
  const { send, said } = useSend()
  return (
    <Sheet title={person.name} onClose={onClose}>
      <div className="menu">
        <MenuItem
          label={`Take ${person.name} out of the group`}
          hint="They keep their training and the program they're running, and stop seeing everyone's numbers."
          confirm={`Tap again to take ${person.name} out`}
          onClick={() => void send(() => removeFromGroup(groupId, { account: person.account })).then((done) => done && onClose())}
        />
      </div>
      {said}
    </Sheet>
  )
}

function SharedProgram(props: { profileId: string; group: GroupData; version?: 'none' | 'ready' | 'afterWorkout' | 'needsUpdate' }) {
  const { group, version, profileId } = props
  const [following, setFollowing] = useState(false)
  const followers = group.people.filter((p) => p.follows).map((p) => p.name)
  if (!group.leads && !group.program) return null
  return (
    <section className="card">
      <h2>Program</h2>
      {group.leads ? (
        <>
          <p className="muted small">
            {followers.length > 0
              ? `${listed(followers)} ${followers.length === 1 ? 'follows' : 'follow'} yours, and ${followers.length === 1 ? 'gets' : 'get'} every change you make to it.`
              : 'Anyone in the group can follow yours. Nobody does yet.'}
          </p>
          <Link to="/profile/program" className="btn btn-quiet btn-small">
            Your program
          </Link>
        </>
      ) : group.follows ? (
        <>
          <p className="no-margin">You follow {group.leader}'s program.</p>
          {(version === 'afterWorkout' || version === 'needsUpdate') && <p className="small warn-text">{VERSION_TEXT[version]}</p>}
          <p className="muted small">Change a lift just for you, or go your own way, on the program screen.</p>
          <Link to="/profile/program" className="btn btn-quiet btn-small">
            The program
          </Link>
        </>
      ) : (
        <>
          <p>
            {group.leader} runs <strong>{group.program}</strong>. Follow it, and you get every change {group.leader} makes to it.
          </p>
          <button type="button" className="btn" onClick={() => setFollowing(true)}>
            Follow {group.leader}'s program
          </button>
        </>
      )}
      {following && <FollowSheet profileId={profileId} groupId={group.id} leader={group.leader} onClose={() => setFollowing(false)} />}
    </section>
  )
}

const ANSWERS: Record<GroupGuest['answer'], string> = {
  none: 'No answer yet',
  no: 'Said no',
  yes: "Said yes. They're in once they tap Join in the app",
}

/** For the leader: asking someone, and who hasn't answered. */
function Invite({ group }: { group: GroupData }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const { busy, send, said } = useSend()
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (await send(() => invite(group.id, { name, email }))) {
      setName('')
      setEmail('')
    }
  }
  return (
    <form className="card" onSubmit={(e) => void submit(e)}>
      <h2>Invite someone</h2>
      <p className="muted small">
        They need automatic backup on their own phone, signed in with this address. The invitation shows up on their Home. The backup
        service, Dexie Cloud, emails them too, but they can ignore that and answer in the app.
      </p>
      <TextInput label="Name" value={name} onChange={setName} />
      <TextInput
        label="Email"
        value={email}
        onChange={setEmail}
        input={{ type: 'email', inputMode: 'email', autoCapitalize: 'none', autoCorrect: 'off' }}
      />
      {said}
      <button type="submit" className="btn" disabled={busy || !name.trim() || !email.trim()}>
        {busy ? 'One moment…' : 'Invite'}
      </button>
      {group.guests.length > 0 && (
        <>
          <span className="label section-label">Invited</span>
          <ul className="list">
            {group.guests.map((g) => (
              <li key={g.id} className="row">
                <span className="grow stack">
                  <span>{g.name}</span>
                  <span className="muted small">
                    {g.email && (
                      <>
                        {g.email}
                        <br />
                      </>
                    )}
                    {ANSWERS[g.answer]}
                  </span>
                </span>
                <ConfirmButton
                  small
                  label={g.answer === 'no' ? 'Clear' : 'Take back'}
                  confirmLabel="Sure?"
                  onConfirm={() => void send(() => removeFromGroup(group.id, g))}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </form>
  )
}

function WhatIsShared({ me }: { me: ProfileRow }) {
  return (
    <section className="card">
      <h2>What the others see</h2>
      <label className="toggle notice-kind">
        <input type="checkbox" checked={!me.quietTraining} onChange={(e) => void setShowsTraining(me.id, e.target.checked)} />
        <span className="grow stack">
          <span>Show when I'm training</span>
          <span className="muted small">
            So they can join you, or do your day at their own weights: they see its lifts, sets and percentages. Turned off, they only see it when you train with them. Your finished weeks and bests still show.
          </span>
        </span>
      </label>
      <details className="archived">
        <summary>Everything they can see</summary>
        <p className="muted small no-margin">
          Everyone in the group sees {SHARED}. {PRIVATE}
        </p>
      </details>
    </section>
  )
}

function Leave({ group }: { group: GroupData }) {
  const { send, said } = useSend()
  const [name, setName] = useState<string>()
  return (
    <section className="card">
      <h2>The group</h2>
      {name !== undefined ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void send(() => renameGroup(group.id, name)).then((done) => done && setName(undefined))
          }}
        >
          <TextInput label="What to call it" value={name} onChange={setName} />
          <button type="submit" className="btn" disabled={!name.trim()}>
            Save
          </button>
        </form>
      ) : (
        <div className="menu">
          {group.leads ? (
            <>
              <MenuItem label="Rename" onClick={() => setName(group.name)} />
              <MenuItem
                label="End the group"
                hint="For everyone. They keep their training and the program they're running."
                confirm="Tap again to end it for everyone"
                onClick={() => void send(() => leaveGroup(group.id))}
              />
            </>
          ) : (
            <MenuItem
              label="Leave"
              hint={`Your numbers go from the group.${group.follows ? ' The program stays as it is now, and is yours to change.' : ''} Your training isn't touched.`}
              confirm="Tap again to leave"
              onClick={() => void send(() => leaveGroup(group.id))}
            />
          )}
        </div>
      )}
      {said}
    </section>
  )
}
