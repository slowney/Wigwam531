// Deload weeks on 5/3/1 programs. Each profile picks a style and a number
// of days at Start Week; the week stores only that choice, and everything
// below works out the week's days and sets from it each time they're shown.
// nSuns and custom programs without a 5/3/1 wave keep the plain deload.
import { extraDay, isExtraDay } from './extra.ts'
import type { AccessoryPick, WeekType } from './plan.ts'
import type { Program, ProgramDay } from './program.ts'
import { DELOAD_SETS, type PercentSet, type SchemeLookup } from './schemes.ts'
import type { DayStatus } from './week.ts'

export type DeloadStyle = 'forever' | 'classic' | 'tens'

export interface DeloadChoice {
  style: DeloadStyle
  /** How many days the program's days are folded into (see `deloadGroups`). */
  days: number
}

export const DEFAULT_DELOAD_STYLE: DeloadStyle = 'forever'

export const DELOAD_STYLES: ReadonlyArray<{ id: DeloadStyle; name: string; summary: string }> = [
  { id: 'forever', name: 'Forever', summary: '70/80/90/100% of TM, then band and stability work.' },
  { id: 'classic', name: '40/50/60', summary: '40/50/60% × 5, then your usual accessories, lighter.' },
  { id: 'tens', name: '3 × 10', summary: '3 × 10 at 50% of TM, then your usual accessories, lighter.' },
]

// 5/3/1 Forever's 7th-week deload: a touch of heavy without the fatigue.
export const FOREVER_DELOAD_SETS: PercentSet[] = [
  { pct: 70, reps: 5 },
  { pct: 80, reps: 3, repsMax: 5 },
  { pct: 90, reps: 1 },
  { pct: 100, reps: 1 },
]

export const TENS_DELOAD_SETS: PercentSet[] = [
  { pct: 50, reps: 10 },
  { pct: 50, reps: 10 },
  { pct: 50, reps: 10 },
]

/** The wave lift's sets on a deload week. Without a choice (older weeks, nSuns), the plain 40/50/60. */
export function deloadSets(style: DeloadStyle | undefined): PercentSet[] {
  if (style === 'forever') return FOREVER_DELOAD_SETS
  if (style === 'tens') return TENS_DELOAD_SETS
  return DELOAD_SETS
}

/** Open accessory slots on a deload day, however many the program has. */
export const DELOAD_OPEN_SLOTS = 2

/** How many accessory slots a day leaves to fill by feel this week. */
export function openSlots(day: Pick<ProgramDay, 'accessories'>, weekType: WeekType): number {
  const open = day.accessories.filter((a) => a.kind === 'flex').length
  return weekType === 'deload' ? Math.min(open, DELOAD_OPEN_SLOTS) : open
}

/** Accessories on a styled deload: this many sets at most, at about this share of the usual weight. */
export const DELOAD_ACCESSORY_SETS = 2
export const DELOAD_ACCESSORY_SHARE = 0.7

/** A program with a 5/3/1 wave on any of its lifts. */
export function isFiveThreeOne(program: Program, schemes: SchemeLookup): boolean {
  return program.days.some((d) =>
    d.mains.some((m) => {
      const scheme = schemes(m.schemeId)
      return scheme?.kind === 'percent' && scheme.cycle === true
    }),
  )
}

/** The day counts a deload week can be folded into: 2 up to the program's own. */
export function deloadDayOptions(program: Program): number[] {
  const n = program.days.length
  return n < 2 ? [] : Array.from({ length: n - 1 }, (_, i) => i + 2)
}

export function defaultDeload(program: Program): DeloadChoice {
  return { style: DEFAULT_DELOAD_STYLE, days: program.days.length }
}

/**
 * Which days go together on a deload week of `count` days: in program
 * order, earlier groups taking the extra. Four days into three is
 * bench + squat, OHP, deadlift; into two, bench + squat, OHP + deadlift.
 */
export function deloadGroups<T>(days: ReadonlyArray<T>, count: number): T[][] {
  const k = Math.max(1, Math.min(count, days.length))
  const out: T[][] = []
  let i = 0
  for (let g = 0; g < k; g++) {
    const size = Math.ceil((days.length - i) / (k - g))
    out.push(days.slice(i, i + size))
    i += size
  }
  return out
}

const DEFAULT_DAY_NAME = /^Day \d+$/
const COMBINED = '+'

/**
 * `deloadGroups`, except that a day already done or skipped stays put together
 * as it was. Without that, adding or moving a day in the program halfway
 * through the week would bring back lifts that have been done.
 */
function foldedDays(
  days: ReadonlyArray<ProgramDay>,
  count: number,
  statuses: Readonly<Record<string, DayStatus>>,
): ProgramDay[][] {
  const settled = Object.keys(statuses)
    .filter((id) => statuses[id] !== 'pending')
    .map(dayParts)
    // One from before a switch of program has nothing to do with these days.
    .filter((ids) => days.some((d) => ids.includes(d.id)))
  const left = days.filter((d) => !settled.some((ids) => ids.includes(d.id)))
  const kept = settled
    .map((ids) => ids.map((id) => days.find((d) => d.id === id)))
    .filter((group): group is ProgramDay[] => group.every((d) => d !== undefined))
  return [...kept, ...(left.length ? deloadGroups(left, count - settled.length) : [])].sort(
    (a, b) => days.indexOf(a[0]!) - days.indexOf(b[0]!),
  )
}

function combine(group: ReadonlyArray<ProgramDay>, name: string): ProgramDay {
  const first = group[0]!
  if (group.length === 1) return { ...first, name }
  return {
    id: group.map((d) => d.id).join(COMBINED),
    name,
    mains: group.flatMap((d) => d.mains),
    accessories: group.flatMap((d) => d.accessories),
    groups: group.flatMap((d) => d.groups ?? []),
    // Two lifts from both halves of the body: no lean either way.
    focus: 'full',
  }
}

/**
 * The program as it runs this week. On a 5/3/1 deload or TM-test week only
 * the wave lift is done: the supplemental 5 × 10 sits out. A deload week
 * also folds its days as chosen, and Forever's band and stability work
 * stands in for the day's accessory slots.
 */
export function weekProgram(
  program: Program,
  week: { type: WeekType; deload?: DeloadChoice; days?: Readonly<Record<string, DayStatus>> } | undefined,
  schemes: SchemeLookup,
): Program {
  if (!week || week.type === 'normal' || !isFiveThreeOne(program, schemes)) return program
  const lifts = program.days.map((d) => ({
    ...d,
    mains: d.mains.filter((m) => {
      const scheme = schemes(m.schemeId)
      return scheme?.kind !== 'percent' || scheme.cycle === true
    }),
  }))
  if (week.type !== 'deload' || !week.deload) return { ...program, days: lifts }
  const { style, days } = week.deload
  const plain = lifts.every((d) => DEFAULT_DAY_NAME.test(d.name))
  return {
    ...program,
    days: foldedDays(lifts, days, week.days ?? {}).map((group, i) => {
      const day = combine(group, plain ? `Day ${i + 1}` : group.map((d) => d.name).join(' + '))
      return style === 'forever' ? { ...day, accessories: [] } : day
    }),
  }
}

/**
 * A day by id, a deload week's folded days included ("d3+d4"), so a workout
 * from one can still be labelled once the week is over.
 */
export function findDay(program: Program | undefined, dayId: string, extraName?: string): ProgramDay | undefined {
  // An extra day isn't in any program, so one can always be found.
  if (isExtraDay(dayId)) return extraDay(dayId, extraName)
  if (!program) return undefined
  const direct = program.days.find((d) => d.id === dayId)
  if (direct || !dayId.includes(COMBINED)) return direct
  const parts = dayId.split(COMBINED).map((id) => program.days.find((d) => d.id === id))
  if (parts.some((d) => d === undefined)) return undefined
  const group = parts as ProgramDay[]
  return combine(group, group.map((d) => d.name).join(' + '))
}

/** The program days a (possibly folded) day was made from. */
export function dayParts(dayId: string): string[] {
  return dayId.split(COMBINED)
}

export interface PresetItem {
  exerciseId: string
  reps: [number, number]
}

/** Most moves a folded Forever day starts with. */
const MAX_FOREVER_MOVES = 5

/**
 * Forever's band and stability work for a day: each lift's list, merged
 * without repeats for a folded day. A lift with no list of its own borrows
 * by region: upper body from bench, lower from squat.
 */
export function foreverPicks(
  day: ProgramDay,
  presets: Readonly<Record<string, ReadonlyArray<PresetItem>>>,
  region: (exerciseId: string) => 'upper' | 'lower' | 'core' | undefined,
): Array<Omit<AccessoryPick, 'id'>> {
  const out: Array<Omit<AccessoryPick, 'id'>> = []
  for (const main of day.mains) {
    const list = presets[main.exerciseId] ?? presets[region(main.exerciseId) === 'lower' ? 'squat' : 'bench-press'] ?? []
    for (const item of list) {
      if (out.some((p) => p.exerciseId === item.exerciseId)) continue
      out.push({ exerciseId: item.exerciseId, sets: DELOAD_ACCESSORY_SETS, reps: [item.reps[0], item.reps[1]] })
    }
  }
  return out.slice(0, day.mains.length > 1 ? MAX_FOREVER_MOVES : out.length)
}

/**
 * The 40/50/60 and 3 × 10 deloads start from the accessories done on these
 * days last time, cut to two sets each (the weight comes down in the plan).
 */
export function lighterPicks(lastTime: ReadonlyArray<ReadonlyArray<AccessoryPick>>): Array<Omit<AccessoryPick, 'id'>> {
  const out: Array<Omit<AccessoryPick, 'id'>> = []
  for (const pick of lastTime.flat()) {
    if (out.some((p) => p.exerciseId === pick.exerciseId)) continue
    out.push({ exerciseId: pick.exerciseId, sets: Math.min(pick.sets, DELOAD_ACCESSORY_SETS), reps: [pick.reps[0], pick.reps[1]] })
  }
  return out
}
