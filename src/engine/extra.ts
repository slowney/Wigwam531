// Extra days: a workout on top of the program. One isn't a program day, so
// it has no main lifts, never counts toward finishing the week and never
// moves a TM. The workout itself carries the choices; all that's needed
// here is a day to hang them on.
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

export function extraDay(dayId: string, name?: string): ProgramDay {
  return { id: dayId, name: name ?? EXTRA_DAY_NAME, mains: [], accessories: [] }
}
