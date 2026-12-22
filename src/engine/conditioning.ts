// Conditioning: easy and hard cardio around the lifting. Like the sets, the
// plan is worked out each time from the week's days; only what was done is
// stored. It's optional: nothing here finishes a week or moves a TM.
import type { WeekType } from './plan.ts'
import type { ProgramDay } from './program.ts'
import type { Equipment, ExerciseLookup, Muscle, Pattern, Restriction } from './types.ts'
import type { DayStatus } from './week.ts'

export type ConditioningKind = 'walking' | 'running' | 'machines' | 'circuits'
export type Effort = 'easy' | 'hard'

export interface Activity {
  /** Permanent once shipped: logged sessions point at it. */
  id: string
  name: string
  kind: ConditioningKind
  effort: Effort
  minutes: number
  how: string
  /** All of it is needed. Machines ask for nothing: picking them as a kind says there is one. */
  equipment?: Equipment[]
  /** What it's hard on, for restrictions. */
  muscles?: Muscle[]
  patterns?: Pattern[]
  lowerBack?: true
}

export interface ConditioningPrefs {
  /** None at all leaves conditioning out. */
  kinds: ConditioningKind[]
  /** Sessions in a normal week. */
  easy: number
  hard: number
}

export const DEFAULT_CONDITIONING: ConditioningPrefs = {
  kinds: ['walking', 'running', 'machines', 'circuits'],
  easy: 2,
  hard: 1,
}

export interface PlannedConditioning {
  effort: Effort
  /** The lifting day it follows. Undefined when the program has no days yet. */
  after?: string
}

/** Squats or deadlifts first, or as a T1: the legs have done their work for the day. */
export function isLegDay(day: ProgramDay, lookup: ExerciseLookup): boolean {
  return day.mains.some((m, i) => (i === 0 || m.tier === 'T1') && lookup(m.exerciseId)?.region === 'lower')
}

/**
 * A week's sessions and the lifting day each goes after. Hard ones go
 * straight after squats or deadlifts, best with an upper day next, so the
 * legs get one hard day and then a rest instead of two hard days. Easy ones
 * go between days, upper days first. Deload and TM-test weeks are easy only.
 */
export function planConditioning(
  days: ReadonlyArray<ProgramDay>,
  weekType: WeekType,
  prefs: ConditioningPrefs,
  lookup: ExerciseLookup,
): PlannedConditioning[] {
  if (prefs.kinds.length === 0) return []
  const counts: Record<Effort, number> = { hard: weekType === 'normal' ? prefs.hard : 0, easy: prefs.easy }
  const legs = days.map((d) => isLegDay(d, lookup))
  const legsNext = (i: number) => legs[(i + 1) % days.length]!
  const rank: Record<Effort, (i: number) => number> = {
    hard: (i) => (legs[i] ? 0 : 2) + (legsNext(i) ? 1 : 0),
    easy: (i) => (legs[i] ? 1 : 0),
  }
  const used = days.map(() => 0)
  const out: Array<PlannedConditioning & { at: number }> = []
  for (const effort of ['hard', 'easy'] as const) {
    for (let n = 0; n < counts[effort]; n++) {
      // Spread out first, then the best day, then the earliest.
      const [at] = days.map((_, i) => i).sort((a, b) => used[a]! - used[b]! || rank[effort](a) - rank[effort](b) || a - b)
      if (at !== undefined) used[at]!++
      out.push({ effort, ...(at !== undefined ? { after: days[at]!.id } : {}), at: at ?? 0 })
    }
  }
  return out.sort((a, b) => a.at - b.at).map(({ at: _, ...session }) => session)
}

export interface LoggedConditioning {
  id: string
  activity: string
  effort: Effort
  minutes: number
  at: number
}

export interface ConditioningSlot<R extends LoggedConditioning = LoggedConditioning> extends PlannedConditioning {
  /** What was done for it. */
  done?: R
  /** What to do for it, when it isn't. Undefined if nothing chosen fits. */
  suggestion?: Activity
}

/**
 * Puts what was done against what was planned, effort by effort: each to the
 * latest session whose lifting day came first, or else to the first one open.
 * Anything past the plan is extra.
 */
export function matchConditioning<R extends LoggedConditioning>(
  plan: ReadonlyArray<PlannedConditioning>,
  logged: ReadonlyArray<R>,
  /** When each lifting day was done, by day id. */
  dayDoneAt: Readonly<Record<string, number>>,
): { slots: ConditioningSlot<R>[]; extra: R[] } {
  const slots: ConditioningSlot<R>[] = plan.map((p) => ({ ...p }))
  const extra: R[] = []
  for (const row of [...logged].sort((a, b) => a.at - b.at)) {
    const open = slots.filter((s) => !s.done && s.effort === row.effort)
    const due = open.filter((s) => s.after !== undefined && (dayDoneAt[s.after] ?? Infinity) <= row.at)
    const slot = due.at(-1) ?? open[0]
    if (slot) slot.done = row
    else extra.push(row)
  }
  return { slots, extra }
}

export function rulesOutActivity(r: Restriction, a: Activity): boolean {
  if (r.lowerBack && a.lowerBack) return true
  if (r.patterns.some((p) => a.patterns?.includes(p))) return true
  return r.muscles.some((m) => a.muscles?.includes(m))
}

/** What this person could do for an effort, the one left longest first, so they take turns. */
export function activitiesFor(
  effort: Effort,
  activities: ReadonlyArray<Activity>,
  input: {
    kinds: ReadonlyArray<ConditioningKind>
    equipment: ReadonlySet<Equipment>
    /** Already narrowed to the ones in force. */
    restrictions: ReadonlyArray<Restriction>
    lastDone: ReadonlyMap<string, number>
  },
): Activity[] {
  return activities
    .filter(
      (a) =>
        a.effort === effort &&
        input.kinds.includes(a.kind) &&
        (a.equipment ?? []).every((e) => input.equipment.has(e)) &&
        !input.restrictions.some((r) => rulesOutActivity(r, a)),
    )
    // Stable, so ones never done keep the catalogue's order, which mixes the kinds.
    .sort((a, b) => (input.lastDone.get(a.id) ?? 0) - (input.lastDone.get(b.id) ?? 0))
}

/** Gives each session still to do something to do, a different one each while there are enough. */
export function withSuggestions<R extends LoggedConditioning>(
  slots: ReadonlyArray<ConditioningSlot<R>>,
  options: Readonly<Record<Effort, ReadonlyArray<Activity>>>,
): ConditioningSlot<R>[] {
  const next: Record<Effort, number> = { easy: 0, hard: 0 }
  return slots.map((slot) => {
    const list = options[slot.effort]
    if (slot.done || list.length === 0) return slot
    return { ...slot, suggestion: list[next[slot.effort]++ % list.length] }
  })
}

/** "Straight after" stops meaning much after this long. */
const SAME_DAY = 12 * 60 * 60 * 1000

export type ConditioningTime =
  /** Its lifting day was done today. */
  | { when: 'today' }
  /** Its lifting day is over: any time before the next one. `legsNext` asks for a day between. */
  | { when: 'between'; next?: ProgramDay; legsNext: boolean }
  /** Its lifting day is still to come. */
  | { when: 'later'; after: ProgramDay; next?: ProgramDay }
  | { when: 'any' }

export interface WeekSoFar {
  days: ReadonlyArray<ProgramDay>
  /** Days missing are still to do. */
  statuses: Readonly<Record<string, DayStatus>>
  dayDoneAt: Readonly<Record<string, number>>
  now: number
  lookup: ExerciseLookup
}

const isPending = (week: WeekSoFar, dayId: string) => (week.statuses[dayId] ?? 'pending') === 'pending'

/** When a session still to do fits, given how far through the week they are. */
export function conditioningTime(slot: PlannedConditioning, week: WeekSoFar): ConditioningTime {
  const at = week.days.findIndex((d) => d.id === slot.after)
  const day = week.days[at]
  if (!day) return { when: 'any' }
  if (isPending(week, day.id)) {
    const next = week.days[at + 1]
    return { when: 'later', after: day, ...(next ? { next } : {}) }
  }
  const doneAt = week.dayDoneAt[day.id]
  if (doneAt !== undefined && week.now - doneAt < SAME_DAY) return { when: 'today' }
  const next = week.days.find((d) => isPending(week, d.id))
  return { when: 'between', ...(next ? { next } : {}), legsNext: next !== undefined && isLegDay(next, week.lookup) }
}

/** The one to do next: a hard one whose lifting was today, then any whose day is over, then the first to come. */
export function nextConditioning<S extends ConditioningSlot>(slots: ReadonlyArray<S>, week: WeekSoFar): S | undefined {
  const open = slots.filter((s) => !s.done).map((slot) => ({ slot, time: conditioningTime(slot, week).when }))
  return (
    open.find((o) => o.slot.effort === 'hard' && o.time === 'today') ?? open.find((o) => o.time !== 'later') ?? open[0]
  )?.slot
}

/** Done in the last half day, so there's no need to ask for another yet. */
export function doneToday<R extends LoggedConditioning>(logged: ReadonlyArray<R>, now: number): R | undefined {
  return [...logged].sort((a, b) => b.at - a.at).find((r) => now - r.at < SAME_DAY)
}
