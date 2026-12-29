// Rules for one workout: today's swaps, which set is next, who lifts next on
// a shared bar, how long to rest, carried-over working weights, and PRs.
import {
  barSet,
  flagUnloadable,
  planAccessory,
  planSlot,
  weeksRunKey,
  type AccessoryPick,
  type PlanContext,
  type PlannedDay,
  type PlannedSet,
  type PlannedSlot,
  type WeekType,
} from './plan.ts'
import { DEFAULT_REST, type RestTimes, type WarmupPlan } from './defaults.ts'
import { DELOAD_ACCESSORY_SHARE, type DeloadStyle } from './deload.ts'
import { bestRecentE1rm, drivesTm, maxOutSets, maxTarget, type MaxOut } from './maxout.ts'
import { extraDay, isExtraDay } from './extra.ts'
import { followedDay, followedWeek, followSchemes, type Follow } from './follow.ts'
import { requiredTms, type Program, type ProgramDay } from './program.ts'
import { cycleStep, nextWorkingWeight, type DoubleProgression, type RangeRule } from './progression.ts'
import { addToRecords, checkAgainst, noRecords, testsStrength, type PrCheck, type Records, type TestedSet } from './records.ts'
import { beatableRange, rangeSchemeId, schemeShape, type SchemeLookup } from './schemes.ts'
import type { ExerciseLookup, Gym } from './types.ts'
import { barWeight, gymChecks, lighterLoad, nextLoad, percentOf, roundWeight } from './weights.ts'

/** Today-only swaps: main slot id → the exercise done instead. */
export type Swaps = Readonly<Record<string, string>>

/**
 * A swapped-in lift with a TM of its own keeps the slot's scheme, and its 1+
 * set then moves its own TM. One without a TM keeps the slot's sets x reps
 * if it has one shape (see schemeShape), otherwise runs its usual rep
 * range, at a weight the lifter picks that then carries over by double
 * progression. Either way the original lift logs nothing, so its TM holds
 * this week.
 */
export function applySwaps(
  day: ProgramDay,
  swaps: Swaps,
  hasTm: (exerciseId: string) => boolean,
  lookup: ExerciseLookup,
  schemes: SchemeLookup,
): ProgramDay {
  return {
    ...day,
    mains: day.mains.map((slot) => {
      const exerciseId = swaps[slot.id]
      if (!exerciseId || exerciseId === slot.exerciseId) return slot
      if (hasTm(exerciseId)) return { ...slot, exerciseId, tmExerciseId: undefined }
      const exercise = lookup(exerciseId)
      const scheme = schemes(slot.schemeId)
      const shape = (scheme && schemeShape(scheme)) ?? { sets: exercise?.sets ?? 3, reps: exercise?.reps ?? [8, 12] }
      return {
        id: slot.id,
        exerciseId,
        tier: slot.tier,
        schemeId: rangeSchemeId(shape.sets, shape.reps),
        warmups: false,
        ...(slot.alternates ? { alternates: slot.alternates } : {}),
      }
    }),
  }
}

/** Where a logged set sits in the plan. */
export interface SetRef {
  slotId: string
  index: number
  warmup: boolean
}

const key = (slotId: string, index: number) => `${slotId}#${index}`

function doneKeys(logged: ReadonlyArray<SetRef>): Set<string> {
  return new Set(logged.filter((s) => !s.warmup).map((s) => key(s.slotId, s.index)))
}

/** Accessories done back to back: lists of pick ids, in the order each round goes. */
export type Supersets = ReadonlyArray<ReadonlyArray<string>>

export function supersetOf(supersets: Supersets | undefined, slotId: string): ReadonlyArray<string> | undefined {
  return supersets?.find((group) => group.includes(slotId))
}

/**
 * Every planned set in the order it's done: slot by slot, except that a
 * superset goes round by round (A1 set 1, A2 set 1, A1 set 2...) from where
 * its first exercise sits. One with fewer sets just drops out of the later rounds.
 */
export function setOrder(
  slots: ReadonlyArray<PlannedSlot>,
  supersets: Supersets = [],
): Array<{ slotId: string; index: number }> {
  const out: Array<{ slotId: string; index: number }> = []
  const placed = new Set<string>()
  for (const slot of slots) {
    if (placed.has(slot.slotId)) continue
    const group = supersetOf(supersets, slot.slotId)
    const members = group ? slots.filter((s) => group.includes(s.slotId)).sort((a, b) => group.indexOf(a.slotId) - group.indexOf(b.slotId)) : [slot]
    for (const m of members) placed.add(m.slotId)
    const rounds = Math.max(...members.map((m) => m.sets.length))
    for (let i = 0; i < rounds; i++) {
      for (const m of members) if (i < m.sets.length) out.push({ slotId: m.slotId, index: i })
    }
  }
  return out
}

/** The first planned working set with nothing logged against it. Warm-ups never block it. */
export function nextSet(
  slots: ReadonlyArray<PlannedSlot>,
  logged: ReadonlyArray<SetRef>,
  supersets?: Supersets,
): { slotId: string; index: number } | undefined {
  const done = doneKeys(logged)
  const sets = new Map(slots.map((s) => [s.slotId, s.sets]))
  return setOrder(slots, supersets).find(
    ({ slotId, index }) => !done.has(key(slotId, index)) && !sets.get(slotId)?.[index]?.skipped,
  )
}

/**
 * Whether the set just logged leads straight into its superset partner, with
 * no rest: another exercise in the superset still has this round's set to
 * do, whichever order the round is going in. The rest comes once the round
 * is done. Only the superset counts, since accessories get done whenever the
 * bar is busy, main lifts or not.
 */
export function backToBack(
  slots: ReadonlyArray<PlannedSlot>,
  loggedNow: ReadonlyArray<SetRef>,
  supersets: Supersets | undefined,
  set: { slotId: string; index: number },
): boolean {
  const group = supersetOf(supersets, set.slotId)
  if (!group) return false
  const done = doneKeys(loggedNow)
  return group.some((id) => {
    if (id === set.slotId) return false
    const planned = slots.find((s) => s.slotId === id)?.sets[set.index]
    return planned !== undefined && !planned.skipped && !done.has(key(id, set.index))
  })
}

export function dayProgress(
  slots: ReadonlyArray<PlannedSlot>,
  logged: ReadonlyArray<SetRef>,
): { done: number; total: number } {
  const done = doneKeys(logged)
  let count = 0
  let total = 0
  for (const slot of slots) {
    for (let i = 0; i < slot.sets.length; i++) {
      if (slot.sets[i]!.skipped && !done.has(key(slot.slotId, i))) continue
      total++
      if (done.has(key(slot.slotId, i))) count++
    }
  }
  return { done: count, total }
}

/**
 * A finished exercise folds itself away so the next one is in view. Once a
 * slot has been folded or opened by hand, that choice sticks.
 */
export function slotCollapsed(choice: boolean | undefined, progress: { done: number; total: number }): boolean {
  return choice ?? (progress.total > 0 && progress.done >= progress.total)
}

/**
 * Singles, doubles and triples at 80% of TM or more get the long rest. A T2
 * triple at 70% is the easiest set of its slot, so the percentage matters as
 * much as the reps. The set before one that decides a TM gets it too: cut that
 * rest short and the reps say how tired the lifter is, not how strong.
 */
export function restKind(set: { reps: number; pct?: number }, role: 'main' | 'accessory', next?: TestedSet): keyof RestTimes {
  if (role === 'accessory') return 'accessory'
  if (next && testsStrength(next)) return 'heavy'
  return set.reps <= 3 && (set.pct ?? 100) >= 80 ? 'heavy' : 'main'
}

export function restSeconds(
  set: { reps: number; pct?: number },
  role: 'main' | 'accessory',
  rest: RestTimes = DEFAULT_REST,
  /** The lift's next set, if it has one left (see `nextInSlot`). */
  next?: TestedSet,
): number {
  return rest[restKind(set, role, next)]
}

/** A lift's own next set, whatever else is up in between. */
export function nextInSlot(slot: PlannedSlot, logged: ReadonlyArray<SetRef>): PlannedSet | undefined {
  const next = nextSet([slot], logged)
  return next && slot.sets[next.index]
}

/**
 * A set at the weight about to be lifted. An accessory waiting for a big step
 * (see `reach`) goes past the top of its range, but only at the weight it's
 * waiting at: at any other, the range is the one it was given.
 */
export function setAt(slot: PlannedSlot, index: number, weight: number | undefined): PlannedSet | undefined {
  const planned = slot.sets[index]
  const { carried } = slot
  if (!planned || !carried?.reach || weight !== carried.weight) return planned
  return { ...planned, repsMax: carried.reach.reps }
}

/** Who's up next on a shared bar: the next person in tab order with sets left. */
export function nextLifter(
  order: ReadonlyArray<string>,
  current: string,
  hasSetsLeft: (profileId: string) => boolean,
): string {
  const start = order.indexOf(current)
  for (let step = 1; step <= order.length; step++) {
    const candidate = order[(start + step) % order.length]
    if (candidate !== undefined && hasSetsLeft(candidate)) return candidate
  }
  return current
}

export interface HistorySet {
  id: string
  exerciseId: string
  sessionId: string
  weekId?: string
  /** The scheme the set was planned from. Logged since the BBB build-up; older sets don't have it. */
  schemeId?: string
  prescribedWeight?: number
  weight: number
  reps: number
  warmup: boolean
  at: number
  prescribedReps?: number
  prescribedRepsMax?: number
  amrap?: boolean
  /** The share of a TM it was prescribed at, for percentage work, with the TM and whose it was. */
  pct?: number
  tm?: number
  tmExerciseId?: string
  maxOut?: 'build' | 'attempt'
  /** Off a number that was only for that day (see follow.ts). */
  offTm?: true
}

/**
 * Did the lifter do more than the plan asked? nSuns sets records by design:
 * the TM climbs every week, so its top sets are always the heaviest yet, and
 * a 90% x 3 backoff estimates higher than the 95% x 1 before it. Only reps
 * past the prescription (past the minimum on a + set, past the top of a
 * range) are the lifter's doing. A set with no prescription stored counts.
 */
export function beatPrescription(
  s: Pick<HistorySet, 'reps' | 'prescribedReps' | 'prescribedRepsMax' | 'amrap' | 'maxOut'>,
): boolean {
  // A made 1RM attempt is the lifter's doing: the weight was theirs to go for.
  if (s.maxOut === 'attempt') return s.reps >= 1
  if (s.prescribedReps === undefined) return true
  const top = s.amrap ? s.prescribedReps : (s.prescribedRepsMax ?? s.prescribedReps)
  return s.reps > top
}

/** Working sets from the most recent earlier session that did this exercise. */
export function lastSessionSets<S extends HistorySet>(
  history: ReadonlyArray<S>,
  exerciseId: string,
  excludeSessionId?: string,
): S[] {
  const sets = history.filter((s) => s.exerciseId === exerciseId && !s.warmup && s.sessionId !== excludeSessionId)
  if (sets.length === 0) return []
  const latest = sets.reduce((a, b) => (b.at > a.at ? b : a))
  return sets.filter((s) => s.sessionId === latest.sessionId).sort((a, b) => a.at - b.at)
}

/** Notes left on an exercise the last time it was done, to read before doing it again. */
export function lastNotes<S extends HistorySet & { note?: string }>(
  history: ReadonlyArray<S>,
  exerciseId: string,
  excludeSessionId?: string,
): { at: number; notes: string[] } | undefined {
  const sets = lastSessionSets(history, exerciseId, excludeSessionId)
  const notes = [...new Set(sets.flatMap((s) => (s.note?.trim() ? [s.note.trim()] : [])))]
  return notes.length ? { at: sets[0]!.at, notes } : undefined
}

/** The ids of a person's deload weeks: never PRs, and never where a working weight carries over from. */
export function deloadWeekIds(weeks: ReadonlyArray<{ id: string; type: WeekType }>): Set<string> {
  return new Set(weeks.filter((w) => w.type === 'deload').map((w) => w.id))
}

/** The ids of a person's normal weeks: the ones a build-up counts. */
export function normalWeekIds(weeks: ReadonlyArray<{ id: string; type: WeekType }>): Set<string> {
  return new Set(weeks.filter((w) => w.type === 'normal').map((w) => w.id))
}

/**
 * How many earlier normal weeks each lift ran each scheme, keyed by
 * `weeksRunKey`. A BBB build-up steps on this. Weeks on a swap or a
 * different scheme don't count, so a build-up picks up where it left off.
 */
export function weeksRun(
  history: ReadonlyArray<HistorySet>,
  normalWeeks: ReadonlySet<string>,
  currentWeekId?: string,
): Record<string, number> {
  const weeks = new Map<string, Set<string>>()
  for (const s of history) {
    if (s.warmup || !s.schemeId || !s.weekId || s.weekId === currentWeekId || !normalWeeks.has(s.weekId)) continue
    const key = weeksRunKey(s.schemeId, s.exerciseId)
    const seen = weeks.get(key)
    if (seen) seen.add(s.weekId)
    else weeks.set(key, new Set([s.weekId]))
  }
  return Object.fromEntries([...weeks].map(([key, set]) => [key, set.size]))
}

/** Today's double-progression weight for a rep-range slot, from the last session that did it. */
export function workingWeight(
  history: ReadonlyArray<HistorySet>,
  exerciseId: string,
  scheme: { sets: number; reps: [number, number] },
  next: (weight: number) => number | undefined,
  excludeSessionId?: string,
  rule: RangeRule = 'every',
): DoubleProgression {
  return nextWorkingWeight(lastSessionSets(history, exerciseId, excludeSessionId), scheme.reps, scheme.sets, next, rule)
}

/**
 * The weight a T2 has earned by itself. Once every set reaches the top of its
 * range it goes up by 5/3/1's step, without waiting for the T1 to raise the TM.
 * The TM still says the least it weighs: undefined while that's the heavier of
 * the two. Last time means the same lift, sets and TM, and a TM lowered since
 * then takes this down with it.
 */
function earnedWeight(
  slot: PlannedSlot,
  input: Pick<EntryPlanInput, 'sessionId' | 'gym' | 'lookup' | 'schemes'>,
  history: ReadonlyArray<HistorySet>,
): DoubleProgression | undefined {
  const scheme = input.schemes(slot.schemeId)
  const range = scheme && beatableRange(scheme)
  const least = slot.sets[0]?.weight
  if (!range || least === undefined || slot.tm === undefined) return undefined
  const exercise = input.lookup(slot.exerciseId)
  const load = exercise?.load ?? 'barbell'
  const up = (w: number) =>
    barWeight(load, input.gym) === undefined ? nextLoad(w, load, input.gym) : w + cycleStep(exercise?.region ?? 'upper')
  // A set that failed outright says nothing about the weight.
  const last = lastSessionSets(
    history.filter(
      (s) =>
        s.schemeId === slot.schemeId &&
        // A number changed for one day was only for that day.
        !s.offTm &&
        // A TM test's week runs the same scheme at light sets of 5.
        s.prescribedRepsMax === range.reps[1] &&
        (s.tmExerciseId ?? s.exerciseId) === slot.tmExerciseId,
    ),
    slot.exerciseId,
    input.sessionId,
  ).filter((s) => s.reps > 0)
  if (last.length === 0) return undefined
  const everySet = (weight: number, reps: number) => last.filter((s) => s.weight >= weight && s.reps >= reps).length >= range.sets
  const planned = Math.max(...last.map((s) => s.prescribedWeight ?? 0))
  const lightest = Math.min(...last.map((s) => s.weight))
  const heaviest = Math.max(...last.map((s) => s.weight))
  // One heavier set, tried or mistyped, isn't where it stands. All of them heavier and in the range is.
  const at = lightest > planned && everySet(lightest, range.reps[0]) ? lightest : Math.min(planned, heaviest)
  const made = everySet(at, range.reps[1])
  const next = made ? up(at) : undefined
  const tmThen = Math.max(...last.map((s) => s.tm ?? 0))
  const weight = tmThen > slot.tm ? roundWeight(((next ?? at) * slot.tm) / tmThen) : (next ?? at)
  if (weight <= least) return undefined
  return { weight, last: at, reason: weight > at ? 'increase' : made && next === undefined ? 'maxed' : 'hold' }
}

interface EntryPlanInput {
  program: Program
  dayId: string
  swaps: Swaps
  accessories: ReadonlyArray<AccessoryPick>
  /** Sets left out today, by slot id: set indexes. */
  skips?: Readonly<Record<string, readonly number[]>>
  /** Main lifts made a 1RM day today, by slot id. Only a TM-driving lift on a normal week takes it. */
  maxOut?: Readonly<Record<string, MaxOut>>
  /** Main lifts brought down partway through today, by slot id (see `lighterFrom`). */
  lighter?: Readonly<Record<string, Lighter>>
  /** Someone else's day instead of one of the program's (see follow.ts). */
  follow?: Follow
  weekType: WeekType
  /** A 5/3/1 deload week's style: rep-range work comes down to about 70% (see deload.ts). */
  deloadStyle?: DeloadStyle
  /**
   * This person's deload weeks, by id. Their light sets never set the next
   * working weight, so nothing drops after a deload.
   */
  deloadWeeks?: ReadonlySet<string>
  /** Where this week falls in a wave (see `waveIndex`). */
  waveIndex?: number
  /** This person's normal weeks, by id, for counting a build-up's progress (see `weeksRun`). */
  normalWeeks?: ReadonlySet<string>
  /** Today's week, which doesn't count toward its own build-up step. */
  weekId?: string
  tms: Readonly<Record<string, number>>
  /** This person's logged sets, for carried-over weights. */
  history: ReadonlyArray<HistorySet>
  /** Today's session, left out when looking for "last time". */
  sessionId: string
  gym: Gym
  /** From Settings. */
  warmups?: WarmupPlan
  lookup: ExerciseLookup
  schemes: SchemeLookup
}

/** The rest of a lift brought down after a missed set: sets from `from` on run at `pct` percent of their weight. */
export interface Lighter {
  from: number
  pct: number
}

/** How much each miss takes off, and the lightest it goes before the lift is better left there. */
const LIGHTER_STEP = 10
const LIGHTEST_PCT = 70

/**
 * Brings the sets from one point on down. A + set that comes down stops
 * being one: its reps at a lighter weight say nothing about the TM, and a
 * bad day must never earn a raise.
 */
function lighterFrom(
  slot: PlannedSlot,
  { from, pct }: Lighter,
  schemes: SchemeLookup,
  bar?: number,
): PlannedSlot {
  const scheme = schemes(slot.schemeId)
  const cycle = scheme?.kind === 'percent' && scheme.cycle === true
  return {
    ...slot,
    sets: slot.sets.map((s, i) => {
      if (i < from || s.weight === undefined) return s
      const { unloadable: _unloadable, ...rest } = s
      return {
        ...rest,
        weight: Math.max(percentOf(s.weight, pct), bar ?? 0),
        ...(s.pct !== undefined ? { pct: Math.round((s.pct * pct) / 100) } : {}),
        amrap: s.amrap && !s.progression && !cycle,
        progression: false,
        tmTest: false,
      }
    }),
  }
}

/**
 * What to offer after a missed set: the rest of the lift a step lighter.
 * Undefined unless the last set done fell short of its reps and there's
 * something left that a lighter bar would change.
 */
export function offerLighter(
  slot: PlannedSlot,
  working: ReadonlyArray<{ index: number; reps: number; at: number; prescribedReps: number }>,
  current: Lighter | undefined,
): Lighter | undefined {
  // Rep ranges have − and + for this, and a missed 1RM attempt ends the climb.
  if (slot.role !== 'main' || slot.kind !== 'percent' || slot.maxOut) return undefined
  const last = working.reduce<(typeof working)[number] | undefined>((a, b) => (a && a.at > b.at ? a : b), undefined)
  if (!last || last.reps >= last.prescribedReps) return undefined
  const from = last.index + 1
  // Already brought down since that miss.
  if (current && current.from >= from) return undefined
  const done = new Set(working.map((s) => s.index))
  const pct = (current?.pct ?? 100) - LIGHTER_STEP
  const changes = slot.sets.some((s, i) => i >= from && !done.has(i) && !s.skipped && s.weight !== undefined && percentOf(s.weight, 100 - LIGHTER_STEP) < s.weight)
  return changes && pct >= LIGHTEST_PCT ? { from, pct } : undefined
}

/** One person's plan for today: their day with swaps applied, then their accessories. */
export function planEntry(input: EntryPlanInput): { day: PlannedDay; slots: PlannedSlot[] } | undefined {
  const { follow } = input
  const extra = isExtraDay(input.dayId) && !follow
  const schemes = follow ? followSchemes(follow.plan, input.schemes) : input.schemes
  const programDay = follow
    ? followedDay(follow.plan, input.weekType, input.schemes)
    : extra
      ? extraDay(input.dayId)
      : input.program.days.find((d) => d.id === input.dayId)
  if (!programDay) return undefined
  // A lift swapped in on someone else's day can still go off a TM their own program keeps up.
  const own = follow ? requiredTms(input.program, input.schemes).flatMap((id) => (input.tms[id] === undefined ? [] : [[id, input.tms[id]] as const])) : []
  const tms = follow ? { ...Object.fromEntries(own), ...follow.numbers } : input.tms
  const day = applySwaps(programDay, input.swaps, (id) => tms[id] !== undefined, input.lookup, schemes)

  // Rep-range main lifts (the heavy row) need every set at the top of the
  // range to move up; accessories need one.
  const ranges = [
    ...day.mains.flatMap((slot) => {
      const scheme = schemes(slot.schemeId)
      return scheme?.kind === 'range' ? [{ slotId: slot.id, exerciseId: slot.exerciseId, scheme, rule: 'every' as const }] : []
    }),
    ...input.accessories.map((pick) => ({ slotId: pick.id, exerciseId: pick.exerciseId, scheme: pick, rule: 'any' as const })),
  ]
  const progressions = new Map<string, DoubleProgression>()
  const workingWeights: Record<string, number> = {}
  const carriedFrom = input.history
    .filter((s) => !s.weekId || !input.deloadWeeks?.has(s.weekId))
    // A big lift done for reps on an extra day starts from the last time it
    // was done that way, not from a 95% single off the TM.
    .filter((s) => !extra || s.pct === undefined)
  const lighter = input.weekType === 'deload' && input.deloadStyle !== undefined
  for (const { slotId, exerciseId, scheme, rule } of ranges) {
    const load = input.lookup(exerciseId)?.load ?? 'barbell'
    const progression = workingWeight(
      carriedFrom,
      exerciseId,
      scheme,
      (w) => nextLoad(w, load, input.gym),
      input.sessionId,
      rule,
    )
    if (progression.weight === undefined) {
      // Bands and bodyweight have nothing to pick the first time: start at
      // bodyweight with nothing added.
      if (load === 'bodyweight' || load === 'band') workingWeights[exerciseId] = 0
      continue
    }
    if (lighter) {
      // No "+5 from last time" or "maxed out" on a deload: it's light on purpose.
      workingWeights[exerciseId] = lighterLoad(progression.last ?? progression.weight, DELOAD_ACCESSORY_SHARE, load, input.gym)
      continue
    }
    progressions.set(slotId, progression)
    workingWeights[exerciseId] = progression.weight
  }

  const ctx: PlanContext = {
    weekType: input.weekType,
    ...(input.deloadStyle ? { deloadStyle: input.deloadStyle } : {}),
    waveIndex: input.waveIndex,
    weeksRun: input.normalWeeks ? weeksRun(input.history, input.normalWeeks, input.weekId) : {},
    tms,
    workingWeights,
    schemes,
    warmups: input.warmups,
    ...gymChecks(input.gym, input.lookup),
  }
  const withCarried = (slot: PlannedSlot): PlannedSlot => {
    const carried = progressions.get(slot.slotId)
    const skips = input.skips?.[slot.slotId]
    const sets = skips?.length ? slot.sets.map((s, i) => (skips.includes(i) ? { ...s, skipped: true } : s)) : slot.sets
    return { ...slot, sets, ...(carried ? { carried } : {}) }
  }
  // Percentages go by where the other person is in their cycle. Rep ranges and
  // accessories go by this person's own week, so nothing light carries over.
  const week = follow ? followedWeek(follow.plan, input) : input
  const percentCtx: PlanContext = follow
    ? { ...ctx, weekType: week.weekType, deloadStyle: week.deloadStyle, waveIndex: follow.plan.waveIndex, weeksRun: follow.plan.weeksRun }
    : ctx
  const planned: PlannedDay = {
    dayId: input.dayId,
    name: day.name,
    mains: day.mains.map((slot) => planSlot(slot, schemes(slot.schemeId)?.kind === 'range' ? ctx : percentCtx)),
    accessories: day.accessories,
  }
  const earned = (slot: PlannedSlot): PlannedSlot => {
    const own = week.weekType === 'normal' ? earnedWeight(slot, { ...input, schemes }, carriedFrom) : undefined
    if (!own) return slot
    const { weight } = own
    const pct = Math.round((weight! * 100) / slot.tm!)
    const sets = slot.sets.map(({ unloadable: _unloadable, ...s }) => flagUnloadable(slot.exerciseId, { ...s, weight, pct }, ctx))
    return { ...slot, sets, carried: own }
  }
  const maxedOut = (slot: PlannedSlot): PlannedSlot => {
    const choice = input.maxOut?.[slot.slotId]
    const programSlot = programDay.mains.find((m) => m.id === slot.slotId)
    if (!choice || follow || input.weekType !== 'normal' || !drivesTm(programSlot && input.schemes(programSlot.schemeId))) return slot
    const best = bestRecentE1rm(input.history, slot.exerciseId, input.deloadWeeks)
    const target = maxTarget(choice.goal, best, slot.tm)
    if (target === undefined) return slot
    const bar = ctx.barFor?.(slot.exerciseId)
    const sets = maxOutSets(target, bar).map((s) => flagUnloadable(slot.exerciseId, s, ctx))
    const first = sets[0]?.weight ?? 0
    const { wave: _wave, ...rest } = slot
    return {
      ...rest,
      // Just the empty bar first: the build-up does the rest of the warming up.
      warmups: barSet(bar, first, input.warmups),
      sets,
      maxOut: { target, ...(choice.goal !== undefined ? { goal: choice.goal } : {}), ...(best !== undefined ? { best } : {}) },
    }
  }
  const broughtDown = (slot: PlannedSlot): PlannedSlot => {
    const lighter = input.lighter?.[slot.slotId]
    if (!lighter || slot.kind !== 'percent' || slot.maxOut) return slot
    const down = lighterFrom(slot, lighter, schemes, ctx.barFor?.(slot.exerciseId))
    return { ...down, sets: down.sets.map((s) => flagUnloadable(slot.exerciseId, s, ctx)) }
  }
  const mains = planned.mains.map(earned).map(maxedOut).map(broughtDown).map(withCarried)
  return {
    day: { ...planned, mains },
    slots: [...mains, ...input.accessories.map((pick) => withCarried(planAccessory(pick, ctx)))],
  }
}

/**
 * Every working set checked against earlier sessions, by exercise. Sets in
 * the same session aren't compared with each other: an nSuns pyramid climbs
 * toward its 1+ set, so the second set would always "beat" the first. A set
 * that only did what it was told is never a PR (see beatPrescription), but
 * it still counts as the record later sets have to beat. Nor is anything
 * in `quietWeeks` (deload weeks): light on purpose, never a PR.
 */
export function prChecks(history: ReadonlyArray<HistorySet>, quietWeeks?: ReadonlySet<string>): Map<string, PrCheck> {
  const sessions = new Map<string, HistorySet[]>()
  for (const s of history) {
    const list = sessions.get(s.sessionId)
    if (list) list.push(s)
    else sessions.set(s.sessionId, [s])
  }
  const started = (sets: HistorySet[]) => sets.reduce((min, s) => Math.min(min, s.at), Infinity)
  const ordered = [...sessions.values()].sort((a, b) => started(a) - started(b))

  const records = new Map<string, Records>()
  const recordsFor = (exerciseId: string) => {
    let r = records.get(exerciseId)
    if (!r) records.set(exerciseId, (r = noRecords()))
    return r
  }
  const out = new Map<string, PrCheck>()
  for (const sets of ordered) {
    for (const s of sets) {
      if (s.warmup) continue
      const check = checkAgainst(s, recordsFor(s.exerciseId))
      const quiet = s.weekId !== undefined && quietWeeks?.has(s.weekId) === true
      out.set(s.id, beatPrescription(s) && !quiet ? check : { ...check, heaviest: false, repPr: false, e1rmPr: false })
    }
    for (const s of sets) addToRecords(recordsFor(s.exerciseId), s)
  }
  return out
}

export type PrKind = 'e1rm' | 'reps' | 'heaviest'

/** The one label worth showing for a set, most meaningful first. */
export function prKind(check: PrCheck | undefined): PrKind | undefined {
  if (!check || check.firstTime) return undefined
  if (check.e1rmPr) return 'e1rm'
  if (check.repPr) return 'reps'
  if (check.heaviest) return 'heaviest'
  return undefined
}
