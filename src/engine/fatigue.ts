// Signs that it's time to back off before the usual six weeks are up. One on
// its own is just a bad week. Two or more, and Start Week suggests a deload.
import { e1rmSeries, type MetricSet } from './metrics.ts'
import type { WeekType } from './plan.ts'

export type FatigueSign =
  /** Best e1RM down two weeks running on at least two main lifts. */
  | { kind: 'strength'; lifts: string[] }
  /** Main-lift sets that fell short of their reps over the last two weeks. */
  | { kind: 'missed'; sets: number }
  /** The same lifts at the same percentages feel harder than they did. */
  | { kind: 'rpe'; by: number }
  /** How the last two weeks' workouts were rated. */
  | { kind: 'ratings'; average: number }
  /** One lift has stopped moving. Two are enough for a deload by themselves. */
  | { kind: 'stall' }

export interface FatigueSet extends MetricSet {
  weekId: string
  role: 'main' | 'accessory'
  prescribedReps: number
  pct?: number
  rpe?: number
  maxOut?: unknown
}

/** Fewer normal weeks in a row than this say nothing yet. */
const WEEKS = 3
const MIN_FALL = 0.025
const MIN_MISSED = 4
const MISSED_SHARE = 0.05
const MIN_RPE_PAIRS = 3
const MIN_RATED = 3
const LOW_RATING = 2.5

const mean = (list: ReadonlyArray<number>) => list.reduce((sum, n) => sum + n, 0) / list.length

export function fatigueSigns(input: {
  /** The weeks that count, the ending one last. */
  weeks: ReadonlyArray<{ id: string; number: number; type: WeekType }>
  sets: ReadonlyArray<FatigueSet>
  ratings: ReadonlyArray<{ weekId: string; rating: number }>
  /** The lifts whose TMs the program moves. */
  lifts: ReadonlyArray<string>
  stalled: number
}): FatigueSign[] {
  const run: string[] = []
  for (const w of [...input.weeks].sort((a, b) => b.number - a.number)) {
    if (w.type !== 'normal') break
    run.push(w.id)
  }
  if (run.length < WEEKS) return []
  const [now, last, before] = run as [string, string, string]
  // A 1RM day is meant to be heavy and to end in a miss.
  const main = input.sets.filter((s) => s.role === 'main' && !s.warmup && s.maxOut === undefined)
  const signs: FatigueSign[] = []

  const falling = input.lifts.filter((id) => {
    const best = (weekId: string) => e1rmSeries(main.filter((s) => s.weekId === weekId), id, 'week')[0]?.e1rm
    const [a, b, c] = [best(before), best(last), best(now)]
    return a !== undefined && b !== undefined && c !== undefined && b < a && c < b && c <= a * (1 - MIN_FALL)
  })
  if (falling.length >= 2) signs.push({ kind: 'strength', lifts: falling })

  const recent = main.filter((s) => s.weekId === now || s.weekId === last)
  const missed = recent.filter((s) => s.reps < s.prescribedReps).length
  if (missed >= MIN_MISSED && missed / recent.length >= MISSED_SHARE) signs.push({ kind: 'missed', sets: missed })

  const rpes = (weeks: ReadonlyArray<string>) => {
    const out = new Map<string, number[]>()
    for (const s of main) {
      if (s.rpe === undefined || s.pct === undefined || !weeks.includes(s.weekId)) continue
      const key = `${s.exerciseId}|${s.pct}|${s.prescribedReps}`
      out.set(key, [...(out.get(key) ?? []), s.rpe])
    }
    return out
  }
  const usual = rpes(run.slice(1, 1 + WEEKS))
  const harder = [...rpes([now])].flatMap(([key, list]) => {
    const then = usual.get(key)
    return then ? [mean(list) - mean(then)] : []
  })
  if (harder.length >= MIN_RPE_PAIRS && mean(harder) >= 1) signs.push({ kind: 'rpe', by: mean(harder) })

  const rated = input.ratings.filter((r) => r.weekId === now || r.weekId === last).map((r) => r.rating)
  if (rated.length >= MIN_RATED && mean(rated) <= LOW_RATING) signs.push({ kind: 'ratings', average: mean(rated) })

  if (input.stalled > 0) signs.push({ kind: 'stall' })
  return signs
}

const list = (parts: ReadonlyArray<string>) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

/** Two or more signs as one sentence, for Start Week. Undefined with fewer. */
export function fatigueReason(signs: ReadonlyArray<FatigueSign>, name: (exerciseId: string) => string): string | undefined {
  if (signs.length < 2) return undefined
  const parts = signs.map((s) => {
    switch (s.kind) {
      case 'strength':
        return `${list(s.lifts.map(name))} e1RMs have dropped two weeks running`
      case 'missed':
        return `${s.sets} main-lift sets fell short in two weeks`
      case 'rpe':
        return `the same weights feel ${s.by.toFixed(1)} RPE harder`
      case 'ratings':
        return `workouts are rated ${s.average.toFixed(1)} out of 5`
      case 'stall':
        return 'a lift has stalled'
    }
  })
  const text = `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}.`
  return text[0]!.toUpperCase() + text.slice(1)
}
