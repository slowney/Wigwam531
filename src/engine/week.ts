import type { DeloadChoice } from './deload.ts'
import type { WeekType } from './plan.ts'
import type { Program, ProgramDay } from './program.ts'
import type { LoggedSet } from './types.ts'

/**
 * Ids worked out from what they're for, so that two phones starting the same
 * week make the same one, and raise its TMs once. A restarted week keeps its
 * number, so the weeks that have already had it count too.
 */
export const weekId = (profileId: string, number: number, before: number): string =>
  `${profileId}-w${number}${before ? `r${before}` : ''}`

/** The TM change Start Week makes to one lift. */
export const weekTmId = (week: string, exerciseId: string): string => `${week}-tm-${exerciseId}`

export type DayStatus = 'pending' | 'done' | 'skipped'

/** One pass through a profile's program. Weeks are per person, not calendar weeks. */
export interface WeekState {
  number: number
  type: WeekType
  /** Days missing from the map are pending, so a day added mid-week just appears. */
  days: Readonly<Record<string, DayStatus>>
  deload?: DeloadChoice
}

/** The weeks that count: a restarted week was set aside, its workouts kept but not its place. */
export function liveWeeks<W extends { restartedAt?: number }>(weeks: ReadonlyArray<W>): W[] {
  return weeks.filter((w) => w.restartedAt === undefined)
}

/** Every day done or skipped, or ended by hand. */
export function isFinished(week: { endedAt?: number; completedAt?: number }): boolean {
  return week.endedAt !== undefined || week.completedAt !== undefined
}

export function statusOf(week: WeekState, dayId: string): DayStatus {
  return week.days[dayId] ?? 'pending'
}

export function pendingDays(program: Program, week: WeekState): ProgramDay[] {
  return program.days.filter((d) => statusOf(week, d.id) === 'pending')
}

export function isWeekComplete(program: Program, week: WeekState): boolean {
  return pendingDays(program, week).length === 0
}

function latestRepsByTm(sets: LoggedSet[], keep: (s: LoggedSet) => boolean): Record<string, number> {
  const latest: Record<string, LoggedSet> = {}
  for (const s of sets) {
    if (s.warmup || !s.tmExerciseId || s.holdsTm || !keep(s)) continue
    const seen = latest[s.tmExerciseId]
    if (!seen || s.at >= seen.at) latest[s.tmExerciseId] = s
  }
  return Object.fromEntries(Object.entries(latest).map(([tm, s]) => [tm, s.reps]))
}

/**
 * Reps on each TM's 1+ set, from a week's logged sets. A lift that was
 * skipped or swapped out has no entry, and so its TM holds.
 */
export function progressionReps(sets: LoggedSet[]): Record<string, number> {
  return latestRepsByTm(sets, (s) => s.progression === true)
}

export function tmTestReps(sets: LoggedSet[]): Record<string, number> {
  return latestRepsByTm(sets, (s) => s.tmTest === true)
}
