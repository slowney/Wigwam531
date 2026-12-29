// What the Progress screens show, worked out from logged sets and TM
// history. Nothing here is stored: it's all recalculated when read.
import { e1rm, testsStrength, type TestedSet } from './records.ts'
import type { ExerciseLookup } from './types.ts'
import { loggedVolume, type MuscleCounts } from './volume.ts'

export interface MetricSet extends TestedSet {
  id: string
  exerciseId: string
  sessionId: string
  /** The program week it was logged in. */
  weekId?: string
  weight: number
  reps: number
  warmup: boolean
  /** Epoch ms. */
  at: number
}

export interface E1rmPoint {
  at: number
  sessionId: string
  e1rm: number
  /** The set it came from. */
  weight: number
  reps: number
  setId: string
}

/**
 * Sets outside the given weeks: deload weeks, for strength lines. A deload's
 * best set is light on purpose, so it would read as a drop in strength.
 */
export function outsideWeeks<S extends { weekId?: string }>(sets: ReadonlyArray<S>, weeks: ReadonlySet<string>): S[] {
  return weeks.size ? sets.filter((s) => !s.weekId || !weeks.has(s.weekId)) : [...sets]
}

const working = <S extends MetricSet>(sets: ReadonlyArray<S>, exerciseId: string) =>
  sets.filter((s) => s.exerciseId === exerciseId && !s.warmup && s.reps > 0)

/** Whether a set shows how strong someone is on a lift. A + set that got no reps does too: it says plenty. */
const tests = (s: MetricSet, exerciseId: string) => s.exerciseId === exerciseId && !s.warmup && testsStrength(s)
const isTested = (sets: ReadonlyArray<MetricSet>, exerciseId: string) => sets.some((s) => tests(s, exerciseId))

/**
 * The best e1RM from each workout, oldest first, or from each program
 * week with `by: 'week'`. Sets past 10 reps give no estimate, so a workout of
 * only those has no point.
 *
 * Nor does the light day (a T2) of a lift that has a heavy one: its sets stop at
 * a number, so they don't say how strong someone is, and every one would read as
 * a drop. Unless it went up anyway. The same goes for a week whose heavy day is
 * still to come, or was skipped.
 */
export function e1rmSeries(
  sets: ReadonlyArray<MetricSet>,
  exerciseId: string,
  by: 'workout' | 'week' = 'workout',
): E1rmPoint[] {
  const best = new Map<string, E1rmPoint>()
  const keyOf = (s: MetricSet) => (by === 'week' ? (s.weekId ?? s.sessionId) : s.sessionId)
  for (const s of working(sets, exerciseId)) {
    // Bodyweight alone is logged as 0 lb, which says nothing about a 1RM.
    const value = s.weight > 0 ? e1rm(s.weight, s.reps) : undefined
    if (value === undefined) continue
    const key = keyOf(s)
    const seen = best.get(key)
    if (!seen || value > seen.e1rm) {
      best.set(key, { at: s.at, sessionId: s.sessionId, e1rm: value, weight: s.weight, reps: s.reps, setId: s.id })
    }
  }
  const tested = new Set(sets.filter((s) => tests(s, exerciseId)).map(keyOf))
  return [...best]
    .sort(([, a], [, b]) => a.at - b.at)
    .filter(([key, p], i, points) => {
      const [keyBefore, before] = points[i - 1] ?? []
      return !before || tested.has(key) || !tested.has(keyBefore!) || p.e1rm > before.e1rm
    })
    .map(([, p]) => p)
}

/** The points (by set id) that beat every earlier one: the e1RM PRs along the line. */
export function e1rmPrs(series: ReadonlyArray<E1rmPoint>): Set<string> {
  const prs = new Set<string>()
  let top = -Infinity
  for (const p of series) {
    // The very first one isn't a PR; there's nothing to beat yet.
    if (top !== -Infinity && p.e1rm > top + 1e-9) prs.add(p.setId)
    top = Math.max(top, p.e1rm)
  }
  return prs
}

export interface TmStep {
  at: number
  lb: number
  reason: string
}

/** A lift's TM over time, oldest first. Same-moment duplicates keep the last. */
export function tmSteps(
  history: ReadonlyArray<{ exerciseId: string; lb: number; at: number; reason: string }>,
  exerciseId: string,
): TmStep[] {
  const steps = history
    .filter((h) => h.exerciseId === exerciseId)
    .sort((a, b) => a.at - b.at)
    .map(({ at, lb, reason }) => ({ at, lb, reason }))
  return steps.filter((s, i) => steps[i + 1]?.at !== s.at)
}

export interface RepMax {
  reps: number
  weight: number
  at: number
}

/** The heaviest weight done for at least 1, 2, … 10 reps. */
export function repMaxes(sets: ReadonlyArray<MetricSet>, exerciseId: string): (RepMax | undefined)[] {
  const out: (RepMax | undefined)[] = Array.from({ length: 10 }, () => undefined)
  for (const s of working(sets, exerciseId)) {
    for (let r = 1; r <= Math.min(10, s.reps); r++) {
      const seen = out[r - 1]
      if (!seen || s.weight > seen.weight || (s.weight === seen.weight && s.at < seen.at)) {
        out[r - 1] = { reps: r, weight: s.weight, at: s.at }
      }
    }
  }
  return out
}

export interface Bests {
  e1rm?: E1rmPoint
  heaviest?: { weight: number; reps: number; at: number }
}

/** The best e1RM, from the first set to reach it, and the heaviest weight ever lifted, for the most reps it's gone for. */
export function bests(sets: ReadonlyArray<MetricSet>, exerciseId: string): Bests {
  const series = e1rmSeries(sets, exerciseId)
  const top = series.reduce<E1rmPoint | undefined>((a, b) => (!a || b.e1rm > a.e1rm + 1e-9 ? b : a), undefined)
  let heaviest: Bests['heaviest']
  for (const s of working(sets, exerciseId).sort((a, b) => a.at - b.at)) {
    const better = !heaviest || s.weight > heaviest.weight || (s.weight === heaviest.weight && s.reps > heaviest.reps)
    if (better) heaviest = { weight: s.weight, reps: s.reps, at: s.at }
  }
  return { e1rm: top, heaviest }
}

export interface WeekVolume {
  weekId: string
  number: number
  counts: MuscleCounts
  /** Light on purpose: shown, but marked, so a short week reads as planned. */
  deload: boolean
}

/** Logged sets per muscle for each of the last `count` weeks, oldest first. */
export function weeklyVolume(
  sets: ReadonlyArray<{ weekId: string; exerciseId: string; warmup: boolean }>,
  weeks: ReadonlyArray<{ id: string; number: number; type?: string }>,
  lookup: ExerciseLookup,
  count = 8,
): WeekVolume[] {
  return [...weeks]
    .sort((a, b) => a.number - b.number)
    .slice(-count)
    .map((w) => ({
      weekId: w.id,
      number: w.number,
      deload: w.type === 'deload',
      counts: loggedVolume(
        sets.filter((s) => s.weekId === w.id),
        lookup,
      ),
    }))
}

export type Sex = 'male' | 'female'

const LB_PER_KG = 2.20462

// DOTS coefficients (IPF, 2019), for bodyweight in kg.
const DOTS: Record<Sex, { coefficients: number[]; min: number; max: number }> = {
  male: { coefficients: [-307.75076, 24.0900756, -0.1918759221, 0.0007391293, -0.000001093], min: 40, max: 210 },
  female: { coefficients: [-57.96288, 13.6175032, -0.1126655495, 0.0005158568, -0.0000010706], min: 40, max: 150 },
}

/** DOTS for a squat + bench + deadlift total, everything in pounds. */
export function dots(totalLb: number, bodyweightLb: number, sex: Sex): number {
  const { coefficients, min, max } = DOTS[sex]
  const bw = Math.min(max, Math.max(min, bodyweightLb / LB_PER_KG))
  const denominator = coefficients.reduce((sum, c, i) => sum + c * bw ** i, 0)
  return ((totalLb / LB_PER_KG) * 500) / denominator
}

export type Range = '3M' | '6M' | '1Y' | 'All'

const DAY = 24 * 60 * 60 * 1000
const RANGE_DAYS: Record<Exclude<Range, 'All'>, number> = { '3M': 91, '6M': 182, '1Y': 365 }

/** The earliest moment a range shows, counted back from `now`. */
export function rangeStart(range: Range, now: number): number {
  return range === 'All' ? -Infinity : now - RANGE_DAYS[range] * DAY
}

/** The pounds one rep of a logged set moves. */
export type LoadOf = (set: { exerciseId: string; weight: number; at: number }) => number

/**
 * What a rep moves, which isn't always the number logged. Dumbbells are
 * logged by the one in each hand, so a rep moves both (one-arm work does its
 * reps on each side, which comes to the same). Pull-ups and the like move
 * the lifter too, at their bodyweight on the day. Timed holds move nothing.
 */
export function loadOf(bodyweights: ReadonlyArray<{ lb: number; at: number }>, lookup: ExerciseLookup): LoadOf {
  const log = [...bodyweights].sort((a, b) => a.at - b.at)
  // Before the first weigh-in, that first one is the best guess there is.
  const bodyweightAt = (at: number) => (log.filter((b) => b.at <= at).at(-1) ?? log[0])?.lb ?? 0
  return ({ exerciseId, weight, at }) => {
    const e = lookup(exerciseId)
    if (e?.unit === 'seconds') return 0
    if (e?.load === 'dumbbell') return e.oneDumbbell ? weight : weight * 2
    return e?.bodyShare ? weight + e.bodyShare * bodyweightAt(at) : weight
  }
}

/** Weight moved: what each rep moves × reps, over working sets. */
export function tonnage(
  sets: ReadonlyArray<{ exerciseId: string; weight: number; reps: number; warmup: boolean; at: number }>,
  load: LoadOf,
): number {
  return sets.reduce((sum, s) => (s.warmup ? sum : sum + load(s) * s.reps), 0)
}

export interface WeekWork {
  number: number
  deload: boolean
  /** Pounds moved, and reps for work where that says nothing. */
  lb: number
  reps: number
}

/** One exercise's work in each of the last `count` weeks, oldest first. Weeks without it show as nothing done. */
export function weeklyWork(
  sets: ReadonlyArray<{ exerciseId: string; weekId: string; weight: number; reps: number; warmup: boolean; at: number }>,
  weeks: ReadonlyArray<{ id: string; number: number; type?: string }>,
  load: LoadOf,
  count = 8,
): WeekWork[] {
  return [...weeks]
    .sort((a, b) => a.number - b.number)
    .slice(-count)
    .map((w) => {
      const done = sets.filter((s) => s.weekId === w.id && !s.warmup)
      return { number: w.number, deload: w.type === 'deload', lb: tonnage(done, load), reps: done.reduce((n, s) => n + s.reps, 0) }
    })
}

/** A change as a fraction of what it was: 0.06 for 6% more. Undefined with nothing to compare. */
export function change(now: number, before: number | undefined): number | undefined {
  return before ? (now - before) / before : undefined
}

export interface LiftChange {
  exerciseId: string
  e1rm: number
  /** The best e1RM from the comparison: last time, or last week. */
  before?: number
}

const bestE1rm = (sets: ReadonlyArray<MetricSet>, exerciseId: string) =>
  e1rmSeries(sets, exerciseId).reduce<number | undefined>((m, p) => (m === undefined || p.e1rm > m ? p.e1rm : m), undefined)

export interface WorkoutStats {
  tonnage: number
  sets: number
  reps: number
  /** Weight moved the last time this program day was done. */
  lastTime?: number
  lifts: LiftChange[]
}

/**
 * One workout in numbers, against the last time its program day was done
 * (`lastTime`). A lift that wasn't in that goes against its last workout
 * instead. Only then: a lift is heavy one day of the week and a T2 on another,
 * and a T2 next to the heavy day always looks like a bad drop.
 */
export function workoutStats(args: {
  today: ReadonlyArray<MetricSet>
  lastTime?: ReadonlyArray<MetricSet>
  /** Everything logged before today. */
  earlier: ReadonlyArray<MetricSet>
  mainLifts: ReadonlyArray<string>
  load: LoadOf
}): WorkoutStats {
  const working = args.today.filter((s) => !s.warmup)
  const lifts: LiftChange[] = []
  for (const id of args.mainLifts) {
    const e1rm = bestE1rm(working, id)
    if (e1rm === undefined) continue
    const latest = e1rmSeries(args.earlier, id).at(-1)
    // The previous workout's best, not the all-time best: "how did today go".
    const before =
      (args.lastTime && bestE1rm(args.lastTime, id)) ??
      (latest && bestE1rm(args.earlier.filter((s) => s.sessionId === latest.sessionId), id))
    lifts.push({ exerciseId: id, e1rm, before })
  }
  return {
    tonnage: tonnage(working, args.load),
    sets: working.length,
    reps: working.reduce((sum, s) => sum + s.reps, 0),
    lastTime: args.lastTime ? tonnage(args.lastTime, args.load) : undefined,
    lifts,
  }
}

export interface WeekRecap {
  tonnage: number
  /** The earlier week it's held against, and what was moved in that. */
  against?: { week: number; tonnage: number }
  prs: number
  /** Muscles at or over their weekly target, out of those with a target. */
  musclesOnTarget: number
  musclesWithTarget: number
  lifts: LiftChange[]
}

/** A finished week, for Start Week: against an earlier one like it. */
export function weekRecap(args: {
  week: ReadonlyArray<MetricSet & { weekId?: string }>
  against?: { week: number; sets: ReadonlyArray<MetricSet> }
  /** How many of the week's sets were PRs, worked out by the caller against everything earlier. */
  prs: number
  targets: Readonly<Record<string, number>>
  lookup: ExerciseLookup
  mainLifts: ReadonlyArray<string>
  load: LoadOf
}): WeekRecap {
  const volume = loggedVolume(args.week, args.lookup) as Record<string, number | undefined>
  const muscles = Object.entries(args.targets).filter(([, target]) => target > 0)
  const lifts: LiftChange[] = []
  for (const id of args.mainLifts) {
    const e1rm = bestE1rm(args.week, id)
    if (e1rm === undefined) continue
    const tested = isTested(args.week, id)
    const testedThen = args.against !== undefined && isTested(args.against.sets, id)
    // Its heavy day was skipped, which leaves the light one: no measure of strength.
    if (testedThen && !tested) continue
    lifts.push({ exerciseId: id, e1rm, before: args.against && tested === testedThen ? bestE1rm(args.against.sets, id) : undefined })
  }
  return {
    tonnage: tonnage(args.week, args.load),
    ...(args.against ? { against: { week: args.against.week, tonnage: tonnage(args.against.sets, args.load) } } : {}),
    prs: args.prs,
    musclesOnTarget: muscles.filter(([m, target]) => (volume[m] ?? 0) >= target).length,
    musclesWithTarget: muscles.length,
    lifts,
  }
}
