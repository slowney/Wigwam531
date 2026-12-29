import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import { FIVE_THREE_ONE_BBB, NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme } from '../src/data/schemes.ts'
import type { WeekType } from '../src/engine/plan.ts'
import type { Program } from '../src/engine/program.ts'
import { updateMainSlot } from '../src/engine/programEdit.ts'
import { beatableRange, type PercentScheme } from '../src/engine/schemes.ts'
import { planEntry, type HistorySet } from '../src/engine/session.ts'
import { startWeeks } from '../src/db/weeks.ts'
import { addLeader, doWorkout, freshDb, lifts, planFor } from './helpers.ts'

// Made-up TMs.
const TMS = { 'bench-press': 225, squat: 275, 'overhead-press': 135, deadlift: 315 }

interface Last extends Partial<HistorySet> {
  tms?: Record<string, number>
  tm?: number
  program?: Program
  weekType?: WeekType
  /** What was lifted, set by set, when that wasn't the plan. */
  lifted?: number[]
}

/** The T2 of a day, last planned at `weight` and done for these reps. */
function t2(
  dayId: string,
  weight: number,
  reps: number[],
  { tms = TMS, tm, program = NSUNS_4DAY, weekType = 'normal', lifted, ...stored }: Last = {},
) {
  const slot = program.days.find((d) => d.id === dayId)!.mains[1]!
  const source = slot.tmExerciseId ?? slot.exerciseId
  const history: HistorySet[] = reps.map((r, i) => ({
    id: `s${i}`,
    exerciseId: slot.exerciseId,
    sessionId: 'last',
    weekId: 'w1',
    schemeId: slot.schemeId,
    prescribedWeight: weight,
    weight: lifted?.[i] ?? weight,
    reps: r,
    warmup: false,
    at: i + 1,
    prescribedReps: 6,
    prescribedRepsMax: 8,
    tm: tm ?? TMS[source as keyof typeof TMS],
    tmExerciseId: source,
    ...stored,
  }))
  const planned = planEntry({
    program,
    dayId,
    swaps: {},
    accessories: [],
    weekType,
    tms,
    history,
    sessionId: 'today',
    gym: HOME_GYM,
    lookup: findExercise,
    schemes: findScheme,
  })!.slots[1]!
  return { weight: planned.sets[0]!.weight, pct: planned.sets[0]!.pct, carried: planned.carried, planned }
}

describe('a T2 that goes up by itself', () => {
  it('takes 5 lb once every set reached the top of the range, 10 for the lower body', () => {
    // 70% of a 135 TM is 95.
    expect(t2('d1', 95, [8, 8, 8])).toMatchObject({ weight: 100, pct: 74, carried: { reason: 'increase', weight: 100, last: 95 } })
    // Sumo, 70% of the deadlift's 315.
    expect(t2('d2', 220, [8, 8, 8])).toMatchObject({ weight: 230, carried: { last: 220 } })
    expect(t2('d1', 95, [8, 8, 8]).planned.sets.map((s) => [s.weight, s.reps, s.repsMax])).toEqual(Array(3).fill([100, 6, 8]))
  })

  it('holds what it has earned while a set falls short, or is left out', () => {
    expect(t2('d1', 105, [8, 8, 7])).toMatchObject({ weight: 105, carried: { reason: 'hold' } })
    expect(t2('d1', 105, [8, 8])).toMatchObject({ weight: 105, carried: { reason: 'hold' } })
  })

  it("isn't moved by one heavier set, only by all of them", () => {
    // A try at 135 that went nowhere, and one that went well.
    expect(t2('d1', 105, [8, 7, 2], { lifted: [105, 105, 135] })).toMatchObject({ weight: 105, carried: { reason: 'hold', last: 105 } })
    expect(t2('d1', 105, [8, 8, 8], { lifted: [105, 105, 135] })).toMatchObject({ weight: 110, carried: { reason: 'increase', last: 105 } })
    // Taken up by hand for every set, it stays there if the reps were in the range.
    expect(t2('d1', 105, [7, 7, 6], { lifted: [115, 115, 115] })).toMatchObject({ weight: 115, carried: { reason: 'hold', last: 115 } })
    expect(t2('d1', 105, [8, 8, 8], { lifted: [115, 115, 115] })).toMatchObject({ weight: 120, carried: { reason: 'increase', last: 115 } })
    expect(t2('d1', 105, [5, 4, 3], { lifted: [135, 135, 135] })).toMatchObject({ weight: 105, carried: { reason: 'hold', last: 105 } })
  })

  it('comes back to the TM after a weight that never moved', () => {
    expect(t2('d1', 105, [0, 8, 8], { lifted: [105, 90, 90] })).toMatchObject({ weight: 95, carried: undefined })
    expect(t2('d1', 105, [0, 0, 0])).toMatchObject({ weight: 95, carried: undefined })
  })

  it('never weighs less than its share of the TM', () => {
    // Lighter than planned, whatever the reps.
    expect(t2('d1', 80, [8, 8, 8])).toMatchObject({ weight: 95, pct: 70, carried: undefined })
    // The T1 went up by more.
    expect(t2('d1', 95, [8, 8, 8], { tms: { ...TMS, 'overhead-press': 150 } })).toMatchObject({ weight: 105, pct: 70, carried: undefined })
  })

  it('comes down with the TM', () => {
    const down = t2('d1', 120, [8, 7, 6], { tms: { ...TMS, 'overhead-press': 120 } })
    // 120 was earned at a TM of 135, and this one is a ninth lower.
    expect(down).toMatchObject({ weight: 105, carried: { reason: 'hold', last: 120 } })
    // Not twice: the next time, it was done at the lower TM already.
    expect(t2('d1', 105, [8, 7, 6], { tm: 120, tms: { ...TMS, 'overhead-press': 120 } }).weight).toBe(105)
  })

  it('starts from the TM again for another lift, other sets or another TM', () => {
    expect(t2('d1', 120, [8, 8, 8], { schemeId: 'nsuns-t2-ohp-classic' }).weight).toBe(95)
    expect(t2('d1', 120, [8, 8, 8], { schemeId: undefined }).weight).toBe(95)
    expect(t2('d3', 160, [8, 8, 8]).weight).toBe(165)
    const ownTm = updateMainSlot(NSUNS_4DAY, 'd3-t2', { tmExerciseId: undefined })
    expect(t2('d3', 160, [8, 8, 8], { program: ownTm, tms: { ...TMS, 'incline-bench-press': 185 }, tmExerciseId: 'bench-press' }).weight).toBe(110)
  })

  it('takes no part in a deload or a TM test, and learns nothing from them', () => {
    for (const weekType of ['deload', 'tmTest'] as const) {
      expect(t2('d1', 95, [8, 8, 8], { weekType })).toMatchObject({ weight: 55, carried: undefined })
    }
    // A TM test's week has the T2 at 40/50/60% for 5, with no range.
    expect(t2('d1', 140, [8, 8, 8], { prescribedReps: 5, prescribedRepsMax: undefined }).weight).toBe(95)
  })

  it('is only for sets that are all alike and leave the reps open', () => {
    const yes = (id: string) => beatableRange(findScheme(id)!) !== undefined
    expect(['nsuns-t2-ohp', 'nsuns-t2-sumo', 'nsuns-t2-incline', 'nsuns-t2-front-squat'].every(yes)).toBe(true)
    expect(['nsuns-t1-bench', 'nsuns-t2-ohp-classic', '531-main', '531-bbb', '531-bbb-build', '531-bbs', 'range-4x6-8'].some(yes)).toBe(false)
    const made: PercentScheme = { kind: 'percent', id: 'x', name: 'x', sets: [1, 2, 3].map(() => ({ pct: 70, reps: 6, repsMax: 8 })) }
    expect(beatableRange(made)).toEqual({ sets: 3, reps: [6, 8] })
    expect(beatableRange({ ...made, waves: [made.sets] })).toBeUndefined()
    expect(beatableRange({ ...made, sets: [...made.sets, { pct: 60, reps: 6, repsMax: 8 }] })).toBeUndefined()
    // 5 × 10 stays at 50% however it goes.
    expect(t2('d3', 115, [10, 10, 10, 10, 10], { program: FIVE_THREE_ONE_BBB, prescribedReps: 10, prescribedRepsMax: undefined }).weight).toBe(115)
  })

  it('carries on from week to week, with the T1 standing still', async () => {
    const db = freshDb()
    const id = await addLeader(db, 'Lead', lifts(225, 275, 135, 315), 1, 'nsuns-4day')
    const weights: Array<number | undefined> = []
    for (const week of [1, 2, 3]) {
      // One rep on the 1+ set: the bench TM holds, and the OHP's isn't tested.
      const session = await doWorkout(db, [{ profileId: id, dayId: 'd1', star: 1 }], week * 1_000)
      const entry = (await db.entries.where('sessionId').equals(session).first())!
      weights.push((await planFor(db, id, entry.id)).slots[1]!.sets[0]!.weight)
      await startWeeks([{ profileId: id, type: 'normal', tms: [] }], db, week * 1_000 + 500)
    }
    expect(weights).toEqual([95, 100, 105])
  })
})
