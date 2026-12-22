import { useId, useState, type ReactNode } from 'react'
import { acceptDuel, askDuel, declineDuel, loadStand, pauseDuel, quitDuel } from '../../db/challenges.ts'
import type { GroupPerson } from '../../db/group.ts'
import { goalAt, lowestGoal, type Duel, type Stand } from '../../engine/challenges.ts'
import { balance, liftText, shortLift, stretchText } from '../challengeText.ts'
import { formatDate } from '../format.ts'
import { useLive } from '../hooks.ts'
import { ChoiceList, MenuItem, Segmented, Stepper } from './forms.tsx'
import { Sheet } from './Sheet.tsx'

const DAY = 86_400_000

/** Runs one tap's work, and says so when it can't be done. */
export function useAct() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  async function act(work: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError(undefined)
    try {
      await work()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, act, said: error ? <p className="error">{error}</p> : null }
}

/** A goal in steps of 5 lb, with how hard it is, and how it compares once there's something to compare it to. */
function GoalPicker(props: {
  start: Stand
  goal: number
  onChange: (goal: number) => void
  against?: { name: string; goal?: number; start?: Stand }
}) {
  const { start, goal, against, onChange } = props
  const compared = against && balance(goal, start, against.name, against.goal, against.start)
  return (
    <div className="field goal-picker">
      <Stepper label="Your goal, as an e1RM" value={goal} min={lowestGoal(start)} step={5} onChange={onChange} />
      <p className="small no-margin">
        You're at <span className="num">{start.e1rm}</span> now. {stretchText(goal, start)}
      </p>
      {compared && (
        <p className="small no-margin">
          {compared.text}
          {compared.even !== undefined && (
            <>
              {' '}
              <button type="button" className="btn btn-quiet btn-small" onClick={() => onChange(compared.even!)}>
                Use {compared.even}
              </button>
            </>
          )}
        </p>
      )}
    </div>
  )
}

const Shared = ({ children }: { children: ReactNode }) => (
  <p className="muted small">
    {children} Your best e1RM from planned workouts is what counts: extra days, accessories and deloads don't, and nobody has to max out. Everyone in
    the group sees both goals, where you each started and how it's going.
  </p>
)

const LENGTHS = [
  { value: '4', label: '4 weeks' },
  { value: '8', label: '8 weeks' },
  { value: '12', label: '12 weeks' },
  { value: 'date', label: 'Date' },
] as const

/** The last moment of a day, from what a date field gives: "2027-03-14". */
const endOf = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d + 1).getTime() - 1
}
const dateIn = (days: number): string => {
  const d = new Date(Date.now() + days * DAY)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Setting up a goal duel. The other one picks their own goal when they say yes. */
export function AskSheet(props: {
  profileId: string
  people: GroupPerson[]
  liftsWith: (person: GroupPerson) => Array<{ exerciseId: string; name?: string }>
  onClose: () => void
}) {
  const { profileId, people, onClose } = props
  const [who, setWho] = useState(people[0]?.account ?? '')
  const [picked, setPicked] = useState<string>()
  const [length, setLength] = useState<(typeof LENGTHS)[number]['value']>('8')
  const [date, setDate] = useState(() => dateIn(56))
  const [chosen, setChosen] = useState<number>()
  const { busy, act, said } = useAct()
  const dateId = useId()
  const person = people.find((p) => p.account === who) ?? people[0]
  const lifts = person ? props.liftsWith(person) : []
  const exerciseId = lifts.some((l) => l.exerciseId === picked) ? picked! : (lifts[0]?.exerciseId ?? '')
  const endsAt = length === 'date' ? (date ? endOf(date) : NaN) : endOf(dateIn(Number(length) * 7))
  const data = useLive(
    async () => ({ start: exerciseId && Number.isFinite(endsAt) ? await loadStand(profileId, exerciseId, endsAt) : undefined, for: exerciseId }),
    [profileId, exerciseId, endsAt],
  )
  const start = data?.for === exerciseId ? data.start : undefined
  const goal = start && Math.max(chosen ?? goalAt(start, 1), lowestGoal(start))
  const pickLift = (id: string) => {
    setPicked(id)
    setChosen(undefined)
  }
  if (!person) return null
  return (
    <Sheet title="Goal duel" onClose={onClose}>
      {people.length > 1 && (
        <div className="field">
          <span className="label">Who</span>
          <Segmented label="Who" value={person.account} onChange={setWho} options={people.map((p) => ({ value: p.account, label: p.name }))} />
        </div>
      )}
      {lifts.length === 0 ? (
        <p className="muted">
          You and {person.name} have no lift in common with a TM on it, so there's nothing to compare.
        </p>
      ) : (
        <>
          <div className="field">
            <span className="label">Lift</span>
            {lifts.length <= 4 ? (
              <Segmented label="Lift" value={exerciseId} onChange={pickLift} options={lifts.map((l) => ({ value: l.exerciseId, label: shortLift(l.exerciseId, l.name) }))} />
            ) : (
              <ChoiceList label="Lift" value={exerciseId} onChange={pickLift} options={lifts.map((l) => ({ value: l.exerciseId, title: liftText(l.exerciseId, l.name) }))} />
            )}
          </div>
          <div className="field">
            <span className="label">How long</span>
            <Segmented label="How long" value={length} onChange={setLength} options={LENGTHS} />
            {length === 'date' && (
              <>
                <label htmlFor={dateId} className="label">
                  Ends on
                </label>
                <input id={dateId} type="date" className="input" value={date} min={dateIn(14)} onChange={(e) => setDate(e.target.value)} />
              </>
            )}
          </div>
          {start && goal ? (
            <GoalPicker start={start} goal={goal} onChange={setChosen} />
          ) : (
            data && <p className="muted small">There's nothing to go by for that lift yet. Log it first.</p>
          )}
          <Shared>{person.name} picks a goal too, and it starts once they say yes.</Shared>
          {said}
          <button
            type="button"
            className="btn btn-big"
            disabled={busy || !goal}
            onClick={() => void act(() => askDuel({ to: person.account, exerciseId, goal: goal!, endsAt })).then((done) => done && onClose())}
          >
            Challenge {person.name}
          </button>
        </>
      )}
    </Sheet>
  )
}

/** Saying yes to one, with a goal of your own. */
export function AnswerSheet({ profileId, duel, onClose }: { profileId: string; duel: Duel; onClose: () => void }) {
  const { terms, from } = duel
  const start = useLive(async () => ({ is: await loadStand(profileId, terms.exerciseId, terms.endsAt) }), [profileId, terms.id])
  const [chosen, setChosen] = useState<number>()
  const { busy, act, said } = useAct()
  if (!start || !from) return null
  const goal = start.is && Math.max(chosen ?? goalAt(start.is, 1), lowestGoal(start.is))
  return (
    <Sheet title={`Duel on ${liftText(terms.exerciseId, terms.lift)}`} onClose={onClose}>
      <p>
        {from.name} is going from <span className="num">{from.start?.e1rm}</span> to <strong className="num">{from.goal}</strong> by{' '}
        {formatDate(terms.endsAt)}.
      </p>
      {start.is && goal ? (
        <GoalPicker start={start.is} goal={goal} onChange={setChosen} against={from} />
      ) : (
        <p className="muted">There's nothing to go by for that lift yet. Log it once, then come back.</p>
      )}
      <Shared>
        Whoever makes their own goal by then wins. If you both do, or neither does, it's a tie. Quitting counts as a loss, but you can pause it for an
        injury or a trip.
      </Shared>
      {said}
      <button
        type="button"
        className="btn btn-big"
        disabled={busy || !goal}
        onClick={() => void act(() => acceptDuel(terms.id, goal!)).then((done) => done && onClose())}
      >
        You're on
      </button>
    </Sheet>
  )
}

export const sayNo = (duel: Duel): Promise<void> => declineDuel(duel.terms.id)

/** What can be done about a duel that's going. */
export function DuelMenu({ duel, account, onClose }: { duel: Duel; account: string; onClose: () => void }) {
  const { act, said } = useAct()
  const { id, exerciseId, lift } = duel.terms
  const other = duel.terms.from === account ? duel.to : duel.from
  const paused = duel.pausedBy.includes(account)
  const does = (work: () => Promise<unknown>) => () => void act(work).then((done) => done && onClose())
  return (
    <Sheet title={`${liftText(exerciseId, lift)}, with ${other?.name ?? 'someone'}`} onClose={onClose}>
      <div className="menu">
        {paused ? (
          <MenuItem label="Carry on" hint="The end date has moved back by as long as it was paused." onClick={does(() => pauseDuel(id, false))} />
        ) : (
          <MenuItem
            label="Pause it"
            hint="For an injury or a trip. The end date moves back for both of you. After 8 weeks it's off, with no result."
            onClick={does(() => pauseDuel(id, true))}
          />
        )}
        <MenuItem label="Quit" hint={`Counts as a loss for you and a win for ${other?.name ?? 'them'}.`} confirm="Tap again to quit" onClick={does(() => quitDuel(id))} />
      </div>
      {said}
    </Sheet>
  )
}
