// A 1RM day: for one day only, the T1 / main lift becomes a build-up to
// singles at a target, instead of its usual sets. It's rare and meant to be
// ambitious, so the target is the lifter's best recent e1RM unless they set
// a goal of their own. The result can only bring the TM down (see
// `proposeTmChanges`): raises stay with the program.
import type { PlannedSet } from './plan.ts'
import { e1rm } from './records.ts'
import type { Scheme } from './schemes.ts'
import { DEFAULT_ROUNDING, percentOf, type Rounding } from './weights.ts'

/** A 1RM day's lift, as stored on the workout: a goal, if the lifter set one. */
export interface MaxOut {
  goal?: number
}

export type MaxOutRole = 'build' | 'attempt'

/** Share of the target, then reps: a short climb that saves the legs for the attempts. */
const MAX_BUILD_UP: ReadonlyArray<{ pct: number; reps: number }> = [
  { pct: 50, reps: 5 },
  { pct: 70, reps: 2 },
  { pct: 85, reps: 1 },
]

/** The third attempt is the target itself. */
const MAX_ATTEMPTS: readonly number[] = [92, 97, 100]

/** How far back "recent" reaches for the best e1RM, counted back from the latest set of that lift. */
const MAX_LOOKBACK_MS = 84 * 86_400_000

/**
 * Only the lift that drives a TM (an nSuns T1 with its 1+ set, a 5/3/1
 * main lift) can have a 1RM day.
 */
export function drivesTm(scheme: Scheme | undefined): boolean {
  return scheme?.kind === 'percent' && (scheme.sets.some((s) => s.progression) || Boolean(scheme.cycle))
}

/**
 * The best e1RM on this lift over the 12 weeks up to its latest set, deload
 * weeks left out. Counting back from the latest set rather than from today
 * keeps this pure, and a lift not trained for months still gets a number.
 */
export const bestRecentE1rm = (history: ReadonlyArray<PastSet>, exerciseId: string, quietWeeks?: ReadonlySet<string>): number | undefined =>
  bestRecentSet(history, exerciseId, quietWeeks)?.e1rm

interface PastSet {
  exerciseId: string
  weight: number
  reps: number
  warmup: boolean
  at: number
  weekId?: string
}

/** The set that estimate comes from. */
export function bestRecentSet<S extends PastSet>(
  history: ReadonlyArray<S>,
  exerciseId: string,
  quietWeeks?: ReadonlySet<string>,
): { set: S; e1rm: number } | undefined {
  const sets = history.filter(
    (s) => s.exerciseId === exerciseId && !s.warmup && !(s.weekId !== undefined && quietWeeks?.has(s.weekId)),
  )
  if (sets.length === 0) return undefined
  const latest = Math.max(...sets.map((s) => s.at))
  let best: { set: S; e1rm: number } | undefined
  for (const s of sets) {
    if (s.at < latest - MAX_LOOKBACK_MS) continue
    const estimate = e1rm(s.weight, s.reps)
    if (estimate !== undefined && (best === undefined || estimate > best.e1rm)) best = { set: s, e1rm: estimate }
  }
  return best
}

/** What a 1RM day aims at: the goal if set, else the best recent e1RM, else the TM's 1RM (TM is 90% of it). */
export function maxTarget(
  goal: number | undefined,
  best: number | undefined,
  tm: number | undefined,
  rounding: Rounding = DEFAULT_ROUNDING,
): number | undefined {
  if (goal !== undefined) return goal
  if (best !== undefined) return percentOf(best, 100, rounding)
  // 100/0.9 isn't a whole percent; ×10 / 9 stays exact enough to round.
  return tm === undefined ? undefined : percentOf((tm * 10) / 9, 100, rounding)
}

/** The build-up, then the three attempts, all off the target. */
export function maxOutSets(target: number, bar: number | undefined, rounding: Rounding = DEFAULT_ROUNDING): PlannedSet[] {
  const set = (pct: number, reps: number, role: MaxOutRole): PlannedSet => ({
    weight: Math.max(percentOf(target, pct, rounding), bar ?? 0),
    reps,
    pct,
    amrap: false,
    progression: false,
    tmTest: false,
    maxOut: role,
  })
  return [
    ...MAX_BUILD_UP.map((s) => set(s.pct, s.reps, 'build')),
    ...MAX_ATTEMPTS.map((pct) => set(pct, 1, 'attempt')),
  ]
}

/**
 * The heaviest single made on a 1RM day this week, by the TM it would
 * set. A missed attempt is logged as 0 reps and doesn't count.
 */
export function maxResults(
  sets: ReadonlyArray<{ maxOut?: MaxOutRole; tmExerciseId?: string; weight: number; reps: number; warmup: boolean }>,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const s of sets) {
    if (!s.maxOut || s.warmup || s.reps < 1 || !s.tmExerciseId) continue
    out[s.tmExerciseId] = Math.max(out[s.tmExerciseId] ?? 0, s.weight)
  }
  return out
}
