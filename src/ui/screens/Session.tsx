import { Fragment, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { exerciseName, findExercise } from '../../data/exercises.ts'
import { addAccessory, applyAccessoryGroup } from '../../db/accessories.ts'
import type { SetRow } from '../../db/db.ts'
import { deleteSets, logSet, logWarmups, restoreSet, setFromPlan, setRest } from '../../db/logging.ts'
import { applySavedDay, discardPlan } from '../../db/plans.ts'
import {
  discardSession,
  finishSession,
  setActiveProfile,
  setRotate,
  skipEntry,
  startSession,
} from '../../db/sessions.ts'
import type { PlannedSet, PlannedSlot } from '../../engine/plan.ts'
import { DAY_FOCUS_LABELS } from '../../engine/program.ts'
import { backToBack, nextLifter, restSeconds } from '../../engine/session.ts'
import { fillSlots } from '../../engine/suggest.ts'
import type { Gym, Muscle } from '../../engine/types.ts'
import { gapText } from '../components/AccessoryPicker.tsx'
import { BackLink, ConfirmButton, MenuItem } from '../components/forms.tsx'
import { QuickAddSheet } from '../components/QuickAddSheet.tsx'
import { RatingSheet } from '../components/RatingSheet.tsx'
import type { SetValues } from '../components/SetEditor.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { useTapGuard, useWakeLock } from '../hooks.ts'
import { Icon } from '../icons.tsx'
import { GroupChoices, SavedDayChoices } from '../workout/choices.tsx'
import { useKeepInPlace, WORKOUT_END_ID } from '../workout/keepInPlace.ts'
import { LiftCard } from '../workout/LiftCard.tsx'
import { NotesField } from '../workout/NotesField.tsx'
import { DayProgress, PersonTabs, RestBar } from '../workout/rest.tsx'
import { WorkoutSheet, type SheetState } from '../workout/sheets.tsx'
import { exerciseOf, platesText, targetText, weightText } from '../workout/text.ts'
import { minutesLeft } from '../workout/TimeSheet.tsx'
import { useWorkout } from '../workout/useWorkout.ts'
import { accessoryRuns, isFolded, raceText, readyWeight, suggestBase, type View } from '../workout/view.ts'

/** The last thing done to a set, which can still be taken back. */
type Undoable = { profileId: string; slotId: string; text: string } & (
  | {
      kind: 'logged'
      setId: string
      entryId: string
      /** It was the set that was up, so the screen has moved on from it. */
      moved: boolean
    }
  | { kind: 'deleted'; set: SetRow }
)

/** How many exercises "Suggest" puts on an empty extra day. */
const SUGGESTED_EXTRA = 3

/** A day planned ahead, on the workout screen. */
export function PlanWorkout() {
  const { id = '' } = useParams()
  return <Session key={id} planId={id} />
}

/** Whether a set leads straight into its superset partner: no rest, and no handing the bar over. */
function straightOn(v: View, set: { slotId: string; index: number }): boolean {
  return backToBack(v.slots, [...v.logged, { ...set, warmup: false }], v.person.entry.supersets, set)
}

/** Whose turn it is once this person's next set is done. Themselves, if everyone else has finished. */
function lifterAfter(views: View[], v: View): string {
  return nextLifter(
    views.map((x) => x.person.profile.id),
    v.person.profile.id,
    (id) => {
      const other = views.find((x) => x.person.profile.id === id)
      if (!other) return false
      return other === v ? other.progress.total - other.progress.done > 1 : other.next !== undefined
    },
  )
}

export function Session({ planId }: { planId?: string } = {}) {
  const navigate = useNavigate()
  const workout = useWorkout(planId)
  const [sheet, setSheet] = useState<SheetState>()
  // Sheets that open over the picker, so closing them goes back to it.
  const [rateTarget, setRateTarget] = useState<{ profileId: string; exerciseId: string }>()
  const [quickAdd, setQuickAdd] = useState<{ profileId: string; name: string }>()
  const [shareWithFollowers, setShareWithFollowers] = useState(true)
  const [undoable, setUndoable] = useState<Undoable>()
  const [error, setError] = useState<string>()
  const header = useRef<HTMLDivElement>(null)
  useWakeLock(Boolean(workout?.session))

  const views = workout?.views ?? []
  const active = views.find((v) => v.person.profile.id === workout?.session?.activeProfileId) ?? views[0]
  // Logging a set moves the check mark to the next set, or to the next lifter with Rotate on.
  const isRealTap = useTapGuard(
    [active?.person.entry.id, active?.logged.length, active?.next?.slotId, active?.next?.index, sheet?.kind].join(':'),
  )
  useKeepInPlace(
    workout?.session && active && [active.person.entry.id, active.next?.slotId, active.next?.index].join(':'),
    header,
  )

  if (!workout) return null
  const { session, plan, gym, defaults } = workout
  if (planId !== undefined && !plan) {
    return (
      <>
        <BackLink to="/" label="Home" />
        <h1>Plan</h1>
        <p className="muted">This plan has been started or thrown away.</p>
      </>
    )
  }
  if (!session && !plan) {
    return (
      <>
        <h1>Workout</h1>
        <p className="muted">No workout in progress.</p>
        <Link to="/workout" className="btn btn-big">
          Start a workout
        </Link>
      </>
    )
  }
  if (!active) return null
  const { entry, profile, week } = active.person

  const run = (work: () => Promise<unknown>) => {
    setError(undefined)
    work().catch((e: unknown) => setError((e as Error).message))
  }

  async function log(v: View, slot: PlannedSlot, index: number, planned: PlannedSet, values: SetValues) {
    const set = { slotId: slot.slotId, index }
    const onwards = straightOn(v, set)
    const setId = await logSet(
      setFromPlan(v.person.entry, slot, index, planned, values),
      onwards ? 0 : restSeconds(planned, slot.role, defaults.rest),
    ).catch((e: unknown) => {
      throw new Error(`That set wasn't saved. Try again. (${(e as Error).message})`)
    })
    // Already saved by an earlier tap, which has moved things on too.
    if (setId === undefined) return
    setUndoable({
      kind: 'logged',
      setId,
      entryId: v.person.entry.id,
      profileId: v.person.profile.id,
      slotId: slot.slotId,
      moved: v.next?.slotId === slot.slotId && v.next.index === index,
      text: `${v.person.profile.name}: ${weightText(values.weight, exerciseOf(slot.exerciseId))} × ${values.reps}`,
    })
    if (!session!.rotate || views.length < 2 || onwards) return
    const next = lifterAfter(views, v)
    if (next !== session!.activeProfileId) await setActiveProfile(session!.id, next)
  }

  async function undoLogged(set: { setId: string; entryId: string; profileId: string }) {
    setUndoable(undefined)
    await deleteSets([set.setId])
    await setRest(set.entryId, undefined, undefined)
    if (set.profileId !== session!.activeProfileId) await setActiveProfile(session!.id, set.profileId)
  }

  async function takeBack(u: Undoable) {
    if (u.kind === 'logged') return undoLogged(u)
    setUndoable(undefined)
    await restoreSet(u.set)
  }

  async function deleteLogged(v: View, set: SetRow) {
    await deleteSets([set.id])
    setUndoable({
      kind: 'deleted',
      set,
      profileId: v.person.profile.id,
      slotId: set.slotId,
      text: `Deleted ${weightText(set.weight, exerciseOf(set.exerciseId))} × ${set.reps}`,
    })
  }

  async function warmUp(slot: PlannedSlot, done: boolean) {
    if (done) {
      await deleteSets(active!.logged.filter((s) => s.warmup && s.slotId === slot.slotId).map((s) => s.id))
    } else {
      await logWarmups(slot.warmups.map((w, i) => setFromPlan(entry, slot, i, w, { weight: w.weight ?? 0, reps: w.reps }, true)))
    }
  }

  const sheetView = sheet ? views.find((v) => v.person.profile.id === sheet.profileId) : undefined
  const followersOf = (v: View) =>
    // Someone on an extra day isn't doing the same workout, so picks stay apart.
    views.filter((x) => x.person.followsProfileId === v.person.profile.id && x.extra === v.extra)
  const followers = followersOf(active)
  const share = shareWithFollowers && followers.length > 0
  // Pinned accessories come with the day; only picks fill its open slots.
  const picked = entry.accessories.filter((a) => !a.pinned).length
  const emptySlots = Math.max(0, active.flexSlots - picked)

  // Undo sits on the set itself while it's showing. When the screen has moved
  // on to another lift or lifter, it follows, to just under what's up now.
  const undoShowing =
    undoable?.kind === 'logged' &&
    undoable.profileId === profile.id &&
    active.slots.some((s) => s.slotId === undoable.slotId && !isFolded(active, s))
  const undoBelow =
    undoable === undefined || undoShowing
      ? undefined
      : undoable.profileId === profile.id && !(undoable.kind === 'logged' && undoable.moved)
        ? undoable.slotId
        : (active.next?.slotId ?? WORKOUT_END_ID)
  const upNextId = session?.rotate && active.next && !straightOn(active, active.next) ? lifterAfter(views, active) : undefined
  const upNext = upNextId !== profile.id ? views.find((v) => v.person.profile.id === upNextId) : undefined

  const undoStrip = undoable && (
    <div className="card undo-strip" role="status">
      <span className="grow num">{undoable.text}</span>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => isRealTap() && run(() => takeBack(undoable))}>
        Undo
      </button>
    </div>
  )

  const card = (slot: PlannedSlot, supersetLabel?: string) => (
    <LiftCard
      key={`${entry.id}:${slot.slotId}`}
      view={active}
      slot={slot}
      gym={gym}
      run={run}
      supersetLabel={supersetLabel}
      planning={Boolean(plan)}
      onLog={(...set) => {
        if (isRealTap()) run(() => log(active, ...set))
      }}
      // One Undo at a time, for the last thing done: with Rotate on, this
      // person's last set isn't it while the strip offers someone else's.
      onUndo={
        undoable && !undoShowing
          ? undefined
          : (set) => {
              if (isRealTap()) run(() => undoLogged({ setId: set.id, entryId: entry.id, profileId: profile.id }))
            }
      }
      onSheet={(s) => isRealTap() && setSheet(s)}
      onWarmups={(s, done) => isRealTap() && run(() => warmUp(s, done))}
    />
  )
  /** What goes under a lift: Undo for a set that's out of sight, and who's up next. */
  const under = (slots: PlannedSlot[]) => (
    <>
      {slots.some((s) => s.slotId === undoBelow) && undoStrip}
      {upNext && slots.some((s) => s.slotId === active.next?.slotId) && (
        <UpNext view={upNext} gym={gym} besides={active.slots.find((s) => s.slotId === active.next?.slotId)?.exerciseId} />
      )}
    </>
  )

  async function fillAll(v: View, slots: number) {
    const used = v.person.entry.accessories.flatMap((a) =>
      Object.entries(findExercise(a.exerciseId)?.muscles ?? {})
        .filter(([, w]) => w === 1)
        .map(([m]) => m as Muscle),
    )
    const picks = fillSlots(
      {
        ...suggestBase(v, gym),
        projected: v.projected,
        targets: v.person.targets,
        focus: v.focus,
        usedToday: used,
      },
      slots,
    )
    if (picks.length === 0) throw new Error("Nothing's behind this week, so there's nothing to fill. Pick one by hand.")
    for (const e of picks) await addAccessory(v.person.entry.id, e.id, { forFollowers: share })
  }

  const allDone = views.every((v) => v.next === undefined) && views.some((v) => v.logged.some((s) => !s.warmup))
  // An extra day isn't in the week, so there's nothing to skip: alone, Cancel does it.
  const canSkip = !active.logged.some((s) => !s.warmup) && (!active.extra || views.length > 1)
  const canCancel = !views.some((v) => v.logged.length > 0)
  const left = minutesLeft(active)
  const racing = raceText(active)

  return (
    <div className="session">
      {plan && <BackLink to="/" label="Home" />}
      <div className={session ? 'session-top' : undefined} ref={header}>
        {session &&
          (views.length > 1 ? (
            <PersonTabs views={views} active={active} onPick={(id) => run(() => setActiveProfile(session.id, id))} />
          ) : (
            <DayProgress view={active} />
          ))}
        <RestBar key={entry.id} entry={entry} onChange={(ends, secs) => run(() => setRest(entry.id, ends, secs))} />
      </div>

      <div className="session-head">
        <div className="grow">
          {plan && <span className="muted small">Planning </span>}
          {/* On your own, the day is already in the header. */}
          {(plan || views.length > 1) && (
            <>
              <strong>{active.dayName}</strong>
              <span className="muted small"> · </span>
            </>
          )}
          <span className="muted small">
            Week {week?.number ?? 1}
            {week?.type === 'deload' ? ' · Deload' : ''}
            {week?.type === 'tmTest' ? ' · TM test' : ''}
            {session && racing && ` · ${racing}`}
          </span>
        </div>
        {views.length === 1 && left > 0 && (
          <button type="button" className="btn btn-quiet btn-small time-btn" onClick={() => setSheet({ kind: 'time', profileId: profile.id })}>
            <span className="num">≈ {left} min</span>
          </button>
        )}
        {session && views.length > 1 && (
          <label className="toggle small">
            <input
              type="checkbox"
              checked={session.rotate}
              onChange={(e) => run(() => setRotate(session.id, e.target.checked))}
            />{' '}
            Rotate
          </label>
        )}
      </div>

      {plan && (
        <p className="muted small">
          Pick the {active.extra ? 'exercises' : 'accessories'} now. Weights are worked out when it starts, so a TM change before then still counts.
        </p>
      )}

      {active.slots
        .filter((s) => s.role === 'main')
        .map((slot) => (
          <Fragment key={slot.slotId}>
            {card(slot)}
            {under([slot])}
          </Fragment>
        ))}

      <div className="acc-head">
        <h2 className="grow no-margin">
          {active.extra ? 'Exercises' : 'Accessories'}
          {active.day !== 'full' && <span className="muted small"> · {DAY_FOCUS_LABELS[active.day]} day</span>}
        </h2>
        {emptySlots > 0 && (
          <button type="button" className="btn btn-small" onClick={() => run(() => fillAll(active, emptySlots))}>
            Fill all
          </button>
        )}
        {active.extra && active.slots.length === 0 && active.gaps.length > 0 && (
          <button type="button" className="btn btn-quiet btn-small" onClick={() => run(() => fillAll(active, SUGGESTED_EXTRA))}>
            Suggest {SUGGESTED_EXTRA}
          </button>
        )}
      </div>
      {followers.length > 0 && (
        <label className="toggle small">
          <input type="checkbox" checked={shareWithFollowers} onChange={(e) => setShareWithFollowers(e.target.checked)} />{' '}
          Picks also go to {followers.map((f) => f.person.profile.name).join(' and ')}
        </label>
      )}
      {active.extra && active.slots.length === 0 && (
        <SavedDayChoices onApply={(id) => run(() => applySavedDay(entry.id, id))} />
      )}
      <GroupChoices
        view={active}
        onApply={(group) => run(() => applyAccessoryGroup(entry.id, group, { forFollowers: share }))}
      />
      {accessoryRuns(active).map((group) => (
        <Fragment key={group.slots[0]!.slotId}>
          {group.letter ? (
            <div className="superset">
              <p className="superset-head small">
                <strong>Superset {group.letter}</strong>
                <span className="muted"> · back to back, rest after each round</span>
              </p>
              {group.slots.map((slot, i) => card(slot, `${group.letter}${i + 1}`))}
            </div>
          ) : (
            card(group.slots[0]!)
          )}
          {under(group.slots)}
        </Fragment>
      ))}
      {Array.from({ length: emptySlots }, (_, i) => (
        <button
          key={i}
          type="button"
          className="slot-empty"
          onClick={() => setSheet({ kind: 'accessory', profileId: profile.id })}
        >
          <span className="grow">+ Choose accessory</span>
          {i === 0 && active.gaps[0] && <span className="muted small">{gapText(active.gaps[0])}</span>}
        </button>
      ))}
      {emptySlots === 0 && (
        <button
          type="button"
          className="btn btn-quiet add-accessory"
          onClick={() => setSheet({ kind: 'accessory', profileId: profile.id })}
        >
          {active.extra && active.slots.length === 0 ? '+ Add an exercise' : '+ Add another'}
        </button>
      )}

      {entry.accessories.some((a) => !a.pinned) && (
        <button
          type="button"
          className="btn btn-quiet btn-small save-group"
          onClick={() => setSheet({ kind: 'saveGroup', profileId: profile.id })}
        >
          {active.extra ? 'Save these exercises for another day' : 'Save these accessories as a group'}
        </button>
      )}

      <NotesField key={entry.id} entry={entry} onError={setError} />

      {plan && (
        <div className="session-foot">
          <button
            type="button"
            className="btn btn-big"
            onClick={() =>
              run(async () => {
                await startSession([{ profileId: plan.profileId, dayId: plan.dayId }])
                navigate('/session', { replace: true })
              })
            }
          >
            <Icon name="barbell" size="1.5rem" />
            Start this workout
          </button>
          <ConfirmButton
            label="Throw this plan away"
            confirmLabel="Tap again to throw it away"
            onConfirm={() =>
              run(async () => {
                await discardPlan(plan.id)
                navigate('/', { replace: true })
              })
            }
          />
        </div>
      )}

      {undoBelow === WORKOUT_END_ID && undoStrip}
      {session && (
        <div className="session-foot" id={WORKOUT_END_ID}>
          <ConfirmButton
            big
            primary={allDone}
            label="Finish workout"
            confirmLabel="Tap again to finish"
            onConfirm={() =>
              run(async () => {
                await finishSession(session.id)
                navigate(`/sessions/${session.id}`, { replace: true })
              })
            }
          />
          {(canSkip || canCancel) && (
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setSheet({ kind: 'leave', profileId: profile.id })}>
              {canSkip && canCancel ? 'Skip or cancel…' : canSkip ? 'Skip…' : 'Cancel…'}
            </button>
          )}
        </div>
      )}

      {/* Stuck to the bottom of the screen, not at the top: a set that didn't save has to be noticed. */}
      {error && (
        <div className="toast toast-end" role="alert">
          <span className="grow error">{error}</span>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setError(undefined)}>
            OK
          </button>
        </div>
      )}

      {sheet?.kind === 'leave' && session && (
        <Sheet title="Leave this workout" onClose={() => setSheet(undefined)}>
          <div className="menu">
            {canSkip && (
              <MenuItem
                label={
                  active.extra
                    ? `Drop ${profile.name}'s extra day`
                    : views.length > 1
                      ? `Skip ${profile.name}'s day`
                      : `Skip ${active.dayName}`
                }
                hint={active.extra ? 'The others carry on' : 'Marks the day skipped. Its lifts keep their TMs.'}
                confirm={active.extra ? 'Tap again to drop it' : 'Tap again to skip it'}
                onClick={() => {
                  setSheet(undefined)
                  run(async () => {
                    if ((await skipEntry(entry.id)) === 'ended') navigate('/', { replace: true })
                  })
                }}
              />
            )}
            {canCancel && (
              <MenuItem
                label="Cancel the workout"
                hint="Nothing's logged, so the day stays to do"
                confirm="Tap again to cancel it"
                onClick={() => {
                  setSheet(undefined)
                  run(async () => {
                    await discardSession(session.id)
                    navigate('/', { replace: true })
                  })
                }}
              />
            )}
          </div>
        </Sheet>
      )}

      {sheet && sheet.kind !== 'leave' && sheetView && (
        <WorkoutSheet
          sheet={sheet}
          view={sheetView}
          gym={gym}
          onClose={() => setSheet(undefined)}
          onSheet={setSheet}
          onLog={(slot, index, planned, values) => {
            setSheet(undefined)
            run(() => log(sheetView, slot, index, planned, values))
          }}
          onDelete={(set) => {
            setSheet(undefined)
            run(() => deleteLogged(sheetView, set))
          }}
          onError={setError}
          share={shareWithFollowers && followersOf(sheetView).length > 0}
          onRate={(exerciseId) => setRateTarget({ profileId: sheetView.person.profile.id, exerciseId })}
          onQuickAdd={(name) => setQuickAdd({ profileId: sheetView.person.profile.id, name })}
        />
      )}

      {rateTarget && (
        <RatingSheet
          profileId={rateTarget.profileId}
          exerciseId={rateTarget.exerciseId}
          onClose={() => setRateTarget(undefined)}
        />
      )}

      {quickAdd && (
        <QuickAddSheet
          name={quickAdd.name}
          onClose={() => setQuickAdd(undefined)}
          onSaved={(exercise) => {
            const v = views.find((x) => x.person.profile.id === quickAdd.profileId)
            setQuickAdd(undefined)
            setSheet(undefined)
            if (v) {
              const forFollowers = shareWithFollowers && followersOf(v).length > 0
              run(() => addAccessory(v.person.entry.id, exercise.id, { forFollowers }))
            }
          }}
        />
      )}
    </div>
  )
}

/** Who lifts next with Rotate on, and what to change the bar to for them. */
function UpNext({ view, gym, besides }: { view: View; gym: Gym; besides?: string }) {
  const { next } = view
  const slot = view.slots.find((s) => s.slotId === next?.slotId)
  const planned = next && slot?.sets[next.index]
  if (!next || !slot || !planned) return null
  const exercise = exerciseOf(slot.exerciseId)
  const weight = readyWeight(view, slot, next.index)
  const plates = platesText(weight, exercise, gym)
  return (
    <div className="card up-next">
      <span className="dot" style={{ background: view.person.profile.color }} />
      <span className="grow stack">
        <span>
          <strong>{view.person.profile.name} is next:</strong>{' '}
          {/* Only worth naming when it isn't the lift that's on the bar now. */}
          {slot.exerciseId !== besides && `${exerciseName(slot.exerciseId)} `}
          <span className="num">
            {weight !== undefined && `${weightText(weight, exercise)} × `}
            {targetText(planned, exercise)}
          </span>
        </span>
        {plates && <span className="muted small">{plates}</span>}
      </span>
    </div>
  )
}
