// Following along: someone else's day, worked out at your own weights. What
// comes from them is the day, its schemes and where they are in their cycle.
// The numbers are yours, and so is the week it's done in. "Following along" in
// docs/SYNC.md has the rules.
import { weekProgram, type DeloadStyle } from './deload.ts'
import { bestRecentSet } from './maxout.ts'
import type { WeekType } from './plan.ts'
import { requiredTms, slotTmId, type Program, type ProgramDay } from './program.ts'
import { tmDrivers } from './progression.ts'
import type { Scheme, SchemeLookup } from './schemes.ts'
import { timeOff } from './timeOff.ts'
import type { Exercise, ExerciseLookup } from './types.ts'
import { percentOf } from './weights.ts'

/** A day as its owner's week runs it, for others to do: percentages and whose TM each uses, never a TM. */
export interface DayPlan {
  /** Whose program it's from. */
  of: { profileId: string; name: string }
  /** Without its accessory groups. */
  day: ProgramDay
  /** Every scheme its lifts use, so it doesn't matter whether the other phone knows them. */
  schemes: Scheme[]
  weekType: WeekType
  deloadStyle?: DeloadStyle
  waveIndex: number
  /** How far they are into a build-up, by `weeksRunKey`. */
  weeksRun: Record<string, number>
}

/** What a workout keeps of a day it follows. All of it, so nothing that changes elsewhere changes today. */
export interface Follow {
  plan: DayPlan
  /** Stands in for a TM, by the exercise the percentages are of. */
  numbers: Record<string, number>
  /** The TMs today's + sets count for. The others hold. */
  moves: string[]
  /** The TMs of their own program that a number here differs from: typed in for today, or taken down for time off. */
  changed?: string[]
  /** The day of their own program it's done instead of. Without one, it's on top of the week. */
  countsAs?: string
}

/** A follow's schemes before the ones this phone knows. */
export const followSchemes =
  (plan: Pick<DayPlan, 'schemes'>, known: SchemeLookup): SchemeLookup =>
  (id) =>
    plan.schemes.find((s) => s.id === id) ?? known(id)

/** The week the percentages go by. Someone's own deload or TM test goes before the other's week. */
export function followedWeek(
  plan: DayPlan,
  own: { weekType: WeekType; deloadStyle?: DeloadStyle },
): { weekType: WeekType; deloadStyle?: DeloadStyle } {
  if (own.weekType !== 'normal') return own
  return { weekType: plan.weekType, ...(plan.deloadStyle ? { deloadStyle: plan.deloadStyle } : {}) }
}

/** The day as it's done in someone's own week: on an easy one, the 5 × 10 sits out like it does in their own program. */
export function followedDay(plan: DayPlan, ownWeek: WeekType, known: SchemeLookup): ProgramDay {
  if (ownWeek === 'normal') return plan.day
  return weekProgram({ id: '', name: '', days: [plan.day] }, { type: ownWeek }, followSchemes(plan, known)).days[0]!
}

/** The plan with slot ids of its own, so its sets are never taken for those of a day that has the same ones. */
export function takePlan(plan: DayPlan, newId: () => string): DayPlan {
  const { groups: _, ...day } = plan.day
  return {
    ...plan,
    day: { ...day, mains: day.mains.map((m) => ({ ...m, id: newId() })), accessories: day.accessories.map((a) => ({ ...a, id: newId() })) },
  }
}

/**
 * Whether someone's day can be done here. `theirs`: their app is too old to
 * send it. `mine`: there's something in it that this app doesn't know.
 */
export function followable(
  person: { extra?: true; plan?: DayPlan; exercises: ReadonlyArray<Exercise> },
  lookup: ExerciseLookup,
): 'yes' | 'nothing' | 'theirs' | 'mine' {
  const { plan } = person
  if (person.extra) return 'nothing'
  if (!plan) return 'theirs'
  if (plan.day.mains.length === 0) return 'nothing'
  const known = (id: string) => lookup(id) !== undefined || person.exercises.some((e) => e.id === id)
  const fine = plan.day.mains.every((m) => {
    const scheme = plan.schemes.find((s) => s.id === m.schemeId)
    return known(m.exerciseId) && known(slotTmId(m)) && (scheme?.kind === 'percent' || scheme?.kind === 'range')
  })
  return fine ? 'yes' : 'mine'
}

const liftsOf = (day: ProgramDay) => new Set(day.mains.map((m) => m.exerciseId))
const shared = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) => [...a].filter((x) => b.has(x)).length

/** The same main lifts, however many sets of them. */
export function sameLifts(a: ProgramDay, b: ProgramDay): boolean {
  const [x, y] = [liftsOf(a), liftsOf(b)]
  return x.size > 0 && x.size === y.size && shared(x, y) === x.size
}

/** The day most like another: by the lifts they share, then the TMs, then the kind of lift. The earlier one if it's a tie. */
export function closestDay(days: ReadonlyArray<ProgramDay>, to: ProgramDay, lookup: ExerciseLookup): ProgramDay | undefined {
  const traits = (day: ProgramDay, of: (e: Exercise) => string) => new Set([...liftsOf(day)].flatMap((id) => lookup(id) ?? []).map(of))
  const tms = (day: ProgramDay) => new Set(day.mains.map(slotTmId))
  const lead = (day: ProgramDay) => day.mains[0]?.exerciseId
  const likeness = (day: ProgramDay) => [
    shared(liftsOf(day), liftsOf(to)),
    lead(day) !== undefined && lead(day) === lead(to) ? 1 : 0,
    shared(tms(day), tms(to)),
    shared(traits(day, (e) => e.pattern), traits(to, (e) => e.pattern)),
    shared(traits(day, (e) => e.region), traits(to, (e) => e.region)),
  ]
  const closer = (a: number[], b: number[]) => {
    const i = a.findIndex((n, at) => n !== b[at])
    return i >= 0 && a[i]! > b[i]!
  }
  return days.reduce<ProgramDay | undefined>((best, day) => (!best || closer(likeness(day), likeness(best)) ? day : best), undefined)
}

export interface FollowNumber {
  /** Whose TM the percentages are of. */
  exerciseId: string
  /** The lifts in the day that use it. */
  lifts: string[]
  /** Undefined with nothing to go by: they're asked for a set. */
  lb?: number
  /** The set it's worked out from. Without one, it's their TM. */
  from?: { weight: number; reps: number; at: number }
  /** What time away from it took off. */
  lighter?: { weeks: number; pct: number }
}

/** How much of a max a TM is, in percent. */
const TM_SHARE = 90

/** What a day's percentages are worked out from, before anyone changes it. */
export function numbersFor(input: {
  /** The day as it's done in their own week (see `followedDay`). */
  day: ProgramDay
  schemes: SchemeLookup
  /** Their own program. A TM it doesn't use may be months old, so that's left out. */
  program: Program
  /** What their own program's schemes are found with. */
  known: SchemeLookup
  tms: Readonly<Record<string, number>>
  /** When each TM last changed. */
  tmAt: Readonly<Record<string, number>>
  /** Their week's start, which is where time off was last dealt with. */
  weekStartedAt?: number
  history: ReadonlyArray<{ exerciseId: string; weight: number; reps: number; warmup: boolean; at: number; weekId?: string }>
  deloadWeeks?: ReadonlySet<string>
  now: number
}): FollowNumber[] {
  const { day, tms, history, now } = input
  const own = new Set(requiredTms(input.program, input.known))
  return requiredTms({ id: '', name: '', days: [day] }, input.schemes).map((exerciseId) => {
    const percent = day.mains.filter((m) => slotTmId(m) === exerciseId && input.schemes(m.schemeId)?.kind === 'percent')
    const lifts = [...new Set(percent.map((m) => m.exerciseId))]
    const last = Math.max(0, ...history.filter((s) => s.exerciseId === exerciseId && !s.warmup).map((s) => s.at))
    const tm = own.has(exerciseId) ? tms[exerciseId] : undefined
    if (tm !== undefined) {
      const away = timeOff(Math.max(last, input.tmAt[exerciseId] ?? 0, input.weekStartedAt ?? 0), now)
      return { exerciseId, lifts, lb: away ? percentOf(tm, 100 - away.pct) : tm, ...(away ? { lighter: away } : {}) }
    }
    const best = bestRecentSet(history, exerciseId, input.deloadWeeks)
    if (!best) return { exerciseId, lifts }
    const away = timeOff(last, now)
    return {
      exerciseId,
      lifts,
      lb: percentOf(best.e1rm, (TM_SHARE * (100 - (away?.pct ?? 0))) / 100),
      from: { weight: best.set.weight, reps: best.set.reps, at: best.set.at },
      ...(away ? { lighter: away } : {}),
    }
  })
}

/**
 * The TMs that today's + sets count for: only ones their own program moves the
 * same way, and only at the TM itself. A test at the end of a TM-test week
 * measures the TM whichever way the program moves it. The other one's test or
 * deload in a normal week of theirs says nothing: Start Week doesn't read it.
 */
export function movedTms(input: {
  day: ProgramDay
  schemes: SchemeLookup
  program: Program
  known: SchemeLookup
  tms: Readonly<Record<string, number>>
  numbers: Readonly<Record<string, number>>
  ownWeek: WeekType
  theirWeek: WeekType
}): string[] {
  if (input.ownWeek === 'normal' && input.theirWeek !== 'normal') return []
  const mine = tmDrivers(input.program, input.known)
  const theirs = tmDrivers({ id: '', name: '', days: [input.day] }, input.schemes)
  return Object.keys(input.numbers).filter((id) => {
    if (input.numbers[id] !== input.tms[id]) return false
    const weekly = [mine.weekly.has(id), theirs.weekly.has(id)] as const
    const cycle = [mine.cycles.has(id), theirs.cycles.has(id)] as const
    if (input.ownWeek === 'tmTest') return (weekly[0] || cycle[0]) && (weekly[1] || cycle[1])
    return (weekly[0] && weekly[1]) || (cycle[0] && cycle[1])
  })
}
