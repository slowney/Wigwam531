import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { clearDuel, joinWeeks, leaveWeeks, loadChallenges, seeResults, setWeekGoal, sitOut, type Challenges as Data } from '../../db/challenges.ts'
import type { ResultRow } from '../../db/db.ts'
import { loadGroupState } from '../../db/group.ts'
import { bestOf, isGoing, stretchOf, streakOf, tallyOf, thisWeek, TIE, weekKey, type Duel, type DuelPart, type Owned, type WeekPart } from '../../engine/challenges.ts'
import { liftText, nameFor, resultDetail, resultTitle, sharedLifts, tallyText, timeLeft, weekText } from '../challengeText.ts'
import { AnswerSheet, AskSheet, DuelMenu, sayNo, useAct } from '../components/DuelSheets.tsx'
import { BackLink, ConfirmButton, MenuItem, Stepper } from '../components/forms.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { formatDate, listed } from '../format.ts'
import { useLive, useNow } from '../hooks.ts'
import { Icon } from '../icons.tsx'
import { useMe } from '../me.ts'
import { NoticesHint } from '../NoticesSection.tsx'

/** Friendly competition with the group: duels, the group week, and how it all went. */
export function Challenges() {
  const me = useMe()
  // Duels and weeks end by the clock.
  const now = useNow(60_000)
  const hour = Math.floor(now / 3_600_000)
  const data = useLive(async () => ({ ...(await loadChallenges(me.id)), card: (await loadGroupState(me.id)).group?.people.find((p) => p.mine) }), [me.id, hour])
  const [asking, setAsking] = useState(false)
  const fresh = data?.results.filter((r) => r.kind === 'duel' && !r.seen).map((r) => r.id).join()
  useEffect(() => {
    if (fresh) void seeResults(fresh.split(','))
  }, [fresh])
  if (!data) return null
  const { account, state, people, duels, results } = data
  const isMine = (d: Duel) => account !== undefined && (d.terms.from === account || d.terms.to === account)
  // One that needs an answer comes first.
  const toAnswer = (d: Duel) => d.state === 'asked' && d.terms.to === account
  const mine = duels.filter(isMine).sort((a, b) => Number(toAnswer(b)) - Number(toAnswer(a)))
  const others = duels.filter((d) => !isMine(d) && (isGoing(d) || d.state === 'over'))

  return (
    <>
      <BackLink to="/progress" label="Progress" />
      <h1>Challenges</h1>
      {state === 'none' && (
        <section className="card">
          <p>Goal duels, a group week and calling your shot, with the people you train with. Nobody's weights are compared: everyone goes after a goal of their own.</p>
          <Link to="/group" className="btn">
            Your garage group
          </Link>
        </section>
      )}
      {state === 'waiting' && (
        <p className="muted">
          Not yet: {data.leader ?? 'the leader'}'s phone has to have this version of the app and be opened once. Then it works here too.
        </p>
      )}
      {data.newer.length > 0 && (
        <p className="muted small">
          {listed(data.newer)} {data.newer.length > 1 ? 'have' : 'has'} a newer version of the app. Close and reopen this one to see everything.
        </p>
      )}
      {mine.map((d) => (
        <MyDuel key={d.terms.id} duel={d} account={account!} profileId={me.id} names={new Map(people.map((p) => [p.account, p.name]))} now={now} />
      ))}
      {state === 'ready' && people.length > 0 && (
        <button type="button" className={`btn btn-big challenge-new${mine.some(isGoing) ? ' btn-quiet' : ''}`} onClick={() => setAsking(true)}>
          Challenge someone to a duel
        </button>
      )}
      {state === 'ready' && people.length === 0 && <p className="muted">There's nobody else in the group yet to challenge.</p>}
      {state === 'ready' && <GroupWeek data={data} now={now} />}
      {others.length > 0 && <h2>Between the others</h2>}
      {others.map((d) => (
        <DuelCard key={d.terms.id} duel={d} account={account} now={now} />
      ))}
      <NoticesHint profileId={me.id} />
      <Record results={results} />
      {state === 'ready' && people.length > 0 && (
        <p className="muted small">When you train together, you can also call your shot: say how many reps you'll get on a + set, and the closest wins.</p>
      )}
      {asking && (
        <AskSheet profileId={me.id} people={people} liftsWith={(p) => sharedLifts(data.card?.lifts ?? [], p)} onClose={() => setAsking(false)} />
      )}
    </>
  )
}

function MyDuel(props: { duel: Duel; account: string; profileId: string; names: Map<string, string>; now: number }) {
  const { duel, account, now } = props
  const [open, setOpen] = useState(false)
  const { busy, act, said } = useAct()
  const { terms, state } = duel
  const asked = terms.from === account
  const other = asked ? duel.to : duel.from
  const lift = liftText(terms.exerciseId, terms.lift)

  if (isGoing(duel)) {
    return (
      <>
        <DuelCard duel={duel} account={account} now={now} onMenu={state === 'waiting' ? undefined : () => setOpen(true)} />
        {open && <DuelMenu duel={duel} account={account} onClose={() => setOpen(false)} />}
      </>
    )
  }
  if (state === 'asked' && !asked) {
    return (
      <section className="card card-live duel-asked">
        <p className="no-margin">
          <strong>{duel.from?.name}</strong> challenges you to a duel on <strong>{lift}</strong>, until {formatDate(terms.endsAt)}. Each of you
          goes after your own goal.
        </p>
        <div className="actions">
          <button type="button" className="btn grow" onClick={() => setOpen(true)}>
            Have a look
          </button>
          <ConfirmButton label="No thanks" confirmLabel="Tap again to say no" onConfirm={() => void act(() => sayNo(duel))} />
        </div>
        {said}
        {open && <AnswerSheet profileId={props.profileId} duel={duel} onClose={() => setOpen(false)} />}
      </section>
    )
  }
  // Over ones are in the record, and whoever said no has nothing left to do.
  if (state === 'over' || !(asked || state === 'off')) return null
  const gone = asked && !props.names.has(terms.to)
  const text =
    state === 'off'
      ? `The duel on ${lift}${other ? ` with ${other.name}` : ''} is off, with no result: ${other ? 'it was paused for more than 8 weeks' : 'the other one left the group'}.`
      : gone
        ? `Whoever you asked to a duel on ${lift} has left the group.`
        : state === 'declined'
          ? `${other?.name} said no to a duel on ${lift}.`
          : state === 'lapsed'
            ? `Your challenge on ${lift} was never answered.`
            : `You asked ${props.names.get(terms.to) ?? 'someone'} to a duel on ${lift}, until ${formatDate(terms.endsAt)}. Your goal is ${duel.from?.goal}. No answer yet.`
  return (
    <section className="card row duel-note">
      <p className="grow no-margin small">{text}</p>
      {state === 'asked' && !gone ? (
        <ConfirmButton small label="Take back" confirmLabel="Sure?" onConfirm={() => void act(() => clearDuel(terms.id))} />
      ) : (
        <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => void act(() => clearDuel(terms.id))}>
          Clear
        </button>
      )}
      {said}
    </section>
  )
}

function DuelCard({ duel, account, now, onMenu }: { duel: Duel; account?: string; now: number; onMenu?: () => void }) {
  const { state, from, to, terms, endsAt } = duel
  // Yourself first, or whoever asked.
  const sides = [from, to].filter((p) => p !== undefined).sort((a, b) => Number(b.account === account) - Number(a.account === account))
  const nameOf = (id: string) => nameFor(sides.find((p) => p.account === id) ?? { account: id, name: 'Someone' }, account)
  const missing = sides.filter((p) => !p.final || p.final.at <= endsAt)
  const status =
    state === 'running'
      ? timeLeft(endsAt, now)
      : state === 'paused'
        ? `Paused by ${listed(duel.pausedBy.map((id) => nameOf(id).replace('You', 'you')))}`
        : state === 'waiting'
          ? 'Over'
          : duel.winner === TIE
            ? 'Tied'
            : `${nameOf(duel.winner ?? '')} won`
  return (
    <section className="card">
      <div className="row">
        <span className="grow stack">
          <strong>{liftText(terms.exerciseId, terms.lift)}</strong>
          <span className="muted small">
            {status}
            {state === 'running' && ` · ends ${formatDate(endsAt)}`}
            {duel.quitBy && ` · ${nameOf(duel.quitBy)} quit`}
          </span>
        </span>
        {onMenu && (
          <button type="button" className="btn btn-quiet more-btn" aria-label={`${liftText(terms.exerciseId, terms.lift)} duel: pause or quit`} onClick={onMenu}>
            <Icon name="more" />
          </button>
        )}
      </div>
      {sides.map((p) => (
        <Side key={p.account} part={p} name={nameFor(p, account)} endsAt={endsAt} open={isGoing(duel) && state !== 'waiting'} />
      ))}
      {state === 'waiting' && missing.length > 0 && (
        <p className="muted small duel-wait">Waiting to hear how {listed(missing.map((p) => nameFor(p, account).replace('You', 'you')))} ended. After a week it goes by this.</p>
      )}
    </section>
  )
}

/** One person's way from where they started to their goal. Each bar is their own, so the lengths compare effort and not pounds. */
function Side({ part, name, endsAt, open }: { part: Owned<DuelPart>; name: string; endsAt: number; open: boolean }) {
  const { goal = 0, start } = part
  const best = bestOf(part, endsAt)
  const from = start?.e1rm ?? 0
  const share = best === undefined || goal <= from ? 0 : Math.min(1, Math.max(0, (best - from) / (goal - from)))
  const made = best !== undefined && best >= goal
  const stretch = stretchOf(goal, start)
  return (
    <div className="duel-side">
      <div className="row">
        <span className="dot dot-small" style={{ background: part.color }} />
        <strong className="grow">{name}</strong>
        <span className="num">
          {best ?? from} <span className="muted">of {goal}</span>
        </span>
      </div>
      <span className="target-track goal-track" aria-hidden="true">
        <span className="target-fill" style={{ width: `${share * 100}%`, background: part.color }} />
      </span>
      <span className="muted small">
        From {from}
        {stretch !== undefined && !made && ` · ${stretch < 0.7 ? 'comfortable goal' : stretch <= 1.3 ? 'goal on pace' : 'ambitious goal'}`}
        {made ? ' · made it' : best === undefined ? (open ? ' · no sets yet' : ' · no sets') : ''}
      </span>
    </div>
  )
}

const inARow = (n: number) => `${n} ${n === 1 ? 'week' : 'weeks in a row'}`

function GroupWeek({ data, now }: { data: Data; now: number }) {
  const { weeks, account, usualGoal } = data
  const [goal, setGoal] = useState<number>()
  const [open, setOpen] = useState(false)
  const { busy, act, said } = useAct()
  const mine = weeks.find((w) => w.account === account)
  const streak = streakOf(weeks, now)
  return (
    <section className="card">
      <div className="row">
        <span className="grow stack">
          <strong>Group week</strong>
          <span className="muted small">{streak > 0 ? `Everyone made it ${inARow(streak)}` : 'Everyone finishes their own week, Monday to Sunday'}</span>
        </span>
        {mine && (
          <button type="button" className="btn btn-quiet more-btn" aria-label="Group week: change or leave" onClick={() => setOpen(true)}>
            <Icon name="more" />
          </button>
        )}
      </div>
      {weeks.length > 0 && (
        <ul className="plain-list week-people">
          {weeks.map((w) => (
            <li key={w.account} className="row">
              <span className="dot dot-small" style={{ background: w.color }} />
              <span className="grow">{nameFor(w, account)}</span>
              <span className="num">{weekText(w, now)}</span>
              {thisWeek(w, now) === 'made' && <Icon name="check" label="Done" />}
            </li>
          ))}
        </ul>
      )}
      {mine && weeks.length === 1 && <p className="muted small no-margin">It takes two. The others can join from this page on their phones.</p>}
      {mine && !mine.away && mine.from > weekKey(now) && thisWeek(mine, now) !== 'made' && (
        <p className="muted small no-margin">You joined partway, so this week only counts if you make it.</p>
      )}
      {!mine && (
        <>
          <p className="muted small">
            Say how many workouts you do in a week. Weeks in a row that everyone makes theirs add up, and sitting one out doesn't break it. The group
            sees your number and how many you've done.
          </p>
          <Stepper label="Workouts a week" value={goal ?? usualGoal} min={1} max={7} onChange={setGoal} />
          <button type="button" className="btn week-join" disabled={busy} onClick={() => void act(() => joinWeeks(goal ?? usualGoal))}>
            Count me in
          </button>
        </>
      )}
      {said}
      {open && mine && <WeekMenu part={mine} onClose={() => setOpen(false)} />}
    </section>
  )
}

function WeekMenu({ part, onClose }: { part: WeekPart; onClose: () => void }) {
  const [goal, setGoal] = useState(part.goal)
  const { busy, act, said } = useAct()
  const does = (work: () => Promise<unknown>) => () => void act(work).then((done) => done && onClose())
  return (
    <Sheet title="Group week" onClose={onClose}>
      <Stepper label="Workouts a week" value={goal} min={1} max={7} onChange={setGoal} />
      <button type="button" className="btn week-join" disabled={busy || goal === part.goal} onClick={does(() => setWeekGoal(goal))}>
        Save
      </button>
      <div className="menu">
        {part.away ? (
          <MenuItem label="I'm back" hint="Your next full week counts again." onClick={does(() => sitOut(false))} />
        ) : (
          <MenuItem label="Sit it out for now" hint="For an injury or a trip, until you say you're back. It doesn't break anyone's streak." onClick={does(() => sitOut(true))} />
        )}
        <MenuItem label="Leave the group week" confirm="Tap again to leave" onClick={does(() => leaveWeeks())} />
      </div>
      {said}
    </Sheet>
  )
}

const SHOWN = 5

/** Theirs for good, whatever becomes of the group. */
function Record({ results }: { results: ResultRow[] }) {
  if (results.length === 0) return null
  const { total, people } = tallyOf(results)
  const line = (r: ResultRow) => (
    <li key={r.id} className="stack">
      <span>{resultTitle(r)}</span>
      <span className="muted small">
        {resultDetail(r)} · {formatDate(r.at)}
      </span>
    </li>
  )
  return (
    <section className="card">
      <h2>Your record</h2>
      <table className="rep-table record-table">
        <thead>
          <tr>
            <th scope="col" aria-label="Against" />
            <th scope="col">Duels</th>
            <th scope="col">Shots</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">All</th>
            <td className="num">{tallyText(total.duel)}</td>
            <td className="num">{tallyText(total.shot)}</td>
          </tr>
          {people.map((p) => (
            <tr key={p.against}>
              <th scope="row">{p.name}</th>
              <td className="num">{tallyText(p.duel)}</td>
              <td className="num">{tallyText(p.shot)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Won–lost–tied</p>
      <ul className="plain-list results">{results.slice(0, SHOWN).map(line)}</ul>
      {results.length > SHOWN && (
        <details className="archived">
          <summary>All of them ({results.length})</summary>
          <ul className="plain-list results">{results.slice(SHOWN).map(line)}</ul>
        </details>
      )}
    </section>
  )
}
