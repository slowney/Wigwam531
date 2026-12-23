import { useState } from 'react'
import { Link } from 'react-router'
import { exerciseName } from '../../data/exercises.ts'
import type { SetRow } from '../../db/db.ts'
import { setLighter, setSlotWeight, skipSet, swapExercise } from '../../db/logging.ts'
import { setCollapsed } from '../../db/screen.ts'
import type { PlannedSet, PlannedSlot } from '../../engine/plan.ts'
import { dayProgress, lastNotes, lastSessionSets, offerLighter, prKind, type Lighter } from '../../engine/session.ts'
import { restricts } from '../../engine/suggest.ts'
import type { Exercise, Gym } from '../../engine/types.ts'
import { nextLoad, previousLoad } from '../../engine/weights.ts'
import type { SetValues } from '../components/SetEditor.tsx'
import { formatDate, setsLine } from '../format.ts'
import { Icon } from '../icons.tsx'
import { NEXT_CARD_ID } from './keepInPlace.ts'
import { SetLine } from './SetLine.tsx'
import type { SheetState } from './sheets.tsx'
import { exerciseOf, isBodyweight, plannedLineOf, platesText, sizeText, targetText, weightText } from './text.ts'
import { hintsFor, isFolded, lastLogged, programSlotOf, readyWeight, setsOf, type View } from './view.ts'

interface LiftProps {
  view: View
  slot: PlannedSlot
  gym: Gym
  /** Does a piece of work, showing any error. */
  run: (work: () => Promise<unknown>) => void
  onLog: (slot: PlannedSlot, index: number, planned: PlannedSet, values: SetValues) => void
  /** Takes back the set just logged. Left out while Undo is offered elsewhere. */
  onUndo?: (set: SetRow) => void
  onSheet: (sheet: SheetState) => void
  onWarmups: (slot: PlannedSlot, done: boolean) => void
  /** "A1", for an accessory in a superset. */
  supersetLabel?: string
  /** A day planned ahead: the sets to see, nothing to log. */
  planning?: boolean
}

export function LiftCard(props: LiftProps) {
  const { view, slot, run, planning } = props
  const { entry, profile } = view.person
  const open = (kind: 'menu' | 'swap' | 'resize') => props.onSheet({ kind, profileId: profile.id, slotId: slot.slotId })
  const exercise = exerciseOf(slot.exerciseId)
  const name = exerciseName(slot.exerciseId)
  const working = setsOf(view, slot.slotId)
  const progress = dayProgress([slot], view.logged)
  const finished = progress.total > 0 && progress.done >= progress.total
  const folded = isFolded(view, slot, planning)
  const programSlot = programSlotOf(view, slot.slotId)
  const pick = entry.accessories.find((a) => a.id === slot.slotId)
  const programmed = slot.role === 'main' ? programSlot?.exerciseId : pick?.swappedFrom
  const swappedFrom = programmed !== slot.exerciseId ? programmed : undefined
  const ready = planning ? undefined : readyIndex(view, slot)

  const lineOpts = { bodyweight: isBodyweight(exercise), seconds: exercise?.unit === 'seconds' }
  const conflict = exercise ? view.restrictions.find((r) => restricts(r, exercise)) : undefined
  const canSwap = working.length === 0
  // Dumbbell work tops out at the heaviest pair. Once every set beats the
  // range there, the bar is the way to keep progressing: back to the
  // programmed lift if this is a swap, or to the slot's first barbell alternate.
  const outgrown = slot.role === 'main' && exercise?.load === 'dumbbell' && slot.carried?.reason === 'maxed'
  const barbellBack = swappedFrom ?? programSlot?.alternates?.find((id) => exerciseOf(id)?.load !== 'dumbbell')
  const lastNote = lastNotes(view.person.history, slot.exerciseId, entry.sessionId)
  // Rep-range work (accessories, the heavy row) picks its own weights, so
  // last time's sets are the thing to beat. Percent work is planned for you.
  const lastSets = slot.kind === 'range' ? lastSessionSets(view.person.usual, slot.exerciseId, entry.sessionId) : []
  const lastAt = lastSets[0]?.at ?? lastNote?.at

  return (
    <section
      id={view.next?.slotId === slot.slotId ? NEXT_CARD_ID : undefined}
      className={folded ? 'card slot slot-collapsed' : 'card slot'}
    >
      <div className="slot-head">
        <button
          type="button"
          className="slot-toggle grow"
          aria-expanded={!folded}
          onClick={() => run(() => setCollapsed(entry.id, slot.slotId, !folded))}
        >
          <span className="chevron" aria-hidden="true">
            {folded ? '▸' : '▾'}
          </span>
          <span className="grow stack">
            <strong>{name}</strong>
            <span className="muted small">
              {metaText(view, slot, props.supersetLabel)}
              {swappedFrom && ` · swapped from ${exerciseName(swappedFrom)} today`}
              {!folded && ready !== undefined && ` · set ${ready + 1} of ${slot.sets.length}`}
            </span>
          </span>
          {planning ? (
            <span className="slot-count">{progress.total} sets</span>
          ) : (
            (folded || ready === undefined) &&
            progress.total > 0 && (
              <span className={finished ? 'slot-count slot-count-done' : 'slot-count'}>
                {finished ? '✓ ' : ''}
                {progress.done}/{progress.total}
              </span>
            )
          )}
        </button>
        {!folded && (
          <button type="button" className="btn btn-quiet more-btn" aria-label={`Change ${name}`} onClick={() => open('menu')}>
            <Icon name="more" />
          </button>
        )}
      </div>

      {/* Choosing accessories is what planning is for, so their size stays in reach there. */}
      {!folded && planning && pick && (
        <div className="swap-row">
          <button type="button" className="btn btn-quiet btn-small" onClick={() => open('resize')}>
            {sizeText(pick, exercise)} · Change
          </button>
        </div>
      )}

      {!folded && outgrown && working.length === 0 && (
        <div className="slot-warn">
          <p className="small warn-text no-margin">
            {slot.carried?.weight}s are the heaviest dumbbells, and every set beat the range there last time.
          </p>
          {barbellBack && (
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => run(() => swapExercise(entry.id, slot.slotId, swappedFrom ? undefined : barbellBack))}
            >
              Swap to {exerciseName(barbellBack)}
            </button>
          )}
        </div>
      )}
      {!folded && lastAt !== undefined && (lastSets.length > 0 || lastNote) && (
        <p className="small muted no-margin slot-note">
          Last time, {formatDate(lastAt)}:{' '}
          {lastSets.length > 0 && <span className="num">{setsLine(lastSets, lineOpts)}</span>}
          {lastNote && (
            <>
              {lastSets.length > 0 && <br />}✎ {lastNote.notes.join(' · ')}
            </>
          )}
        </p>
      )}
      {!folded && conflict && (
        <div className="slot-warn">
          <p className="small warn-text no-margin">
            <Icon name="warning" size="1.1em" /> Goes against the {conflict.name.toLowerCase()} restriction.
          </p>
          {canSwap && (
            <button type="button" className="btn btn-quiet btn-small" onClick={() => open('swap')}>
              Swap it for today
            </button>
          )}
        </div>
      )}
      {folded ? (
        <p className="slot-summary muted small">
          {planning ? (
            <span className="num">{plannedSummary(slot, exercise)}</span>
          ) : (
            setsLine([...working].sort((a, b) => a.index - b.index), lineOpts) ||
            (slot.sets.length > 0 && progress.total === 0 ? 'Left out today' : 'Nothing logged yet')
          )}
        </p>
      ) : planning ? (
        // An accessory's sets × reps button above already says it all.
        slot.role === 'main' && <PlannedSets view={view} slot={slot} exercise={exercise} />
      ) : (
        <SlotSets {...props} exercise={exercise} working={working} ready={ready} finished={finished} />
      )}
    </section>
  )
}

/** The line under a lift's name: its tier and TM, or how big an accessory is, and why the weight is what it is. */
function metaText(view: View, slot: PlannedSlot, supersetLabel?: string): string {
  const parts: string[] = []
  if (slot.role === 'accessory') {
    const pick = view.person.entry.accessories.find((a) => a.id === slot.slotId)
    if (supersetLabel) parts.push(supersetLabel)
    if (pick?.pinned) parts.push('Pinned')
    if (pick) parts.push(`${sizeText(pick, exerciseOf(slot.exerciseId))}${pick.sized?.by ? ` from ${pick.sized.by}` : ''}`)
  } else {
    // Only ever the T1, so the tier would be one thing too many to read.
    if (slot.maxOut) parts.push('1RM day', `aiming at ${slot.maxOut.target}`)
    else parts.push(slot.tier ?? '')
    if (!slot.maxOut && slot.kind !== 'range') {
      const borrowed = slot.tmExerciseId && slot.tmExerciseId !== slot.exerciseId ? `${exerciseName(slot.tmExerciseId)} ` : ''
      parts.push(slot.missingTm ? 'no TM entered' : `${borrowed}TM ${slot.tm}`)
    }
  }
  if (slot.wave) parts.push(slot.wave)
  // Rep-range work says when it has moved up since last time, and why.
  const { carried } = slot
  if (carried?.reason === 'increase' && carried.weight !== undefined && carried.last !== undefined) {
    parts.push(`+${carried.weight - carried.last} from last time`)
  }
  return parts.filter(Boolean).join(' · ')
}

/**
 * The set of this lift that's ready to log. Accessories get done whenever
 * the bar's busy, so each one's next set is ready out of order. The main
 * lifts keep their order.
 */
function readyIndex(view: View, slot: PlannedSlot): number | undefined {
  if (view.next?.slotId === slot.slotId) return view.next.index
  if (slot.role !== 'accessory') return undefined
  const done = new Set(setsOf(view, slot.slotId).map((s) => s.index))
  const open = slot.sets.findIndex((s, i) => !s.skipped && !done.has(i))
  return open >= 0 ? open : undefined
}

/**
 * A lift's sets. Only the last one logged and the one that's up get a line
 * each; the rest are a line before and a line after, so what's next stays in
 * reach however long the lift is. Tapping either opens every set, to change
 * one, or to log or skip one out of order.
 */
function SlotSets(
  props: LiftProps & { exercise?: Exercise; working: SetRow[]; ready?: number; finished: boolean },
) {
  const { view, slot, gym, run, exercise, working, ready } = props
  const { entry, profile } = view.person
  // Opening a finished lift is for changing something in it.
  const [all, setAll] = useState(props.finished)
  const warmedUp = view.logged.some((s) => s.warmup && s.slotId === slot.slotId)
  const last = working.at(-1)
  const canUndo = last !== undefined && lastLogged(view)?.id === last.id

  const line = (planned: PlannedSet, index: number) => {
    const weight = readyWeight(view, slot, index)
    const load = exercise?.load
    const nudge =
      index === ready && (slot.kind === 'range' || planned.maxOut === 'attempt') && weight !== undefined && load
        ? { down: previousLoad(weight, load, gym), up: nextLoad(weight, load, gym) }
        : undefined
    const logged = working.find((s) => s.index === index)
    const sheet = (kind: 'edit' | 'reps', short?: boolean) =>
      props.onSheet({ kind, profileId: profile.id, slotId: slot.slotId, index, ...(short ? { short } : {}) } as SheetState)
    return (
      <SetLine
        key={index}
        number={index + 1}
        planned={planned}
        logged={logged}
        current={index === ready}
        next={view.next?.slotId === slot.slotId && view.next.index === index}
        weight={weight}
        plates={index === ready ? platesText(weight, exercise, gym) : undefined}
        hints={index === ready ? hintsFor(view, slot, index, weight) : undefined}
        exercise={exercise}
        pr={logged ? prKind(view.prs.get(logged.id)) : undefined}
        onQuick={(reps) =>
          weight !== undefined && props.onLog(slot, index, planned, { weight, reps: reps ?? planned.repsMax ?? planned.reps })
        }
        onReps={() => sheet('reps')}
        onMissed={() => sheet('reps', true)}
        nudge={
          nudge && (nudge.down !== undefined || nudge.up !== undefined)
            ? { ...nudge, set: (w) => run(() => setSlotWeight(entry.id, slot.slotId, w)) }
            : undefined
        }
        onEdit={() => sheet('edit')}
        onUnskip={() => run(() => skipSet(entry.id, slot.slotId, index, false))}
        onUndo={canUndo && props.onUndo && logged?.id === last.id ? () => props.onUndo!(last) : undefined}
      />
    )
  }

  const missingTm = slot.missingTm && <MissingTm slot={slot} />
  // Once a working set's done, the warm-up is behind them.
  const warmups = slot.warmups.length > 0 && (all || working.length === 0) && (
    <button
      type="button"
      className={warmedUp ? 'warmups warmups-done' : 'warmups'}
      onClick={() => props.onWarmups(slot, warmedUp)}
    >
      <span className="grow">
        {warmedUp ? '✓ ' : ''}Warm-up: {slot.warmups.map((w) => `${w.weight}×${w.reps}`).join(' · ')}
      </span>
      <span className="small">{warmedUp ? 'Undo' : 'Done'}</span>
    </button>
  )

  const lighter = <LighterRest slot={slot} working={working} current={entry.lighter?.[slot.slotId]} set={(to) => run(() => setLighter(entry.id, slot.slotId, to))} />

  if (all) {
    return (
      <>
        {missingTm}
        {warmups}
        {slot.sets.map(line)}
        {lighter}
        <button type="button" className="sets-line sets-fewer" onClick={() => setAll(false)}>
          Show fewer
        </button>
      </>
    )
  }

  const rows = slot.sets.map((planned, index) => ({ planned, index, logged: working.find((s) => s.index === index) }))
  const earlier = rows.filter((r) => r.logged && r.logged.id !== last?.id)
  const later = rows.filter((r) => !r.logged && !r.planned.skipped && r.index !== ready)
  const skipped = rows.filter((r) => !r.logged && r.planned.skipped).length
  // Rep-range sets are all alike and their weight could still move, so a count says it all.
  const toCome =
    slot.kind === 'range'
      ? ready === undefined
        ? `${later.length} × ${later[0] ? targetText(later[0].planned, exercise) : ''}`
        : `${later.length} more`
      : plannedLineOf(later.map((r) => ({ planned: r.planned, weight: r.planned.weight })), exercise)
  const after = [
    later.length > 0 && (ready === undefined ? '' : 'Then ') + toCome,
    skipped > 0 && `${skipped} skipped`,
  ]
    .filter(Boolean)
    .join(' · ')
  const lastRow = rows.find((r) => r.logged && r.logged.id === last?.id)
  return (
    <>
      {missingTm}
      {warmups}
      {earlier.length > 0 && (
        <button type="button" className="sets-line" aria-label="Show every set" onClick={() => setAll(true)}>
          <span className="set-num sets-line-check">
            <Icon name="check" size="1em" />
          </span>
          <span className="grow">
            {setsLine(
              earlier.map((r) => r.logged!),
              { bodyweight: isBodyweight(exercise), seconds: exercise?.unit === 'seconds' },
            )}
          </span>
        </button>
      )}
      {lastRow && line(lastRow.planned, lastRow.index)}
      {ready !== undefined && line(slot.sets[ready]!, ready)}
      {lighter}
      {after && (
        <button type="button" className="sets-line" aria-label="Show every set" onClick={() => setAll(true)}>
          <span className="grow">{after}</span>
        </button>
      )}
    </>
  )
}

/**
 * After a missed set: the rest of the lift a step lighter, for today. It
 * sits under the next set, so offering it doesn't move the check mark.
 */
function LighterRest(props: {
  slot: PlannedSlot
  working: SetRow[]
  current?: Lighter
  set: (lighter: Lighter | undefined) => void
}) {
  const { slot, working, current } = props
  const offer = offerLighter(slot, working, current)
  if (offer) {
    const losesPlus = slot.sets.some((s, i) => i >= offer.from && (s.progression || s.tmTest))
    return (
      <div className="lighter">
        <span className="grow stack">
          <span>Tough one?</span>
          <span className="muted small">
            Takes 10% off the rest of this lift today.{losesPlus && ' Its 1+ set goes too, so the TM holds.'}
          </span>
        </span>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => props.set(offer)}>
          Go lighter
        </button>
      </div>
    )
  }
  const done = new Set(working.map((s) => s.index))
  if (!current || !slot.sets.some((s, i) => i >= current.from && !done.has(i) && !s.skipped)) return null
  return (
    <div className="lighter">
      <span className="grow muted small">The rest of this lift is {100 - current.pct}% lighter today.</span>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => props.set(undefined)}>
        Put it back
      </button>
    </div>
  )
}

function MissingTm({ slot }: { slot: PlannedSlot }) {
  return (
    <p className="muted small">
      Set a {exerciseName(slot.tmExerciseId ?? slot.exerciseId)} TM on <Link to="/profile">Profile</Link> to plan this
      lift.
    </p>
  )
}

/** "150×5 · 170×3 · 190×1+", or "4 × 6–8" when the weight is picked at the workout. */
function plannedSummary(slot: PlannedSlot, exercise?: Exercise): string {
  const sets = slot.sets.filter((s) => !s.skipped)
  const first = sets[0]
  if (!first) return ''
  if (sets.every((s) => s.weight === undefined)) return `${sets.length} × ${targetText(first, exercise)}, weight picked on the day`
  return sets.map((s) => `${weightText(s.weight, exercise)}×${targetText(s, exercise)}`).join(' · ')
}

/** A planned day's sets, to look at: logging waits for the workout. */
function PlannedSets(props: { view: View; slot: PlannedSlot; exercise?: Exercise }) {
  const { view, slot, exercise } = props
  const nudged = slot.kind === 'range' ? view.person.entry.weights?.[slot.slotId] : undefined
  return (
    <>
      {slot.missingTm && <MissingTm slot={slot} />}
      {slot.warmups.length > 0 && (
        <p className="muted small no-margin">Warm-up: {slot.warmups.map((w) => `${w.weight}×${w.reps}`).join(' · ')}</p>
      )}
      {slot.sets.map((planned, index) => (
        <div key={index} className="set set-plan">
          <span className="set-num">{index + 1}</span>
          <span className="grow">
            {weightText(nudged ?? planned.weight, exercise)} × {targetText(planned, exercise)}
          </span>
          {planned.progression && <span className="badge badge-star">1+</span>}
          {planned.tmTest && <span className="badge">test</span>}
          {planned.unloadable && <span className="badge badge-warn">over plate limit</span>}
        </div>
      ))}
    </>
  )
}
