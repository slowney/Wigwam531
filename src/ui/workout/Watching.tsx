import { Fragment, useLayoutEffect, useRef } from 'react'
import { exerciseName, shortName } from '../../data/exercises.ts'
import { answerOffer, type Offer } from '../../db/together.ts'
import type { NowLift, NowSet, NowTraining } from '../../engine/together.ts'
import type { Gym } from '../../engine/types.ts'
import { clock } from '../format.ts'
import { useNow, useTapGuard } from '../hooks.ts'
import { Icon } from '../icons.tsx'
import { theirExercise } from './now.ts'
import { platesText, targetText, weightText } from './text.ts'

// The people training with you, from their own phones. To look at: each logs
// their own sets.

const nameOf = (person: NowTraining, id: string, name = exerciseName) => theirExercise(person, id)?.name ?? name(id)
const setText = (person: NowTraining, lift: NowLift, set: NowSet) => {
  const exercise = theirExercise(person, lift.exerciseId)
  const target = { reps: set.reps, repsMax: set.repsMax, amrap: set.amrap === true }
  // Nothing to go by yet for the weight, so just the reps.
  return `${set.weight === undefined ? '' : `${weightText(set.weight, exercise)} × `}${targetText(target, exercise)}`
}

/** Someone else's workout as it stands. */
export function Watching({ person, gym }: { person: NowTraining; gym: Gym }) {
  const now = useNow(30_000)
  const head = useRef<HTMLDivElement>(null)
  // From the top, wherever your own workout was scrolled to.
  useLayoutEffect(() => {
    // Braces: newer browsers give something back from it, which React would take for a cleanup.
    head.current?.closest('.scroller')?.scrollTo(0, 0)
  }, [])
  const minutes = person.lastAt === undefined ? undefined : Math.floor((now - person.lastAt) / 60_000)
  const runs: Array<{ title?: string; lifts: NowLift[] }> = [
    { lifts: (person.lifts ?? []).filter((l) => l.role === 'main') },
    { title: person.extra ? 'Exercises' : 'Accessories', lifts: (person.lifts ?? []).filter((l) => l.role === 'accessory') },
  ]
  return (
    <>
      <div className="session-head" ref={head}>
        <div className="grow">
          <strong>
            {person.name} · {person.day}
          </strong>
          <br />
          <span className="muted small">
            {person.finishedAt !== undefined
              ? `Finished at ${clock(person.finishedAt)}`
              : `Started ${clock(person.startedAt)}${minutes === undefined ? '' : ` · last set ${minutes < 1 ? 'just now' : `${minutes} min ago`}`}`}
          </span>
        </div>
      </div>
      {!person.lifts && <p className="muted">Their sets show up here as soon as their phone hears you've joined.</p>}
      {runs.map(({ title, lifts }) => (
        <Fragment key={title ?? 'main'}>
          {title && lifts.length > 0 && <h2>{title}</h2>}
          {lifts.map((lift) => (
            <WatchedLift key={lift.slotId} person={person} lift={lift} gym={gym} />
          ))}
        </Fragment>
      ))}
    </>
  )
}

function WatchedLift({ person, lift, gym }: { person: NowTraining; lift: NowLift; gym: Gym }) {
  const exercise = theirExercise(person, lift.exerciseId)
  const up = person.next?.slotId === lift.slotId ? person.next.index : undefined
  const plates = up === undefined ? undefined : platesText(lift.sets[up]?.weight, exercise, gym)
  return (
    <section className="card watched">
      <strong>{nameOf(person, lift.exerciseId)}</strong>
      <ul className="watched-sets num" aria-label="Sets">
        {lift.sets.map((set, i) =>
          set.done ? (
            <li key={i} className="watched-set watched-done">
              <Icon name="check" size="0.9em" label="Done" />
              {weightText(set.done.weight, exercise)} × {set.done.reps}
            </li>
          ) : (
            <li key={i} className={`watched-set${set.skipped ? ' watched-skipped' : i === up ? ' watched-up' : ''}`}>
              {setText(person, lift, set)}
            </li>
          ),
        )}
      </ul>
      {plates && <p className="muted small no-margin">Up next: {plates}</p>}
    </section>
  )
}

/** Whose go it is on the bar, and what to change it to. */
export function TheirTurn({ person, gym, besides }: { person: NowTraining; gym: Gym; besides?: string }) {
  const lift = person.lifts?.find((l) => l.slotId === person.next?.slotId)
  const set = lift?.sets[person.next?.index ?? -1]
  if (!lift || !set) return null
  const plates = platesText(set.weight, theirExercise(person, lift.exerciseId), gym)
  return (
    <div className="card up-next">
      <span className="dot" style={{ background: person.color }} />
      <span className="grow stack">
        <span>
          <strong>{person.name} is next:</strong> {lift.exerciseId !== besides && `${nameOf(person, lift.exerciseId, shortName)} `}
          <span className="num">{setText(person, lift, set)}</span>
        </span>
        {plates && <span className="muted small">{plates}</span>}
      </span>
    </div>
  )
}

/** What others picked for everyone that doesn't suit this person. The ones who picked it aren't told. */
export function Offers({ offers, run }: { offers: Offer[]; run: (work: () => Promise<unknown>) => void }) {
  // Answering one moves the next up to where the finger is.
  const isRealTap = useTapGuard(offers.map((o) => o.pick.id).join())
  return offers.map((offer) => (
    <OfferCard key={offer.pick.id} offer={offer} onAnswer={(yes) => isRealTap() && run(() => answerOffer(offer, yes))} />
  ))
}

function OfferCard({ offer, onAnswer }: { offer: Offer; onAnswer: (yes: boolean) => void }) {
  const name = offer.exercise?.name ?? exerciseName(offer.pick.exerciseId)
  return (
    <div className="card offer">
      <p className="no-margin">
        {offer.from} picked <strong>{name}</strong> for everyone.{' '}
        <span className="muted">{offer.why === 'hidden' ? "You've hidden it." : 'It goes against one of your restrictions.'}</span>
      </p>
      <div className="actions">
        <button type="button" className="btn btn-quiet grow" onClick={() => onAnswer(true)}>
          Add it anyway
        </button>
        <button type="button" className="btn btn-quiet grow" onClick={() => onAnswer(false)}>
          Leave it out
        </button>
      </div>
    </div>
  )
}
