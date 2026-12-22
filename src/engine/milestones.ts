// Milestones: round numbers worth noticing. All of them come out of what's
// been logged, so nothing is stored and a corrected set corrects them too.
import { e1rm } from './records.ts'
import { isFinished, type DayStatus } from './week.ts'

/** The lifts with plates to count, and the three that make a total. */
export const PLATE_LIFTS = ['squat', 'bench-press', 'deadlift', 'overhead-press'] as const
const TOTAL_LIFTS = ['squat', 'bench-press', 'deadlift'] as const

/** What a 45 lb bar weighs with 45s, and a 25, added each side. */
export const PLATE_MARKS = [95, 135, 185, 225, 275, 315, 365, 405, 455, 495, 545, 585, 635, 675] as const
const TOTAL_STEP = 100
export const STREAK_MARKS = [4, 8, 12, 16, 20, 26, 39, 52, 78, 104, 156, 208] as const

/** Whole 45s a side, for the marks that are. */
export function platesASide(mark: number): number | undefined {
  const plates = (mark - 45) / 90
  return Number.isInteger(plates) ? plates : undefined
}

export interface Milestone {
  kind: 'plates' | 'total' | 'streak'
  /** Pounds on the bar, pounds in total, or weeks. */
  value: number
  exerciseId?: string
  at: number
  /** The workout it came in. A week can also be finished by skipping its last day, which has none. */
  sessionId?: string
}

export interface NextMilestone {
  kind: Milestone['kind']
  value: number
  exerciseId?: string
  /** Where it stands now, in the same units. */
  have: number
}

export interface Milestones {
  /** Oldest first. */
  reached: Milestone[]
  /** The closest first. */
  next: NextMilestone[]
  /** Finished weeks in a row right now. */
  streak: number
}

const DAY = 24 * 60 * 60 * 1000
/** Longer than this without a workout and the run of weeks starts over. */
export const STREAK_GAP = 21 * DAY

const crossed = (marks: ReadonlyArray<number>, from: number, to: number) => marks.filter((m) => m > from && m <= to).at(-1)

export function milestones(input: {
  sets: ReadonlyArray<{ exerciseId: string; sessionId: string; weight: number; reps: number; warmup: boolean; at: number }>
  /** The weeks that count. */
  weeks: ReadonlyArray<{ id: string; number: number; endedAt?: number; completedAt?: number; days: Readonly<Record<string, DayStatus>> }>
  /** Finished workouts. */
  workouts: ReadonlyArray<{ weekId: string; sessionId: string; at: number; endedAt: number }>
  now: number
}): Milestones {
  const reached: Milestone[] = []
  const sessions = new Map<string, typeof input.sets[number][]>()
  for (const s of [...input.sets].sort((a, b) => a.at - b.at)) {
    if (s.warmup || s.reps < 1) continue
    sessions.set(s.sessionId, [...(sessions.get(s.sessionId) ?? []), s])
  }

  const heaviest = new Map<string, number>()
  const strongest = new Map<string, number>()
  const sum = () => (TOTAL_LIFTS.every((id) => strongest.has(id)) ? TOTAL_LIFTS.reduce((n, id) => n + strongest.get(id)!, 0) : undefined)
  let total: number | undefined
  for (const [sessionId, sets] of sessions) {
    const at = sets.at(-1)!.at
    for (const exerciseId of PLATE_LIFTS) {
      const mine = sets.filter((s) => s.exerciseId === exerciseId)
      if (mine.length === 0) continue
      const top = Math.max(...mine.map((s) => s.weight))
      const had = heaviest.get(exerciseId)
      // The first time isn't an achievement, it's where they started.
      const mark = had === undefined ? undefined : crossed(PLATE_MARKS, had, top)
      if (mark !== undefined) reached.push({ kind: 'plates', value: mark, exerciseId, at, sessionId })
      heaviest.set(exerciseId, Math.max(had ?? 0, top))
      const estimate = Math.max(0, ...mine.map((s) => e1rm(s.weight, s.reps) ?? 0))
      if (estimate) strongest.set(exerciseId, Math.max(strongest.get(exerciseId) ?? 0, estimate))
    }
    const now = sum()
    if (now !== undefined && total !== undefined && Math.floor(now / TOTAL_STEP) > Math.floor(total / TOTAL_STEP)) {
      reached.push({ kind: 'total', value: Math.floor(now / TOTAL_STEP) * TOTAL_STEP, at, sessionId })
    }
    total = now
  }

  let streak = 0
  let lastWorkout: number | undefined
  for (const week of [...input.weeks].sort((a, b) => a.number - b.number)) {
    const workouts = input.workouts.filter((w) => w.weekId === week.id).sort((a, b) => a.at - b.at)
    if (workouts[0] && lastWorkout !== undefined && workouts[0].at - lastWorkout > STREAK_GAP) streak = 0
    lastWorkout = workouts.at(-1)?.at ?? lastWorkout
    if (!isFinished(week)) continue
    const days = Object.values(week.days)
    if (!days.includes('done')) {
      streak = 0
      continue
    }
    // A skipped day only pauses it.
    if (days.some((d) => d !== 'done')) continue
    streak++
    const at = week.completedAt ?? week.endedAt!
    if (STREAK_MARKS.some((m) => m === streak)) {
      const sessionId = workouts.find((w) => w.at <= at && at <= w.endedAt)?.sessionId
      reached.push({ kind: 'streak', value: streak, at, ...(sessionId ? { sessionId } : {}) })
    }
  }
  if (lastWorkout !== undefined && input.now - lastWorkout > STREAK_GAP) streak = 0

  const next: NextMilestone[] = []
  for (const exerciseId of PLATE_LIFTS) {
    const have = heaviest.get(exerciseId)
    const value = have === undefined ? undefined : PLATE_MARKS.find((m) => m > have)
    if (value !== undefined) next.push({ kind: 'plates', value, exerciseId, have: have! })
  }
  if (total !== undefined) next.push({ kind: 'total', value: (Math.floor(total / TOTAL_STEP) + 1) * TOTAL_STEP, have: total })
  const weeksNext = STREAK_MARKS.find((m) => m > streak)
  if (streak > 0 && weeksNext !== undefined) next.push({ kind: 'streak', value: weeksNext, have: streak })
  return {
    reached: reached.sort((a, b) => a.at - b.at),
    next: next.sort((a, b) => b.have / b.value - a.have / a.value),
    streak,
  }
}
