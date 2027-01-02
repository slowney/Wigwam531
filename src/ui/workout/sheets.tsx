import { useState } from 'react'
import { exerciseName } from '../../data/exercises.ts'
import { addAccessory, addToSuperset, leaveSuperset, moveAccessory, removeAccessory, swapAccessory, updateAccessory } from '../../db/accessories.ts'
import type { SetRow } from '../../db/db.ts'
import { leaveOut, setMaxOut, skipSet, swapExercise, updateSet } from '../../db/logging.ts'
import { makeSwapPermanent, saveAccessoryGroup } from '../../db/programs.ts'
import { saveDay } from '../../db/savedDays.ts'
import type { PlannedSet, PlannedSlot } from '../../engine/plan.ts'
import type { AccessoryGroup } from '../../engine/program.ts'
import { dayProgress, setAt, supersetOf } from '../../engine/session.ts'
import { restricts } from '../../engine/suggest.ts'
import { primaryMuscle, type Exercise, type Gym } from '../../engine/types.ts'
import { AccessoryPicker } from '../components/AccessoryPicker.tsx'
import { ExercisePicker } from '../components/ExercisePicker.tsx'
import { MenuItem, MoveButtons, Stepper } from '../components/forms.tsx'
import { RepPicker, SetEditor, type SetValues } from '../components/SetEditor.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { listed, repRange } from '../format.ts'
import { useTapGuard } from '../hooks.ts'
import { exerciseOf, isBodyweight, sizeText, targetText, weightText } from './text.ts'
import { TimeSheet } from './TimeSheet.tsx'
import { aheadOf, hintsFor, lastTimeText, openRuns, programSlotOf, readyWeight, setsOf, suggestBase, supersetPartners, swapDetail, type View } from './view.ts'

export type SheetState =
  | { kind: 'edit'; profileId: string; slotId: string; index: number }
  /** With `short`, only up to the target: logging a failed set. */
  | { kind: 'reps'; profileId: string; slotId: string; index: number; short?: boolean }
  /** Everything about a lift that isn't logging it. */
  | { kind: 'menu'; profileId: string; slotId: string }
  | { kind: 'swap'; profileId: string; slotId: string }
  | { kind: 'accessory'; profileId: string }
  | { kind: 'resize'; profileId: string; slotId: string }
  | { kind: 'superset'; profileId: string; slotId: string }
  | { kind: 'goal'; profileId: string; slotId: string }
  /** The accessories still to do, to put in another order. */
  | { kind: 'order'; profileId: string }
  | { kind: 'saveGroup'; profileId: string }
  /** Making the workout fit the time there is. */
  | { kind: 'time'; profileId: string }
  /** The ways out other than finishing. */
  | { kind: 'leave'; profileId: string }

/** The sheet that's open for one person's workout. */
export function WorkoutSheet(props: {
  sheet: Exclude<SheetState, { kind: 'leave' }>
  view: View
  gym: Gym
  onClose: () => void
  /** Goes from this sheet to another. */
  onSheet: (sheet: SheetState) => void
  onLog: (slot: PlannedSlot, index: number, planned: PlannedSet, values: SetValues) => void
  onDelete: (set: SetRow) => void
  onError: (message: string) => void
  /** Accessory picks also go to this person's followers in the session. */
  share: boolean
  /** Who's training along on their own phone, and gets this person's sets and reps. */
  others: string[]
  onRate: (exerciseId: string) => void
  onQuickAdd: (name: string) => void
}) {
  const { sheet, view } = props
  const entry = view.person.entry
  const inPlan = new Set(view.slots.map((s) => s.exerciseId))
  const hidden = new Set([...view.person.ratings.values()].filter((r) => r.hidden).map((r) => r.exerciseId))

  if (sheet.kind === 'accessory') {
    return (
      <AccessoryPicker
        title={view.extra ? 'Add an exercise' : 'Add an accessory'}
        base={suggestBase(view, props.gym)}
        lastTime={(exerciseId) => lastTimeText(view, exerciseId)}
        backDayNext={view.backDayNext}
        onClose={props.onClose}
        onPick={(exerciseId) => {
          props.onClose()
          addAccessory(entry.id, exerciseId, { forFollowers: props.share }).catch((e: unknown) =>
            props.onError((e as Error).message),
          )
        }}
        onRate={props.onRate}
        onAdd={props.onQuickAdd}
      />
    )
  }

  if (sheet.kind === 'saveGroup') {
    const picks = entry.accessories.filter((a) => !a.pinned)
    return (
      <SaveGroupSheet
        {...(view.extra ? { savedDay: { name: entry.extra?.name ?? '' } } : {})}
        dayName={view.dayName}
        items={picks.map((p) => ({ exerciseId: p.exerciseId, sets: p.sets, reps: p.reps }))}
        onClose={props.onClose}
        onSave={(name, items) => {
          const group = {
            name,
            items,
            // Today's supersets among these picks, by position, so they come back with the group.
            supersets: (entry.supersets ?? [])
              .map((g) => g.map((id) => picks.findIndex((p) => p.id === id)).filter((i) => i >= 0))
              .filter((g) => g.length > 1),
          }
          const saved = view.extra ? saveDay(entry.id, group) : saveAccessoryGroup(view.person.profile.id, entry.dayId, group)
          return saved.then(props.onClose)
        }}
      />
    )
  }

  const attempt = (work: Promise<unknown>) => {
    props.onClose()
    work.catch((e: unknown) => props.onError((e as Error).message))
  }

  if (sheet.kind === 'time') return <TimeSheet view={view} attempt={attempt} onClose={props.onClose} />

  if (sheet.kind === 'order') {
    return (
      <OrderSheet
        view={view}
        others={props.others.length > 0}
        onClose={props.onClose}
        onMove={(pickId, beforeId) =>
          // It stays open for the next move, so only a failure closes it.
          moveAccessory(entry.id, pickId, beforeId).catch((e: unknown) => {
            props.onClose()
            props.onError((e as Error).message)
          })
        }
      />
    )
  }

  const slot = view.slots.find((s) => s.slotId === sheet.slotId)
  if (!slot) return null
  const exercise = exerciseOf(slot.exerciseId)

  if (sheet.kind === 'menu') {
    return <LiftMenu view={view} slot={slot} others={props.others} attempt={attempt} onClose={props.onClose} onSheet={props.onSheet} />
  }

  if (sheet.kind === 'swap') {
    const pick = entry.accessories.find((a) => a.id === slot.slotId)
    return (
      <ExercisePicker
        title={`Swap ${exercise?.name ?? ''} for today`}
        hidden={hidden}
        exclude={inPlan}
        {...(pick && exercise
          ? {
              muscle: primaryMuscle(exercise),
              // It keeps its sets and reps, unless one of the two is held for time.
              detail: (e: Exercise) => sizeText({ sets: pick.sets, reps: e.unit === exercise.unit ? pick.reps : e.reps }, e),
            }
          : {
              first: {
                label: 'Alternates',
                ids: programSlotOf(view, slot.slotId)?.alternates ?? [],
                detail: (id: string) => swapDetail(view, slot.slotId, id),
              },
            })}
        last={[
          { label: 'Covered by your restriction', has: (e) => view.restrictions.some((r) => restricts(r, e)) },
          { label: 'Needs other equipment', has: (e) => !e.equipment.every((item) => props.gym.equipment.includes(item)) },
        ]}
        onClose={props.onClose}
        onPick={(exerciseId) =>
          attempt(pick ? swapAccessory(entry.id, pick.id, exerciseId) : swapExercise(entry.id, slot.slotId, exerciseId))
        }
      />
    )
  }

  if (sheet.kind === 'superset') {
    return (
      <Sheet title={`Superset ${exercise?.name ?? ''} with`} onClose={props.onClose}>
        <p className="muted small">
          Done back to back, a set of each, with the rest after the round. It goes round until they're all done.
        </p>
        <div>
          {supersetPartners(view, slot.slotId).map((p) => (
            <button
              key={p.slotId}
              type="button"
              className="picker-item"
              onClick={() => attempt(addToSuperset(entry.id, slot.slotId, p.slotId))}
            >
              <span className="grow">{exerciseName(p.exerciseId)}</span>
              {supersetOf(entry.supersets, p.slotId) && <span className="muted small">joins its superset</span>}
            </button>
          ))}
        </div>
      </Sheet>
    )
  }

  if (sheet.kind === 'goal') {
    if (!slot.maxOut) return null
    return (
      <GoalSheet
        title={exerciseName(slot.exerciseId)}
        maxOut={slot.maxOut}
        onClose={props.onClose}
        onSave={(goal) =>
          setMaxOut(entry.id, slot.slotId, goal === undefined ? {} : { goal })
            .then(props.onClose)
            .catch((e: unknown) => props.onError((e as Error).message))
        }
      />
    )
  }

  if (sheet.kind === 'resize') {
    const pick = entry.accessories.find((a) => a.id === slot.slotId)
    if (!pick) return null
    return (
      <AccessorySizeSheet
        title={exerciseName(slot.exerciseId)}
        sets={pick.sets}
        reps={pick.reps}
        seconds={exercise?.unit === 'seconds'}
        others={props.others}
        share={props.share && !pick.sized?.own}
        onClose={props.onClose}
        onSave={(sets, reps, share) =>
          updateAccessory(entry.id, pick.id, { sets, reps, ...(share === undefined ? {} : { own: !share }) }).then(props.onClose)
        }
      />
    )
  }

  const planned = slot.sets[sheet.index]
  if (!planned) return null
  const logged = setsOf(view, slot.slotId).find((s) => s.index === sheet.index)
  const prefill = readyWeight(view, slot, sheet.index)
  const title = `${exercise?.name ?? ''} · set ${sheet.index + 1}`

  if (sheet.kind === 'reps' && prefill !== undefined) {
    const now = setAt(slot, sheet.index, prefill) ?? planned
    return (
      <RepPicker
        title={title}
        target={`${weightText(prefill, exercise)} × ${targetText(now, exercise)}`}
        hints={sheet.short ? undefined : hintsFor(view, slot, sheet.index, prefill)}
        low={now.reps}
        high={now.repsMax}
        max={sheet.short ? now.reps : undefined}
        seconds={exercise?.unit === 'seconds'}
        onClose={props.onClose}
        onPick={(reps) => props.onLog(slot, sheet.index, now, { weight: prefill, reps })}
      />
    )
  }

  return (
    <SetEditor
      title={title}
      target={`${weightText(planned.weight, exercise)} × ${targetText(planned, exercise)}`}
      weight={logged?.weight ?? prefill}
      reps={logged?.reps ?? planned.repsMax ?? planned.reps}
      rpe={logged?.rpe}
      note={logged?.note}
      weightStep={exercise?.load === 'cable' ? props.gym.cableStep : 5}
      bodyweight={isBodyweight(exercise)}
      seconds={exercise?.unit === 'seconds'}
      saveLabel={logged ? 'Save' : 'Log set'}
      onClose={props.onClose}
      onSave={(values) => {
        if (!logged) return props.onLog(slot, sheet.index, setAt(slot, sheet.index, values.weight) ?? planned, values)
        attempt(updateSet(logged.id, values))
      }}
      onDelete={logged ? () => props.onDelete(logged) : undefined}
      onSkip={logged ? undefined : () => attempt(skipSet(entry.id, slot.slotId, sheet.index, true))}
    />
  )
}

/**
 * What used to be a row of buttons above every lift: things done once in a
 * while, kept out of the way of the check mark.
 */
function LiftMenu(props: {
  view: View
  slot: PlannedSlot
  others: string[]
  /** Closes the sheet and does it. */
  attempt: (work: Promise<unknown>) => void
  onClose: () => void
  onSheet: (sheet: SheetState) => void
}) {
  const { view, slot, attempt } = props
  const { entry, profile, follows } = view.person
  const { slotId } = slot
  const go = (kind: 'swap' | 'resize' | 'superset' | 'goal') => props.onSheet({ kind, profileId: profile.id, slotId })
  const started = setsOf(view, slotId).length > 0
  const programmed = programSlotOf(view, slotId)?.exerciseId
  const swapped = slot.role === 'main' && programmed !== undefined && programmed !== slot.exerciseId
  const pick = entry.accessories.find((a) => a.id === slotId)
  const { maxOut } = slot
  const done = new Set(setsOf(view, slotId).map((s) => s.index))
  const left = slot.sets.flatMap((s, index) => (done.has(index) ? [] : [{ ...s, index }]))
  const leftOut = left.length > 0 && left.every((s) => s.skipped)
  const ahead = pick && aheadOf(view, slotId)
  return (
    <Sheet title={exerciseName(slot.exerciseId)} onClose={props.onClose}>
      <div className="menu">
        {pick && (
          <MenuItem
            label="Change sets and reps"
            hint={`Now ${sizeText(pick, exerciseOf(slot.exerciseId))}`}
            onClick={() => go('resize')}
          />
        )}
        {ahead && (
          <MenuItem
            label="Do this next"
            hint={
              ahead.after
                ? `After ${listed(ahead.after.map((s) => exerciseName(s.exerciseId)))}`
                : `Before the other ${view.extra ? 'exercises' : 'accessories'}`
            }
            onClick={() => attempt(moveAccessory(entry.id, slotId, ahead.before))}
          />
        )}
        {pick && openRuns(view).length > 1 && (
          <MenuItem label="Change the order…" onClick={() => props.onSheet({ kind: 'order', profileId: profile.id })} />
        )}
        {pick && !started && (
          <MenuItem
            label={pick.swappedFrom ? 'Swap for something else' : 'Swap for today'}
            hint={props.others.length > 0 ? 'Just for you, at the same sets and reps' : 'Same sets and reps'}
            onClick={() => go('swap')}
          />
        )}
        {pick?.swappedFrom && !started && (
          <MenuItem
            label={`Back to ${exerciseName(pick.swappedFrom)}`}
            hint="Undoes the swap"
            onClick={() => attempt(swapAccessory(entry.id, slotId, undefined))}
          />
        )}
        {slot.role === 'main' && !started && (
          <MenuItem label={swapped ? 'Swap for something else' : 'Swap for today'} hint={entry.follow ? 'Just for you' : 'The program stays as it is'} onClick={() => go('swap')} />
        )}
        {swapped && !started && (
          <MenuItem
            label={`Back to ${exerciseName(programmed)}`}
            hint="Undoes the swap"
            onClick={() => attempt(swapExercise(entry.id, slotId, undefined))}
          />
        )}
        {swapped && !entry.follow && (
          <MenuItem
            label="Make the swap permanent"
            hint={follows ? `Just for you. The program you follow keeps ${exerciseName(programmed)}` : `Changes the program from ${exerciseName(programmed)}`}
            confirm={follows ? 'Tap again to keep it for yourself' : 'Tap again to change the program'}
            onClick={() => attempt(makeSwapPermanent(entry.id, slotId))}
          />
        )}
        {maxOut && (
          <MenuItem
            label="Set a goal"
            hint={
              maxOut.goal !== undefined
                ? `Now ${maxOut.goal}`
                : `Now ${maxOut.target}, from ${maxOut.best !== undefined ? 'the best recent e1RM' : 'the TM'}`
            }
            onClick={() => go('goal')}
          />
        )}
        {maxOut && !started && (
          <MenuItem label="Back to normal sets" onClick={() => attempt(setMaxOut(entry.id, slotId, undefined))} />
        )}
        {!maxOut && !started && view.maxable.has(slotId) && (
          <MenuItem label="Make this a 1RM day" hint="Builds up to a max instead of today's sets" onClick={() => attempt(setMaxOut(entry.id, slotId, {}))} />
        )}
        {pick && !supersetOf(entry.supersets, slotId) && supersetPartners(view, slotId).length > 0 && (
          <MenuItem label="Superset with…" hint="Back to back with another accessory" onClick={() => go('superset')} />
        )}
        {pick && supersetOf(entry.supersets, slotId) && (
          <MenuItem label="Take out of the superset" onClick={() => attempt(leaveSuperset(entry.id, slotId))} />
        )}
        {pick && !started && <MenuItem label="Remove from today" onClick={() => attempt(removeAccessory(entry.id, slotId))} />}
        {leftOut ? (
          <MenuItem label={started ? 'Put the rest back' : 'Put it back'} onClick={() => attempt(leaveOut(entry.id, slotId, []))} />
        ) : (
          (started || !pick) &&
          left.length > 0 && (
            <MenuItem
              label={started ? 'Leave out the rest' : 'Leave it out today'}
              hint={`Skips ${left.length === 1 ? 'its last set' : `the ${left.length} sets left`}.${left.some((s) => s.progression || s.tmTest) ? ' Its TM holds.' : ''}`}
              onClick={() => attempt(leaveOut(entry.id, slotId, left.map((s) => s.index)))}
            />
          )
        )}
        {slot.role === 'main' && started && !swapped && !maxOut && (
          <p className="muted small">Sets are logged for this lift, so it can't be swapped now. To change or skip a set, tap the line of sets.</p>
        )}
      </div>
    </Sheet>
  )
}

/** What's still to do, one to a row, to move up and down. A superset is one row. */
function OrderSheet(props: { view: View; others: boolean; onClose: () => void; onMove: (pickId: string, beforeId: string) => void }) {
  const { view } = props
  const rows = openRuns(view).map(({ letter, slots }) => {
    const first = slots[0]!
    const { done, total } = dayProgress(slots, view.logged)
    const pick = view.person.entry.accessories.find((a) => a.id === first.slotId)
    const what = letter ? 'Superset' : pick ? sizeText(pick, exerciseOf(first.exerciseId)) : ''
    return {
      id: first.slotId,
      name: slots.map((s) => exerciseName(s.exerciseId)).join(' + '),
      detail: [what, ...(done > 0 ? [`${done} of ${total} sets done`] : [])].join(' · '),
    }
  })
  // Rows trade places under the finger, so the second half of a double tap would move one back.
  const isRealTap = useTapGuard(rows.map((r) => r.id).join())
  return (
    <Sheet title="Change the order" onClose={props.onClose}>
      <p className="muted small">{props.others ? 'Just for you, and just for today.' : 'Just for today.'}</p>
      <ul className="list">
        {rows.map((row, i) => (
          <li key={row.id} className="edit-row">
            <span className="edit-main grow">
              <strong>{row.name}</strong>
              <span className="muted small">{row.detail}</span>
            </span>
            <MoveButtons
              label={row.name}
              first={i === 0}
              last={i === rows.length - 1}
              onMove={(delta) => {
                // Down is the same as the one below going up.
                const [moving, before] = delta < 0 ? [row, rows[i - 1]!] : [rows[i + 1]!, row]
                if (isRealTap()) props.onMove(moving.id, before.id)
              }}
            />
          </li>
        ))}
      </ul>
    </Sheet>
  )
}

/**
 * A 1RM day's target: the best recent e1RM unless a goal is set. Every set
 * of the day is worked out from it, so changing it moves them all.
 */
function GoalSheet(props: {
  title: string
  maxOut: NonNullable<PlannedSlot['maxOut']>
  onClose: () => void
  onSave: (goal: number | undefined) => void
}) {
  const [goal, setGoal] = useState(props.maxOut.target)
  return (
    <Sheet title={`${props.title}: 1RM goal`} onClose={props.onClose}>
      <p className="muted small">
        {props.maxOut.best !== undefined
          ? `Best e1RM in the last 12 weeks: ${Math.round(props.maxOut.best)}.`
          : 'No recent e1RM, so it starts from the TM.'}{' '}
        The build-up and attempts are worked out from the goal; the last attempt is the goal itself.
      </p>
      <Stepper label="Goal" value={goal} onChange={setGoal} min={45} step={5} format={(v) => `${v} lb`} />
      <div className="row">
        <button type="button" className="btn btn-big" onClick={() => props.onSave(goal)}>
          Save
        </button>
        {props.maxOut.goal !== undefined && props.maxOut.best !== undefined && (
          <button type="button" className="btn btn-quiet" onClick={() => props.onSave(undefined)}>
            Use best e1RM
          </button>
        )}
      </div>
    </Sheet>
  )
}

/** Today's sets × reps for an accessory. Whatever's chosen is where it starts next time too. */
function AccessorySizeSheet(props: {
  title: string
  sets: number
  reps: [number, number]
  seconds: boolean
  /** Who's training along. They get it too, with `share` ticked. */
  others: string[]
  share: boolean
  /** `share` is undefined when there's nobody to share it with. */
  onSave: (sets: number, reps: [number, number], share: boolean | undefined) => Promise<void>
  onClose: () => void
}) {
  const [share, setShare] = useState(props.share)
  const [sets, setSets] = useState(props.sets)
  const [low, setLow] = useState(props.reps[0])
  const [high, setHigh] = useState(props.reps[1])
  const [error, setError] = useState<string>()
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <div className="counts counts-spaced">
        <Stepper label="Sets" value={sets} min={1} max={10} onChange={setSets} />
        <Stepper
          label={props.seconds ? 'Seconds from' : 'Reps from'}
          value={low}
          min={1}
          onChange={(n) => {
            setLow(n)
            if (n > high) setHigh(n)
          }}
        />
        <Stepper label="to" value={high} min={low} onChange={setHigh} />
      </div>
      {props.others.length > 0 && (
        <label className="toggle">
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />{' '}
          <span className="stack">
            <span>Also for {listed(props.others)}</span>
            <span className="muted small">
              {share ? 'Whichever exercise they do for it.' : 'This one stays yours: their changes leave it alone too.'}
            </span>
          </span>
        </label>
      )}
      <p className="muted small">Next time this accessory comes up, it starts at this too.</p>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button
          type="button"
          className="btn grow"
          onClick={() => props.onSave(sets, [low, high], props.others.length > 0 ? share : undefined).catch((e: unknown) => setError((e as Error).message))}
        >
          Save
        </button>
      </div>
    </Sheet>
  )
}

/** Names today's picks as a group on this program day, or an extra day's as a saved day, to offer again next time. */
function SaveGroupSheet(props: {
  /** An extra day, with the name it goes by already. */
  savedDay?: { name: string }
  dayName: string
  items: AccessoryGroup['items']
  onSave: (name: string, items: AccessoryGroup['items']) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(props.savedDay?.name ?? '')
  const [error, setError] = useState<string>()
  return (
    <Sheet title={props.savedDay ? 'Save this day' : 'Save as a group'} onClose={props.onClose}>
      <p className="muted small">
        {props.savedDay
          ? 'Offered whenever you add an extra day. Saving under a name already used replaces that one.'
          : `Offered on ${props.dayName} from now on, ranked by how the workouts that used it went.`}
      </p>
      <ul className="plain-list small">
        {props.items.map((i) => (
          <li key={i.exerciseId}>
            {exerciseName(i.exerciseId)}: {i.sets} × {repRange(i.reps)}
          </li>
        ))}
      </ul>
      <div className="field section-label">
        <label className="label" htmlFor="group-name">
          Name
        </label>
        <input
          id="group-name"
          className="input"
          value={name}
          placeholder={props.savedDay ? 'Arms' : 'Back & biceps'}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button
          type="button"
          className="btn grow"
          onClick={() => props.onSave(name, props.items).catch((e: unknown) => setError((e as Error).message))}
        >
          {props.savedDay ? 'Save day' : 'Save group'}
        </button>
      </div>
    </Sheet>
  )
}
