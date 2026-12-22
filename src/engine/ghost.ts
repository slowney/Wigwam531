// Racing yourself: the same sets as last cycle, next to today's. Main lifts
// only, since accessories change from week to week.
import { waveIndex, type WeekType } from './plan.ts'
import { liveWeeks } from './week.ts'

export interface GhostSet {
  index: number
  weight: number
  reps: number
  at: number
}

export interface Ghost {
  /** Raced against the same week of the last 5/3/1 cycle, not just last time. */
  cycle: boolean
  /** By main slot id, then set index. */
  sets: ReadonlyMap<string, ReadonlyMap<number, GhostSet>>
}

interface GhostWeek {
  id: string
  number: number
  type: WeekType
  wave?: number
  restartedAt?: number
}

interface GhostHistory {
  weekId: string
  slotId: string
  index: number
  exerciseId: string
  schemeId?: string
  warmup: boolean
  maxOut?: 'build' | 'attempt'
  weight: number
  reps: number
  at: number
}

/**
 * What each main lift did the last time this week came round: the same week
 * of the cycle for a 5/3/1 program (`cycleLength` weeks long), or simply the
 * last normal week for one that has no cycle. A week that lift was skipped,
 * swapped or run on another scheme isn't a fair race, so it looks further
 * back for that lift. Nothing to race on a deload or a TM test.
 */
export function ghostFor(input: {
  lifts: ReadonlyArray<{ slotId: string; exerciseId: string; schemeId?: string; maxOut?: unknown }>
  week: GhostWeek
  weeks: ReadonlyArray<GhostWeek>
  history: ReadonlyArray<GhostHistory>
  cycleLength: number
}): Ghost | undefined {
  const { week, history, cycleLength } = input
  if (week.type !== 'normal') return undefined
  const weeks = liveWeeks(input.weeks)
  const place = (number: number) => (cycleLength ? waveIndex(weeks, number) % cycleLength : 0)
  const candidates = weeks
    .filter((w) => w.number < week.number && w.type === 'normal' && place(w.number) === place(week.number))
    .sort((a, b) => b.number - a.number)

  const sets = new Map<string, Map<number, GhostSet>>()
  for (const lift of input.lifts) {
    if (lift.maxOut) continue
    for (const candidate of candidates) {
      const then = history.filter(
        (s) =>
          s.weekId === candidate.id &&
          s.slotId === lift.slotId &&
          s.exerciseId === lift.exerciseId &&
          !s.warmup &&
          !s.maxOut &&
          (s.schemeId === undefined || lift.schemeId === undefined || s.schemeId === lift.schemeId),
      )
      if (then.length === 0) continue
      sets.set(lift.slotId, new Map(then.map((s) => [s.index, { index: s.index, weight: s.weight, reps: s.reps, at: s.at }])))
      break
    }
  }
  return sets.size ? { cycle: cycleLength > 0, sets } : undefined
}

/**
 * One number for a set, to race two of them. It's an e1RM without the
 * ten-rep limit: as an estimate of a max that would be nonsense, but it
 * orders two sets of the same lift well enough at any reps.
 */
const effort = (weight: number, reps: number) => weight * (1 + reps / 30)

/** The fewest reps at this weight that beat the ghost's set. */
export function repsToBeatGhost(weight: number, ghost: GhostSet): number {
  if (weight <= 0) return ghost.reps + 1
  let reps = 1
  while (effort(weight, reps) <= effort(ghost.weight, ghost.reps) + 1e-9) reps++
  return reps
}

export interface Race {
  ahead: number
  level: number
  behind: number
}

/** Today's main-lift sets against the ghost's, one by one. A set only one of you did isn't raced. */
export function race(
  ghost: Ghost,
  logged: ReadonlyArray<{ slotId: string; index: number; warmup: boolean; weight: number; reps: number }>,
): Race | undefined {
  const out: Race = { ahead: 0, level: 0, behind: 0 }
  for (const s of logged) {
    const then = s.warmup ? undefined : ghost.sets.get(s.slotId)?.get(s.index)
    if (!then) continue
    const by = effort(s.weight, s.reps) - effort(then.weight, then.reps)
    if (Math.abs(by) < 0.01) out.level++
    else if (by > 0) out.ahead++
    else out.behind++
  }
  return out.ahead + out.level + out.behind > 0 ? out : undefined
}
