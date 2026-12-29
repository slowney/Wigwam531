import { waveIndex, type WeekType } from './plan.ts'
import { slotTmId, type Program } from './program.ts'
import {
  TM_TEST_BORDERLINE_REPS,
  TM_TEST_PASS_REPS,
  waveName,
  type PercentScheme,
  type SchemeLookup,
} from './schemes.ts'
import type { Exercise } from './types.ts'
import { DEFAULT_ROUNDING, percentOf, type Rounding } from './weights.ts'

interface Bracket {
  minReps: number
  increase: number
}

/** Ascending by minReps. The highest bracket the reps reach wins. */
export type ProgressionTable = Bracket[]

// From the nSuns guidance (0-1 / 2-3 / 4-5 / 5+ reps), with presses at the
// low end of each range since they stall sooner.
export const UPPER_TABLE: ProgressionTable = [
  { minReps: 0, increase: 0 },
  { minReps: 2, increase: 5 },
  { minReps: 4, increase: 5 },
  { minReps: 6, increase: 10 },
]

export const LOWER_TABLE: ProgressionTable = [
  { minReps: 0, increase: 0 },
  { minReps: 2, increase: 5 },
  { minReps: 4, increase: 10 },
  { minReps: 6, increase: 15 },
]

export function defaultTable(region: Exercise['region']): ProgressionTable {
  return region === 'lower' ? LOWER_TABLE : UPPER_TABLE
}

export function increaseFor(reps: number, table: ProgressionTable): number {
  let increase = 0
  for (const b of table) if (reps >= b.minReps) increase = b.increase
  return increase
}

type TmReason =
  | 'progression'
  /** A 5/3/1 cycle finished with every + set made: the fixed step. */
  | 'cycle'
  /** Partway through a 5/3/1 cycle: TMs move at its end. */
  | 'midCycle'
  /** A 5/3/1 cycle finished, but a 1+ set in it fell short: the TM holds unless raised by hand. */
  | 'cycleMissed'
  /** The cycle before fell short too: as `cycleMissed`, with a reset offered. */
  | 'cycleStall'
  | 'stall'
  | 'skipped'
  | 'deload'
  | 'tmTestPassed'
  /** Three or four at 100%: the TM holds, with the lower one offered as a reset. */
  | 'tmTestBorderline'
  | 'tmTestFailed'
  /** A 1RM day's best single says the TM is too high: 90% of it. */
  | 'maxTestLowered'
  /** A 1RM day's best single backs the TM up. Raises are the program's job, so it holds. */
  | 'maxTestHeld'
  /** Coming back after weeks without lifting. */
  | 'timeOff'

export interface TmProposal {
  exerciseId: string
  current: number
  /** What Start Week pre-fills. Always editable before it's applied. */
  proposed: number
  reason: TmReason
  reps?: number
  /** A reset offered alongside the proposal, never pre-applied. */
  resetTo?: number
  /** The best single on a 1RM day this week. */
  max?: number
  /** This 5/3/1 cycle's 1+ sets that fell short. */
  missed?: MissedTop[]
  /** The usual step, held back because of them: offered, never pre-applied. */
  raiseTo?: number
}

export interface ProposalInput {
  /** The week that just ended. */
  weekType: WeekType
  /** Current TM for every TM-driven lift, by exercise id. */
  tms: Readonly<Record<string, number>>
  /** Reps on each TM's 1+ set (or 100% set in a TM-test week) this week. */
  results: Readonly<Record<string, number>>
  /** The most recent 1+ result before this week, skips excluded. */
  previous: Readonly<Record<string, number | undefined>>
  tables: (exerciseId: string) => ProgressionTable
  rounding?: Rounding
  /** TMs run by a 5/3/1 cycle instead of a weekly ★ set, as of the ending week (see `cycleResults`). */
  cycles?: Readonly<Record<string, CycleState>>
  /** The step a cycle-run TM takes (see `cycleStep`). */
  cycleStep?: (exerciseId: string) => number
  /** The best single made on a 1RM day this week, by TM (see `maxResults`). */
  maxes?: Readonly<Record<string, number>>
  /**
   * Coming back after weeks without lifting: how much comes off each TM, in
   * percent. 0 for one that was changed by hand since.
   */
  timeOff?: (exerciseId: string) => number
}

/** Classic 5/3/1: +5 lb a cycle on upper-body lifts, +10 on lower. */
export function cycleStep(region: Exercise['region']): number {
  return region === 'lower' ? 10 : 5
}

/** 0-1 reps on the 1+ set, two times running, is a stall. */
const STALL_REPS = 1

export function proposeTmChanges(input: ProposalInput): TmProposal[] {
  const rounding = input.rounding ?? DEFAULT_ROUNDING
  return Object.entries(input.tms).map(([exerciseId, current]): TmProposal => {
    const proposal = weekProposal(input, exerciseId, current, rounding)
    if (!input.timeOff) return proposal
    // A raise earned before the break is gone with it. A test that came out lower still stands.
    const lighter = percentOf(current, 100 - input.timeOff(exerciseId), rounding)
    return proposal.proposed < lighter ? proposal : { exerciseId, current, proposed: lighter, reason: 'timeOff' }
  })
}

/** What the week that's ending says about one TM: its program, and a 1RM day if there was one. */
function weekProposal(input: ProposalInput, exerciseId: string, current: number, rounding: Rounding): TmProposal {
  const proposal = programProposal(input, exerciseId, current, rounding)
  const max = input.maxes?.[exerciseId]
  if (max === undefined) return proposal
  // A 1RM day only ever brings the TM down: rounded down, so the TM
  // never lands above 90% of a single actually made.
  const fromMax = percentOf(max, 90, { step: rounding.step, mode: 'down' })
  if (fromMax < Math.min(current, proposal.proposed)) {
    return { exerciseId, current, proposed: fromMax, reason: 'maxTestLowered', max }
  }
  return proposal.reason === 'skipped' ? { ...proposal, reason: 'maxTestHeld', max } : { ...proposal, max }
}

function programProposal(input: ProposalInput, exerciseId: string, current: number, rounding: Rounding): TmProposal {
  const reps = input.results[exerciseId]
  const lowered = percentOf(current, 90, rounding)

  if (input.weekType === 'deload') return { exerciseId, current, proposed: current, reason: 'deload' }
  const cycle = input.cycles?.[exerciseId]
  if (cycle && input.weekType === 'normal') {
    const missed = cycle.missed.length ? { missed: cycle.missed } : {}
    if (!cycle.last) return { exerciseId, current, proposed: current, reason: 'midCycle', ...missed }
    if (cycle.made === undefined) return { exerciseId, current, proposed: current, reason: 'skipped', ...missed }
    const raised = current + input.cycleStep!(exerciseId)
    if (cycle.made) return { exerciseId, current, proposed: raised, reason: 'cycle' }
    const held = { exerciseId, current, proposed: current, ...missed, raiseTo: raised }
    return cycle.stalled ? { ...held, reason: 'cycleStall', resetTo: lowered } : { ...held, reason: 'cycleMissed' }
  }
  if (reps === undefined) return { exerciseId, current, proposed: current, reason: 'skipped' }

  if (input.weekType === 'tmTest') {
    // Failing the test is a direct measurement, so the lower TM is
    // pre-filled. Passing it means the TM is right where it is.
    if (reps >= TM_TEST_PASS_REPS) return { exerciseId, current, proposed: current, reason: 'tmTestPassed', reps }
    if (reps >= TM_TEST_BORDERLINE_REPS) {
      return { exerciseId, current, proposed: current, reason: 'tmTestBorderline', reps, resetTo: lowered }
    }
    return { exerciseId, current, proposed: lowered, reason: 'tmTestFailed', reps }
  }

  const proposed = current + increaseFor(reps, input.tables(exerciseId))
  const last = input.previous[exerciseId]
  if (reps <= STALL_REPS && last !== undefined && last <= STALL_REPS) {
    return { exerciseId, current, proposed, reason: 'stall', reps, resetTo: lowered }
  }
  return { exerciseId, current, proposed, reason: 'progression', reps }
}

export interface DoubleProgression {
  /** Undefined when there's no history: the lifter picks a starting weight. */
  weight?: number
  reason: 'start' | 'hold' | 'increase' | 'maxed'
  /** The heaviest weight lifted last time, when there was a last time. */
  last?: number
  /** The next weight is a big step from this one, so it waits for more reps than the range asks for (see `BIG_STEP`): how many, and what they lead to. */
  reach?: { reps: number; weight: number }
}

/**
 * What beats a rep range. `every` set at the working weight reaching the
 * top suits the heavy row, where the range keeps a heavy barbell lift
 * honest. `any` set suits accessories, which rarely get every set to the
 * top before fatigue sets in.
 */
export type RangeRule = 'every' | 'any'

/**
 * Going from 10 lb dumbbells to 15s is half as much again: someone who has
 * just made 12 reps with the 10s might get two. A step that big waits for this
 * many reps, wherever the range ends. More reps at a light weight cost nothing
 * (anything from about 5 to 30 builds the same if it's hard); sets of two do.
 */
const BIG_STEP = 1.4
const BIG_STEP_REPS = 20

/**
 * Holds the working weight until the range is beaten, then steps up.
 * `next` is the gym-aware step (next dumbbell, next pin); when there's
 * nothing heavier, the weight holds and the reps keep climbing. A failed
 * set (no reps) says nothing about the weight, so it's left out.
 */
export function nextWorkingWeight(
  lastSession: ReadonlyArray<{ weight: number; reps: number }>,
  reps: [number, number],
  sets: number,
  next: (weight: number) => number | undefined,
  rule: RangeRule = 'every',
): DoubleProgression {
  const lifted = lastSession.filter((s) => s.reps > 0)
  const counted = lifted.length ? lifted : lastSession
  if (counted.length === 0) return { reason: 'start' }
  const top = Math.max(...counted.map((s) => s.weight))
  const atTop = counted.filter((s) => s.weight >= top)
  const stepFrom = (weight: number) => {
    const up = next(weight)
    const big = rule === 'any' && up !== undefined && weight > 0 && up / weight >= BIG_STEP
    return { up, reps: big ? Math.max(reps[1], BIG_STEP_REPS) : reps[1] }
  }
  const step = stepFrom(top)
  const earned =
    rule === 'any'
      ? atTop.some((s) => s.reps >= step.reps)
      : atTop.length >= sets && atTop.slice(0, sets).every((s) => s.reps >= step.reps)
  if (earned && step.up === undefined) return { weight: top, reason: 'maxed', last: top }
  const weight = earned && step.up !== undefined ? step.up : top
  const ahead = earned ? stepFrom(weight) : step
  return {
    weight,
    reason: earned ? 'increase' : 'hold',
    last: top,
    ...(ahead.up !== undefined && ahead.reps > reps[1] ? { reach: { reps: ahead.reps, weight: ahead.up } } : {}),
  }
}

export interface WeekTypeSuggestion {
  type: Exclude<WeekType, 'normal'>
  /** Shown at Start Week, so the suggestion explains itself. */
  reason: string
}

/** Normal weeks in a row before a deload or a TM test comes up. */
export const WEEKS_BETWEEN_RESETS = 6

/** The proposals that mean a lift has stopped moving: two bad weeks on an nSuns 1+ set, or two 5/3/1 cycles with a miss. */
export function stalledLifts(proposals: ReadonlyArray<TmProposal>): number {
  return proposals.filter((p) => p.reason === 'stall' || p.reason === 'cycleStall').length
}

/**
 * What the next week should be, if not a normal one. Two or more lifts
 * stalling (see `stalledLifts`) calls for a deload, and so do two or more
 * signs of fatigue (`fatigueReason`). Otherwise, after six normal weeks, a deload or a TM test comes
 * up, taking turns: a TM test if the last one was a deload, a deload if it
 * was a TM test. `weeks` is every week so far, the ending one included, or
 * only the ones since `timeOff`, which counts as a deload.
 */
export function suggestWeekType(
  weeks: ReadonlyArray<{ number: number; type: WeekType }>,
  stalled: number,
  fatigue?: string,
  timeOff = false,
): WeekTypeSuggestion | undefined {
  if (stalled >= 2) {
    return { type: 'deload', reason: `${stalled} lifts have stalled.` }
  }
  if (fatigue) return { type: 'deload', reason: fatigue }
  let normal = 0
  let last: WeekType | undefined
  for (const w of [...weeks].sort((a, b) => b.number - a.number)) {
    if (w.type !== 'normal') {
      last = w.type
      break
    }
    normal++
  }
  if (normal < WEEKS_BETWEEN_RESETS) return undefined
  const since = last === 'deload' ? 'the last deload' : last === 'tmTest' ? 'the last TM test' : timeOff ? 'your time off' : undefined
  return {
    type: last === 'deload' || (!last && timeOff) ? 'tmTest' : 'deload',
    reason: since ? `${normal} normal weeks since ${since}.` : `${normal} normal weeks so far, with no deload yet.`,
  }
}

/** Which TMs a program moves, and how: by a weekly ★ set, or by a 5/3/1 cycle (with the scheme that runs it). */
export function tmDrivers(
  program: Program,
  schemes: SchemeLookup,
): { weekly: ReadonlySet<string>; cycles: ReadonlyMap<string, PercentScheme> } {
  const weekly = new Set<string>()
  const cycles = new Map<string, PercentScheme>()
  for (const slot of program.days.flatMap((d) => d.mains)) {
    const scheme = schemes(slot.schemeId)
    if (scheme?.kind !== 'percent') continue
    if (scheme.sets.some((s) => s.progression)) weekly.add(slotTmId(slot))
    if (scheme.cycle) cycles.set(slotTmId(slot), scheme)
  }
  // A weekly ★ set on the same TM wins: it can't move both ways.
  for (const id of weekly) cycles.delete(id)
  return { weekly, cycles }
}

/** A 1+ set that didn't make its reps. */
interface MissedTop {
  /** "3s week". */
  week: string
  weight: number
  reps: number
  needed: number
}

export interface CycleState {
  /** This week is the cycle's last, so the TM moves now or not at all. */
  last: boolean
  /** Every 1+ set so far this cycle made its reps. Undefined when none was done this week. */
  made?: boolean
  /** The ones that didn't, in order. */
  missed: MissedTop[]
  /** The cycle before missed one too, at this TM or a lighter one: the TM is probably too high. */
  stalled: boolean
}

interface CycleWeek {
  id: string
  number: number
  type: WeekType
  wave?: number
}

export interface CycleSet {
  weekId: string
  exerciseId: string
  tmExerciseId?: string
  schemeId?: string
  tm?: number
  holdsTm?: true
  amrap: boolean
  warmup: boolean
  weight: number
  reps: number
  prescribedReps: number
}

/** The weeks of one cycle up to and including `from`, oldest first. */
function cycleUpTo(weeks: ReadonlyArray<CycleWeek>, from: CycleWeek, length: number): CycleWeek[] {
  const out = [from]
  let place = waveIndex(weeks, from.number) % length
  for (const w of [...weeks].filter((x) => x.number < from.number).sort((a, b) => b.number - a.number)) {
    // A deload cuts a cycle short, and lining up with a partner can jump into the middle of one.
    if (place === 0 || w.type !== 'normal' || waveIndex(weeks, w.number) % length !== place - 1) break
    out.unshift(w)
    place--
  }
  return out
}

/**
 * How each TM a 5/3/1 cycle runs is doing, as of one week: the whole cycle
 * counts, not only its last week. `weeks` are the ones that count (none
 * restarted) and `sets` everything logged in them.
 */
export function cycleResults(
  program: Program,
  schemes: SchemeLookup,
  weeks: ReadonlyArray<CycleWeek>,
  week: CycleWeek,
  sets: ReadonlyArray<CycleSet>,
): Record<string, CycleState> {
  const out: Record<string, CycleState> = {}
  for (const [id, scheme] of tmDrivers(program, schemes).cycles) {
    const length = scheme.waves?.length ?? 1
    // Only a cycle's own 1+ sets: another scheme off the same TM can end on an AMRAP too.
    const tops = sets.filter((s) => {
      const from = s.schemeId === undefined ? undefined : schemes(s.schemeId)
      return (
        !s.warmup &&
        !s.holdsTm &&
        s.amrap &&
        (s.tmExerciseId ?? s.exerciseId) === id &&
        (from === undefined || (from.kind === 'percent' && from.cycle === true))
      )
    })
    const topsIn = (list: ReadonlyArray<CycleWeek>) =>
      list.flatMap((w) => tops.filter((s) => s.weekId === w.id).map((set) => ({ week: w, set })))
    const short = (list: ReturnType<typeof topsIn>) => list.filter(({ set }) => set.reps < set.prescribedReps)

    const cycle = cycleUpTo(weeks, week, length)
    const now = topsIn(cycle)
    const missed = short(now)
    const before = weeks
      .filter((w) => w.number < cycle[0]!.number && w.type === 'normal')
      .reduce<CycleWeek | undefined>((a, b) => (!a || b.number > a.number ? b : a), undefined)
    // Misses at a heavier TM than now have been dealt with: it was lowered.
    const tm = Math.max(0, ...now.map(({ set }) => set.tm ?? 0))
    const missedBefore = before
      ? short(topsIn(cycleUpTo(weeks, before, length))).filter(({ set }) => set.tm === undefined || tm === 0 || set.tm <= tm)
      : []
    out[id] = {
      last: waveIndex(weeks, week.number) % length === length - 1,
      made: now.some((t) => t.week.id === week.id) ? missed.length === 0 : undefined,
      missed: missed.map(({ week: w, set }) => ({
        week: waveName(scheme, waveIndex(weeks, w.number)) ?? `Week ${w.number}`,
        weight: set.weight,
        reps: set.reps,
        needed: set.prescribedReps,
      })),
      stalled: missed.length > 0 && missedBefore.length > 0,
    }
  }
  return out
}
