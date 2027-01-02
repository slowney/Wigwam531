import { allExercises, findExercise } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import { MAX_SUPERSET } from '../../db/accessories.ts'
import type { SetRow } from '../../db/db.ts'
import { weekState } from '../../db/weeks.ts'
import type { PastTraining, WorkoutPerson } from '../../db/workout.ts'
import { DEFAULT_REST, type WarmupPlan } from '../../engine/defaults.ts'
import { findDay, openSlots } from '../../engine/deload.ts'
import { isApart, isExtraDay, weekDay } from '../../engine/extra.ts'
import { followedDay, followSchemes } from '../../engine/follow.ts'
import { ghostFor, race, repsToBeatGhost, type Ghost, type Race } from '../../engine/ghost.ts'
import { drivesTm } from '../../engine/maxout.ts'
import { cycleWeeks, type PlannedSlot } from '../../engine/plan.ts'
import { planFor } from '../../engine/planner.ts'
import { dayFocus, dayLabel, focusMuscles, hardOnBack, requiredTms, type DayFocus, type MainSlot, type ProgramDay } from '../../engine/program.ts'
import { recordsBefore, repsToBeat, type PrCheck } from '../../engine/records.ts'
import { schemeShape, type SchemeLookup } from '../../engine/schemes.ts'
import {
  dayProgress,
  deloadWeekIds,
  lastSessionSets,
  nextSet,
  prChecks,
  slotCollapsed,
  supersetOf,
} from '../../engine/session.ts'
import { activeRestrictions, behind, focusExtras, type FocusState, type Gap, type SuggestInput } from '../../engine/suggest.ts'
import { fullPace, type Pace } from '../../engine/time.ts'
import type { Gym, Restriction } from '../../engine/types.ts'
import { projectedWeek, type MuscleCounts } from '../../engine/volume.ts'
import { statusOf } from '../../engine/week.ts'
import { formatDate, repRange, setsLine } from '../format.ts'
import { exerciseOf, isBodyweight } from './text.ts'

interface Person extends WorkoutPerson {
  /** Everything they've logged, today's sets included. */
  history: SetRow[]
  /** Their sets outside deload weeks: what "last time" means for a weight. */
  usual: SetRow[]
  /** Every other workout of theirs, for ranking accessory groups by how they went. */
  workouts: Array<{ groups?: string[]; rating?: number }>
}

export function personOf(person: WorkoutPerson, past: PastTraining): Person {
  const deloads = deloadWeekIds(person.weeks)
  const history = [...(past.sets.get(person.profile.id) ?? []), ...person.today]
  return {
    ...person,
    history,
    usual: deloads.size ? history.filter((s) => !deloads.has(s.weekId)) : history,
    workouts: past.workouts.get(person.profile.id) ?? [],
  }
}

/** One person's workout, worked out from what's stored. */
export interface View {
  person: Person
  slots: PlannedSlot[]
  dayName: string
  /** Just the exercises chosen for it, on top of the program. Not someone else's day, which has lifts of its own. */
  extra: boolean
  /** This session's sets for this person. */
  logged: SetRow[]
  next?: { slotId: string; index: number }
  progress: { done: number; total: number }
  prs: Map<string, PrCheck>
  /** Open accessory slots on today's program day. */
  flexSlots: number
  /** Today's accessory focus (see DayFocus). */
  day: DayFocus
  /** Muscles projected to finish the week short. */
  gaps: Gap[]
  projected: MuscleCounts
  focus: FocusState
  restrictions: Restriction[]
  lastDone: Map<string, number>
  /** Main slots that can be made a 1RM day today: the TM-driving lift, on a normal week. */
  maxable: Set<string>
  /** The next pending day, if it's hard on the lower back. */
  backDayNext?: string
  /** Last cycle's sets, to race. */
  ghost?: Ghost
  race?: Race
  /** Seconds between this person's sets, for how long is left. */
  pace: Pace
}

export function viewOf(person: Person, gym: Gym, now: number, warmups?: WarmupPlan, pace: Pace = fullPace({}, DEFAULT_REST)): View {
  const { program, week, weeks, tms, history, entry } = person
  const source = program && { program, week, weeks, tms, history, gym, warmups, lookup: findExercise, schemes: findScheme }
  const slots = (source && planFor(source, entry.dayId, entry)?.slots) ?? []
  const logged = person.today
  // Labelled from the program day, so a swap for today doesn't rename it.
  const extra = isApart(entry)
  const programDay = dayOf(person)

  const otherPending = (program?.days ?? []).filter(
    (d) => d.id !== weekDay(entry) && (!week || statusOf(weekState(week), d.id) === 'pending'),
  )
  const weekSets = history.filter((s) => s.weekId === entry.weekId)
  const otherPlans = otherPending.flatMap((d) => (source && planFor(source, d.id)?.day) ?? [])
  const projected = projectedWeek({
    loggedThisWeek: weekSets,
    today: slots,
    loggedToday: logged,
    otherPendingDays: otherPlans,
    lookup: findExercise,
  })
  // A focus counts accessory sets only, so the same projection without the main lifts.
  const focus: FocusState = {
    extras: focusExtras(person.profile.focuses ?? [], now),
    accessory: projectedWeek({
      loggedThisWeek: weekSets.filter((s) => s.role === 'accessory'),
      today: slots.filter((s) => s.role === 'accessory'),
      loggedToday: logged,
      otherPendingDays: otherPlans.map((d) => ({ ...d, mains: [] })),
      lookup: findExercise,
    }),
  }
  const lastDone = new Map<string, number>()
  for (const s of history) {
    if (!s.warmup && s.at > (lastDone.get(s.exerciseId) ?? 0)) lastDone.set(s.exerciseId, s.at)
  }
  // Today's accessory lean, from the program day as written (a swap doesn't change it).
  const day: DayFocus = programDay ? dayFocus(programDay, findExercise) : 'full'
  const nextDay = otherPending[0]
  const ghost =
    week && !isExtraDay(entry.dayId)
      ? ghostFor({
          lifts: slots.filter((s) => s.role === 'main'),
          week,
          weeks,
          history,
          cycleLength: program ? cycleWeeks(program, findScheme).length : 0,
        })
      : undefined

  return {
    person,
    slots,
    dayName: entry.follow ? (entry.extra?.name ?? '') : programDay ? dayLabel(programDay, findExercise) : 'Unknown day',
    extra,
    logged,
    next: nextSet(slots, logged, entry.supersets),
    progress: dayProgress(slots, logged),
    prs: prChecks(history, deloadWeekIds(weeks)),
    flexSlots: programDay ? openSlots(programDay, week?.type ?? 'normal') : 0,
    // A 5/3/1 deload isn't chasing weekly targets.
    gaps: week?.deload ? [] : behind(projected, person.targets, focus, focusMuscles(day)),
    day,
    projected,
    focus,
    restrictions: activeRestrictions(person.restrictions, now),
    lastDone,
    maxable: new Set(
      week?.type === 'normal' && !entry.follow
        ? (programDay?.mains ?? []).filter((m) => drivesTm(findScheme(m.schemeId))).map((m) => m.id)
        : [],
    ),
    backDayNext: nextDay && hardOnBack(nextDay, findExercise) ? dayLabel(nextDay, findExercise) : undefined,
    ghost,
    race: ghost && race(ghost, logged),
    pace,
  }
}

/** The pieces of a suggestion request that don't change while the picker is open. */
export function suggestBase(view: View, gym: Gym): Omit<SuggestInput, 'only' | 'sort'> {
  return {
    exercises: allExercises(),
    ratings: view.person.ratings,
    equipment: new Set(gym.equipment),
    restrictions: view.restrictions,
    gaps: view.gaps,
    exclude: new Set(view.slots.map((s) => s.exerciseId)),
    lastDone: view.lastDone,
    day: view.day,
  }
}

/** One lift's working sets logged today. */
export const setsOf = (view: View, slotId: string): SetRow[] =>
  view.logged.filter((s) => s.slotId === slotId && !s.warmup)

/** The working set this person logged last, whichever lift it was. */
export function lastLogged(view: View): SetRow | undefined {
  return view.logged.reduce<SetRow | undefined>((a, b) => (b.warmup || (a && a.at > b.at) ? a : b), undefined)
}

/**
 * The weight a set would be logged at if nothing's changed: the plan's, or
 * for work without a set weight, one nudged with − / + or the last set's.
 */
export function readyWeight(view: View, slot: PlannedSlot, index: number): number | undefined {
  const planned = slot.sets[index]
  const nudged = view.person.entry.weights?.[slot.slotId]
  if (slot.kind === 'range') return nudged ?? setsOf(view, slot.slotId).at(-1)?.weight ?? planned?.weight
  return planned?.maxOut === 'attempt' ? (nudged ?? planned.weight) : planned?.weight
}

const repsText = (n: number) => `${n} ${n === 1 ? 'rep' : 'reps'}`

/**
 * Worth knowing before a set: how far to take a + set and how many reps make a
 * PR, what this same set did last cycle, and why an accessory goes past its
 * usual range.
 */
export function hintsFor(view: View, slot: PlannedSlot, index: number, weight: number | undefined): string[] {
  const planned = slot.sets[index]
  if (!planned || weight === undefined) return []
  const reach = slot.carried?.reach
  if (reach && weight === slot.carried?.weight) return [`${reach.weight} lb after a set of ${reach.reps}`]
  if (slot.role !== 'main') return []
  const hints: string[] = []
  // Light on purpose, so nothing on a deload is a PR.
  if (planned.amrap && view.person.week?.type !== 'deload') {
    // First, because the reps to beat below would have anyone go to failure, and that builds no more strength.
    hints.push('Stop with a rep or two left')
    const { e1rm, reps } = repsToBeat(weight, planned.reps, recordsBefore(view.person.history, slot.exerciseId, view.person.entry.sessionId))
    const best = e1rm && `beats your best e1RM (${Math.round(e1rm.best)})`
    if (reps !== undefined) hints.push(`${repsText(reps)} for a rep PR${e1rm ? `, ${e1rm.reps} ${best}` : ''}`)
    else if (e1rm) hints.push(`${repsText(e1rm.reps)} ${best}`)
  }
  const then = view.ghost?.sets.get(slot.slotId)?.get(index)
  if (then) {
    const beats = planned.amrap ? ` · ${repsToBeatGhost(weight, then)} beats it` : ''
    hints.push(`${view.ghost!.cycle ? 'Last cycle' : 'Last time'}: ${then.weight} × ${then.reps}${beats}`)
  }
  return hints
}

/** "3 sets up on last cycle": how the race is going. */
export function raceText(view: Pick<View, 'race' | 'ghost'>): string | undefined {
  if (!view.race || !view.ghost) return undefined
  const by = view.race.ahead - view.race.behind
  const then = view.ghost.cycle ? 'last cycle' : 'last time'
  return by === 0 ? `level with ${then}` : `${Math.abs(by)} ${Math.abs(by) === 1 ? 'set' : 'sets'} ${by > 0 ? 'up on' : 'behind'} ${then}`
}

/** Folded to a line: by hand, or because it's finished. */
export function isFolded(view: View, slot: PlannedSlot, planning = false): boolean {
  const manual = view.person.folded[slot.slotId]
  // Left out altogether, by "Short on time" say: nothing in it to see.
  if (manual === undefined && slot.sets.length > 0 && slot.sets.every((s) => s.skipped)) return true
  // Planning is about the accessories: the main lifts start folded.
  return planning ? (manual ?? slot.role === 'main') : slotCollapsed(manual, dayProgress([slot], view.logged))
}

/** Where Undo for the last thing done to a set goes. Above and under are about a lift's card. */
export type UndoSpot = { place: 'set' | 'end' } | { place: 'above' | 'under'; slotId: string }

/**
 * Undo sits on the set itself while that shows. Once the lift has folded, or
 * the screen has moved on to another lifter, it goes above what's up now: what
 * was just done, then what's next. Under it, it would read as part of that one.
 * A set deleted or done out of order (not `moved`) keeps it under its own lift,
 * because the screen hasn't gone anywhere.
 */
export function undoSpot(view: View, done: { kind: 'logged' | 'deleted'; profileId: string; slotId: string; moved?: boolean }): UndoSpot {
  const own = done.profileId === view.person.profile.id
  const showing = view.slots.some((s) => s.slotId === done.slotId && !isFolded(view, s))
  if (own && done.kind === 'logged' && showing) return { place: 'set' }
  if (own && !(done.kind === 'logged' && done.moved)) return { place: 'under', slotId: done.slotId }
  return view.next ? { place: 'above', slotId: view.next.slotId } : { place: 'end' }
}

/** "Oct 14 · 35×12 · 35×12 · 40×10" for the last session that did this exercise. */
export function lastTimeText(view: View, exerciseId: string): string | undefined {
  const sets = lastSessionSets(view.person.usual, exerciseId, view.person.entry.sessionId)
  const first = sets[0]
  if (!first) return undefined
  const exercise = exerciseOf(exerciseId)
  return `${formatDate(first.at)} · ${setsLine(sets, { bodyweight: isBodyweight(exercise), seconds: exercise?.unit === 'seconds' })}`
}

/** How an alternate would run in this slot: the same sets off its own TM, or the slot's shape at a picked weight. */
export function swapDetail(view: View, slotId: string, exerciseId: string): string | undefined {
  const scheme = schemesOf(view.person)(programSlotOf(view, slotId)?.schemeId ?? '')
  if (!scheme) return undefined
  // On someone else's day, only TMs that are kept up: their own program's and the day's.
  const { follow } = view.person.entry
  const hasTm = follow
    ? follow.numbers[exerciseId] !== undefined || (view.person.tms[exerciseId] !== undefined && !!view.person.program && requiredTms(view.person.program, findScheme).includes(exerciseId))
    : view.person.tms[exerciseId] !== undefined
  if (hasTm && scheme.kind === 'percent') return `Same sets, off its own TM`
  const shape = schemeShape(scheme)
  return shape ? `${shape.sets} × ${repRange(shape.reps)}, weight you pick` : undefined
}

/**
 * Today's accessories in the order they're done, a superset kept together
 * with its letter (A, B...), anything else on its own.
 */
export function accessoryRuns(view: View): Array<{ letter?: string; slots: PlannedSlot[] }> {
  const accessories = view.slots.filter((s) => s.role === 'accessory')
  const supersets = view.person.entry.supersets ?? []
  const runs: Array<{ letter?: string; slots: PlannedSlot[] }> = []
  const placed = new Set<string>()
  for (const slot of accessories) {
    if (placed.has(slot.slotId)) continue
    const group = supersetOf(supersets, slot.slotId)
    if (!group) {
      runs.push({ slots: [slot] })
      continue
    }
    const members = group.flatMap((id) => accessories.filter((s) => s.slotId === id))
    for (const m of members) placed.add(m.slotId)
    runs.push({ letter: String.fromCharCode(65 + runs.filter((r) => r.letter).length), slots: members })
  }
  return runs
}

const hasSetsLeft = (view: View, slots: PlannedSlot[]): boolean => {
  const { done, total } = dayProgress(slots, view.logged)
  return done < total
}

/** The accessories still to do, a superset together: what's left to put in order. */
export const openRuns = (view: View): Array<{ letter?: string; slots: PlannedSlot[] }> =>
  accessoryRuns(view).filter((run) => hasSetsLeft(view, run.slots))

/**
 * What "Do this next" puts an accessory before. That's the first one still to
 * do, or the one after it when that's been started: nobody wants to leave one
 * halfway (`after`). Undefined when it's next already, or done.
 */
export function aheadOf(view: View, slotId: string): { before: string; after?: PlannedSlot[] } | undefined {
  const open = openRuns(view)
  const at = open.findIndex((run) => run.slots.some((s) => s.slotId === slotId))
  const started = open[0]?.slots.some((s) => setsOf(view, s.slotId).length > 0)
  const front = at > 0 && started ? 1 : 0
  if (at <= front) return undefined
  return { before: open[front]!.slots[0]!.slotId, ...(front ? { after: open[0]!.slots } : {}) }
}

/** Accessories this one could pair with: others with sets left, in no superset or one with room. */
export function supersetPartners(view: View, slotId: string): PlannedSlot[] {
  return view.slots.filter(
    (s) =>
      s.role === 'accessory' &&
      s.slotId !== slotId &&
      hasSetsLeft(view, [s]) &&
      (supersetOf(view.person.entry.supersets, s.slotId)?.length ?? 1) < MAX_SUPERSET,
  )
}

/** A main slot as the program has it today (a follower's overrides applied), before any swap. */
export function programSlotOf(view: View, slotId: string): MainSlot | undefined {
  return dayOf(view.person)?.mains.find((m) => m.id === slotId)
}

/** The day being done, before any swap: one of their program's, someone else's, or an extra one. */
export function dayOf({ entry, program, week }: Pick<WorkoutPerson, 'entry' | 'program' | 'week'>): ProgramDay | undefined {
  if (entry.follow) return followedDay(entry.follow.plan, week?.type ?? 'normal', findScheme)
  return isExtraDay(entry.dayId) ? findDay(program, entry.dayId, entry.extra?.name) : program?.days.find((d) => d.id === entry.dayId)
}

/** Someone else's day may run on schemes they made themselves. */
export const schemesOf = ({ entry }: Pick<WorkoutPerson, 'entry'>): SchemeLookup =>
  entry.follow ? followSchemes(entry.follow.plan, findScheme) : findScheme
