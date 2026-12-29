// Extra days: a workout on top of the program. One isn't a program day, so
// it has no main lifts, never counts toward finishing the week and never
// moves a TM. The workout itself carries the choices; all that's needed
// here is a day to hang them on.
//
// Someone else's day (see follow.ts) is one as well, but one with main lifts, and
// it can stand in for a day of the program.
import type { ProgramDay } from './program.ts'

const PREFIX = 'extra:'

export const EXTRA_DAY_NAME = 'Extra day'

/** Each extra day gets an id of its own, so a week can hold any number of them. */
export function extraDayId(id: string): string {
  return PREFIX + id
}

export function isExtraDay(dayId: string): boolean {
  return dayId.startsWith(PREFIX)
}

interface Workout {
  dayId: string
  follow?: { countsAs?: string }
}

/** The day of their own program a workout does, if it does one. */
export function weekDay(workout: Workout): string | undefined {
  return isExtraDay(workout.dayId) ? workout.follow?.countsAs : workout.dayId
}

/** Just the exercises chosen for it: not a day of anyone's program, so not the same workout as one. */
export function isApart(workout: Workout): boolean {
  return isExtraDay(workout.dayId) && workout.follow === undefined
}

export function extraDay(dayId: string, name?: string): ProgramDay {
  return { id: dayId, name: name ?? EXTRA_DAY_NAME, mains: [], accessories: [] }
}
