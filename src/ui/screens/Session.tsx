import { Fragment, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { exerciseName, findExercise } from '../../data/exercises.ts'
import { addAccessory, applyAccessoryGroup, fillAccessories } from '../../db/accessories.ts'
import { loadShots } from '../../db/challenges.ts'
import type { SetRow } from '../../db/db.ts'
import { deleteSets, logSet, logWarmups, restoreSet, setFromPlan, setRest, undoSet } from '../../db/logging.ts'
import { applySavedDay, discardPlan } from '../../db/plans.ts'
import { setActiveProfile, setRotate } from '../../db/screen.ts'
import { tellBests } from '../../db/notices.ts'
import { discardSession, finishSession, skipEntry, startSession } from '../../db/sessions.ts'
import type { PlannedSet, PlannedSlot } from '../../engine/plan.ts'
import { isExtraDay } from '../../engine/extra.ts'
import { DAY_FOCUS_LABELS } from '../../engine/program.ts'
import { backToBack, nextInSlot, nextLifter, restSeconds, setAt } from '../../engine/session.ts'
import { progressOf, type NowTraining } from '../../engine/together.ts'
import { fillSlots } from '../../engine/suggest.ts'
import type { Gym, Muscle } from '../../engine/types.ts'
import { gapText } from '../components/AccessoryPicker.tsx'
import { Back, BackLink, ConfirmButton, JUST_FINISHED, MenuItem } from '../components/forms.tsx'
import { JoinSheet, whoText } from '../components/JoinSheet.tsx'
import { QuickAddSheet } from '../components/QuickAddSheet.tsx'
import { RatingSheet } from '../components/RatingSheet.tsx'
import type { SetValues } from '../components/SetEditor.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { listed } from '../format.ts'
import { useLive, useOnceReady, useTapGuard, useWakeLock } from '../hooks.ts'
import { Icon } from '../icons.tsx'
import { GroupChoices, SavedDayChoices } from '../workout/choices.tsx'
import { ACCESSORIES_ID, LIFTS_ID, UNDO_ABOVE_ID, useKeepInPlace, WORKOUT_END_ID } from '../workout/keepInPlace.ts'
import { LiftCard } from '../workout/LiftCard.tsx'
import { NotesField } from '../workout/NotesField.tsx'
import { DayProgress, PersonTabs, RestBar, tabOf, type PersonTab } from '../workout/rest.tsx'
import { WorkoutSheet, type SheetState } from '../workout/sheets.tsx'
import { exerciseOf, platesText, targetText, weightText } from '../workout/text.ts'
import { minutesLeft } from '../workout/TimeSheet.tsx'
import { useTogether } from '../workout/useTogether.ts'
import { useWorkout } from '../workout/useWorkout.ts'
import { accessoryRuns, raceText, readyWeight, suggestBase, undoSpot, type View } from '../workout/view.ts'
import { ShotCard, shotSet } from '../workout/ShotCard.tsx'
import { Offers, TheirTurn, Watching } from '../workout/Watching.tsx'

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

const theirTab = (p: NowTraining): PersonTab => ({
  id: p.workout,
  name: p.name,
  color: p.color,
  ...(p.lifts ? { progress: progressOf(p) } : {}),
  restEndsAt: p.rest?.endsAt,
  restSeconds: p.rest?.seconds,
  finished: p.finishedAt !== undefined,
})

export function Session({ planId }: { planId?: string } = {}) {
  const navigate = useNavigate()
  const workout = useWorkout(planId)
  const [sheet, setSheet] = useState<SheetState>()
  // Sheets that open over the picker, so closing them goes back to it.
  const [rateTarget, setRateTarget] = useState<{ profileId: string; exerciseId: string }>()
  const [quickAdd, setQuickAdd] = useState<{ profileId: string; name: string }>()
  const [sharePicks, setSharePicks] = useState(true)
  const [latest, setUndoable] = useState<Undoable>()
  const [error, setError] = useState<string>()
  const header = useRef<HTMLDivElement>(null)
  useWakeLock(Boolean(workout?.session))

  const views = workout?.views ?? []
  const undoable = useOnceReady(latest, latest?.kind !== 'logged' || views.some((v) => v.logged.some((s) => s.id === latest.setId)))
  const together = useTogether(workout?.session, views)
  const shots = useLive(() => loadShots(), [])
  /** Someone training along on their own phone, whose tab is open. A reload goes back to your own. */
  const [watching, setWatching] = useState<string>()
  const [joining, setJoining] = useState(false)
  const watched = together?.others.find((p) => p.workout === watching)
  const active = views.find((v) => v.person.profile.id === workout?.activeProfileId) ?? views[0]
  // Logging a set moves the check mark to the next set, or to the next lifter with Rotate on.
  const isRealTap = useTapGuard(
    [active?.person.entry.id, active?.logged.length, active?.next?.slotId, active?.next?.index, sheet?.kind].join(':'),
  )
  useKeepInPlace(
    workout?.session && active && !watched ? [active.person.entry.id, active.next?.slotId, active.next?.index].join(':') : undefined,
    active?.person.entry.accessories.map((a) => a.id) ?? [],
    header,
  )

  if (!workout) return null
  const { session, plan, gym, defaults, activeProfileId, rotate } = workout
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
      onwards ? 0 : restSeconds(planned, slot.role, defaults.rest, nextInSlot(slot, [...v.logged, { ...set, warmup: false }])),
    ).catch((e: unknown) => {
      throw new Error(`That set wasn't saved. Try again. (${(e as Error).message})`)
    })
    // Already saved by an earlier tap, which has moved things on too.
    if (setId === undefined) return
    const exercise = exerciseOf(slot.exerciseId)
    setUndoable({
      kind: 'logged',
      setId,
      entryId: v.person.entry.id,
      profileId: v.person.profile.id,
      slotId: slot.slotId,
      moved: v.next?.slotId === slot.slotId && v.next.index === index,
      // Away from its lift, so it says which one, and whose when several people log here.
      text: [
        ...(views.length > 1 ? [v.person.profile.name] : []),
        exerciseName(slot.exerciseId),
        `${weightText(values.weight, exercise)} × ${values.reps}${exercise?.unit === 'seconds' ? ' s' : ''}`,
      ].join(' · '),
    })
    if (!rotate || views.length < 2 || onwards) return
    const next = lifterAfter(views, v)
    if (next !== activeProfileId) await setActiveProfile(session!.id, next)
  }

  async function undoLogged(set: { setId: string; entryId: string; profileId: string }) {
    setUndoable(undefined)
    await undoSet({ id: set.setId, entryId: set.entryId })
    if (set.profileId !== activeProfileId) await setActiveProfile(session!.id, set.profileId)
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
  /** The ones training along on their own phones, for this phone's owner. */
  const onTheirPhones = (v: View) =>
    v.person.profile.id === together?.me
      ? together.others.filter((p) => p.finishedAt === undefined && (p.extra ?? false) === v.extra).map((p) => p.name)
      : []
  /** Everyone else who gets this person's picks: here, and from the workout's owner to the others' phones. */
  const picksGoTo = (v: View) => [...followersOf(v).map((f) => f.person.profile.name), ...onTheirPhones(v)]
  const company = picksGoTo(active)
  const share = sharePicks && company.length > 0
  // Pinned accessories come with the day; only picks fill its open slots.
  const picked = entry.accessories.filter((a) => !a.pinned).length
  const emptySlots = Math.max(0, active.flexSlots - picked)

  const undoAt = undoable && undoSpot(active, undoable)
  const upNextId = rotate && active.next && !straightOn(active, active.next) ? lifterAfter(views, active) : undefined
  const upNext = upNextId !== profile.id ? views.find((v) => v.person.profile.id === upNextId) : undefined
  const others = session ? (together?.others ?? []) : []
  const mine = profile.id === together?.me
  // Someone else has the bar first. Only worth saying to someone who's waiting for it.
  const nextSlot = active.slots.find((s) => s.slotId === active.next?.slotId)
  const theirTurn =
    mine && together.turn && nextSlot?.role === 'main' ? others.find((p) => p.workout === together.turn?.workout) : undefined
  // Someone who joined others can't join more people: that would be leaving. They can join, though.
  const joinable = session && mine && !(session.joined && others.length > 0) ? together.joinable[0] : undefined
  const tabbed = views.length > 1 || others.length > 0 || joinable !== undefined
  const tabs = [
    ...views.map((v) => ({ ...tabOf(v), up: v.person.profile.id === together?.me && together.turn?.workout === session?.id })),
    ...others.map((p) => ({ ...theirTab(p), up: p.workout === together?.turn?.workout })),
  ]

  const undoStrip = undoable && (
    <div id={undoAt?.place === 'above' ? UNDO_ABOVE_ID : undefined} className="card undo-strip" role="status">
      <span className="grow num">{undoable.text}</span>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => isRealTap() && run(() => takeBack(undoable))}>
        Undo
      </button>
    </div>
  )

  const card = (slot: PlannedSlot, supersetLabel?: string) => (
    <Fragment key={`${entry.id}:${slot.slotId}`}>
      {undoAt?.place === 'above' && undoAt.slotId === slot.slotId && undoStrip}
      <LiftCard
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
          undoAt && undoAt.place !== 'set'
            ? undefined
            : (set) => {
                if (isRealTap()) run(() => undoLogged({ setId: set.id, entryId: entry.id, profileId: profile.id }))
              }
        }
        onSheet={(s) => isRealTap() && setSheet(s)}
        onWarmups={(s, done) => isRealTap() && run(() => warmUp(s, done))}
      />
    </Fragment>
  )
  // Where a shot was called, or could be. Below the next set, so it never moves that.
  const shotSlot = session && mine && shots?.ready && (shots.mine || others.length > 0) ? (shots.mine?.slotId ?? shotSet(active)?.slot.slotId) : undefined
  /** What goes under a lift: Undo for a set of its own that's out of sight, and who's up next. */
  const under = (slots: PlannedSlot[]) => (
    <>
      {undoAt?.place === 'under' && slots.some((s) => s.slotId === undoAt.slotId) && undoStrip}
      {upNext && slots.some((s) => s.slotId === active.next?.slotId) && (
        <UpNext view={upNext} gym={gym} besides={nextSlot?.exerciseId} />
      )}
      {theirTurn && slots.some((s) => s.slotId === nextSlot?.slotId) && <TheirTurn person={theirTurn} gym={gym} besides={nextSlot?.exerciseId} />}
      {shots && slots.some((s) => s.slotId === shotSlot) && <ShotCard view={active} shots={shots} run={run} />}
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
    const { id, accessories } = v.person.entry
    await fillAccessories(id, picks.map((e) => e.id), accessories.length, { forFollowers: share })
  }

  const allDone = views.every((v) => v.next === undefined) && views.some((v) => v.logged.some((s) => !s.warmup))
  // An extra day isn't in the week, so there's nothing to skip: alone, Cancel does it.
  const canSkip = !active.logged.some((s) => !s.warmup) && (!isExtraDay(entry.dayId) || views.length > 1)
  const canCancel = !views.some((v) => v.logged.length > 0)
  const left = minutesLeft(active)
  const racing = raceText(active)

  const top = (
    <div className={session ? 'session-top' : undefined} ref={header}>
      {session &&
        (tabbed ? (
          <PersonTabs
            tabs={tabs}
            active={watched?.workout ?? profile.id}
            join={joinable && { name: whoText(joinable), color: joinable[0]!.color, onTap: () => setJoining(true) }}
            onPick={(id) => {
              const local = views.some((v) => v.person.profile.id === id)
              setWatching(local ? undefined : id)
              if (local && id !== activeProfileId) run(() => setActiveProfile(session.id, id))
            }}
          />
        ) : (
          <DayProgress view={active} />
        ))}
      {/* Your own rest, also while you look at someone else's sets. */}
      <RestBar key={entry.id} entry={entry} onChange={(ends, secs) => run(() => setRest(entry.id, ends, secs))} />
    </div>
  )
  const joinSheet = joining && joinable && <JoinSheet profileId={profile.id} people={joinable} onClose={() => setJoining(false)} />
  const behind = others.length > 0 && together?.offline && (
    <p className="muted small">No connection right now, so the others' sets may be behind. Yours are saved.</p>
  )
  if (watched) {
    return (
      <div className="session">
        {top}
        {behind}
        <Watching key={watched.workout} person={watched} gym={gym} />
        {joinSheet}
      </div>
    )
  }
  return (
    <div className="session">
      {plan && <Back to="/" />}
      {top}
      {behind}

      <div className="session-head">
        <div className="grow">
          {plan && <span className="muted small">Planning </span>}
          {/* On your own, the day is already in the header. */}
          {(plan || tabbed) && (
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
              checked={rotate}
              onChange={(e) => run(() => setRotate(session.id, e.target.checked))}
            />{' '}
            Rotate
          </label>
        )}
      </div>

      {together && together.newer.length > 0 && (
        <p className="muted small">
          {listed(together.newer)} {together.newer.length > 1 ? 'have' : 'has'} a newer version of the app. Close and reopen this one after
          your workout to train together.
        </p>
      )}

      {plan && (
        <p className="muted small">
          Pick the {active.extra ? 'exercises' : 'accessories'} now. Weights are worked out when it starts, so a TM change before then still counts.
        </p>
      )}

      <div id={LIFTS_ID} />
      {active.slots
        .filter((s) => s.role === 'main')
        .map((slot) => (
          <Fragment key={slot.slotId}>
            {card(slot)}
            {under([slot])}
          </Fragment>
        ))}

      <div className="acc-head" id={ACCESSORIES_ID}>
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
      {company.length > 0 && (
        <label className="toggle small">
          <input type="checkbox" checked={sharePicks} onChange={(e) => setSharePicks(e.target.checked)} /> Picks also go to {listed(company)}
        </label>
      )}
      {mine && <Offers offers={together.offers} run={run} />}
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

      {!entry.follow && entry.accessories.some((a) => !a.pinned) && (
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

      {undoAt?.place === 'end' && undoStrip}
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
                void tellBests(session.id).catch((e: unknown) => console.error('Telling the others failed', e))
                navigate(`/sessions/${session.id}`, { replace: true, state: JUST_FINISHED })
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
                  isExtraDay(entry.dayId)
                    ? `Drop ${profile.name}'s extra day`
                    : views.length > 1
                      ? `Skip ${profile.name}'s day`
                      : `Skip ${active.dayName}`
                }
                hint={isExtraDay(entry.dayId) ? 'The others carry on' : 'Marks the day skipped. Its lifts keep their TMs.'}
                confirm={isExtraDay(entry.dayId) ? 'Tap again to drop it' : 'Tap again to skip it'}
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
                hint={
                  entry.plannedAt !== undefined
                    ? "Nothing's logged, so it goes back to being a plan"
                    : active.extra
                      ? "Nothing's logged, so this extra day goes, exercises and all"
                      : entry.follow && entry.follow.countsAs === undefined
                        ? "Nothing's logged, so nothing's kept"
                        : "Nothing's logged, so the day stays to do"
                }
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
          share={sharePicks && picksGoTo(sheetView).length > 0}
          others={plan ? [] : onTheirPhones(sheetView)}
          onRate={(exerciseId) => setRateTarget({ profileId: sheetView.person.profile.id, exerciseId })}
          onQuickAdd={(name) => setQuickAdd({ profileId: sheetView.person.profile.id, name })}
        />
      )}

      {joinSheet}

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
              const forFollowers = sharePicks && picksGoTo(v).length > 0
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
  if (!next || !slot) return null
  const exercise = exerciseOf(slot.exerciseId)
  const weight = readyWeight(view, slot, next.index)
  const planned = setAt(slot, next.index, weight)
  if (!planned) return null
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
