import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import {
  LOWER_TABLE,
  UPPER_TABLE,
  defaultTable,
  increaseFor,
  nextWorkingWeight,
  suggestWeekType,
  proposeTmChanges,
  type ProposalInput,
  type TmProposal,
} from '../src/engine/progression.ts'
import { nextLoad } from '../src/engine/weights.ts'

describe('the nSuns progression table', () => {
  it.each([
    [0, 0, 0],
    [1, 0, 0],
    [2, 5, 5],
    [3, 5, 5],
    [4, 5, 10],
    [5, 5, 10],
    [6, 10, 15],
    [10, 10, 15],
    [15, 10, 15],
  ])('%i reps on the 1+ set: upper +%i, lower +%i', (reps, upper, lower) => {
    expect(increaseFor(reps, UPPER_TABLE)).toBe(upper)
    expect(increaseFor(reps, LOWER_TABLE)).toBe(lower)
  })
})

const TMS = { 'bench-press': 225, squat: 275, 'overhead-press': 135, deadlift: 315 }

function propose(overrides: Partial<ProposalInput>): Record<string, TmProposal> {
  const proposals = proposeTmChanges({
    weekType: 'normal',
    tms: TMS,
    results: {},
    previous: {},
    tables: (id) => defaultTable(findExercise(id)?.region ?? 'upper'),
    ...overrides,
  })
  return Object.fromEntries(proposals.map((p) => [p.exerciseId, p]))
}

describe('Start Week TM proposals', () => {
  it('bumps each lift from its own 1+ set', () => {
    const p = propose({ results: { 'bench-press': 4, squat: 6 } })
    expect(p['bench-press']).toMatchObject({ proposed: 230, reason: 'progression', reps: 4 })
    expect(p['squat']).toMatchObject({ proposed: 290, reason: 'progression', reps: 6 })
  })

  it('holds a lift whose day was skipped', () => {
    const p = propose({ results: { 'bench-press': 4 } })
    expect(p['deadlift']).toMatchObject({ proposed: 315, reason: 'skipped' })
  })

  it('offers a 10% reset after two stalls, without applying it', () => {
    const p = propose({ results: { 'overhead-press': 1 }, previous: { 'overhead-press': 0 } })
    expect(p['overhead-press']).toMatchObject({ proposed: 135, reason: 'stall', resetTo: 120 })
  })

  it('does not call one bad week a stall', () => {
    const p = propose({ results: { 'overhead-press': 1 }, previous: { 'overhead-press': 3 } })
    expect(p['overhead-press']).toMatchObject({ proposed: 135, reason: 'progression' })
    expect(p['overhead-press']?.resetTo).toBeUndefined()
  })

  it('does not call a first-ever bad week a stall', () => {
    const p = propose({ results: { 'overhead-press': 0 } })
    expect(p['overhead-press']?.reason).toBe('progression')
  })

  it('holds everything after a deload', () => {
    const p = propose({ weekType: 'deload', results: { 'bench-press': 8 } })
    expect(Object.values(p).map((x) => [x.proposed, x.reason])).toEqual(
      Object.values(TMS).map((tm) => [tm, 'deload']),
    )
  })

  it('passes a TM test at 5 reps, holds at 3-4 with the lower TM offered, lowers under 3', () => {
    const p = propose({ weekType: 'tmTest', results: { 'bench-press': 5, 'overhead-press': 4, squat: 2 } })
    expect(p['bench-press']).toMatchObject({ proposed: 225, reason: 'tmTestPassed' })
    expect(p['overhead-press']).toMatchObject({ proposed: 135, reason: 'tmTestBorderline', resetTo: 120 }) // 121.5
    expect(p['squat']).toMatchObject({ proposed: 250, reason: 'tmTestFailed' }) // 90% of 275 = 247.5
  })

  it('lets a 1RM day bring a TM down, never up', () => {
    // 290 × 0.9 = 261, rounded down to 260: under 275, so it comes down.
    // 400 backs the 315 deadlift up, but a raise is the program's job.
    // Bench did its 1+ set too (+5 to 230), but 90% of a 240 single is lower still.
    const p = propose({
      results: { 'bench-press': 3 },
      maxes: { squat: 290, deadlift: 400, 'bench-press': 240 },
    })
    expect(p['squat']).toMatchObject({ proposed: 260, reason: 'maxTestLowered', max: 290 })
    expect(p['deadlift']).toMatchObject({ proposed: 315, reason: 'maxTestHeld', max: 400 })
    expect(p['bench-press']).toMatchObject({ proposed: 215, reason: 'maxTestLowered' }) // 216 down to 215
    expect(p['overhead-press']).toMatchObject({ reason: 'skipped' })
  })
})

describe('double progression', () => {
  const barbell = (w: number) => nextLoad(w, 'barbell', HOME_GYM)
  const dumbbell = (w: number) => nextLoad(w, 'dumbbell', HOME_GYM)
  const sets = (weight: number, reps: number[]) => reps.map((r) => ({ weight, reps: r }))

  it('waits for a first session before suggesting a weight', () => {
    expect(nextWorkingWeight([], [6, 8], 4, barbell)).toEqual({ reason: 'start' })
  })

  it('steps up once every set reaches the top of the range', () => {
    expect(nextWorkingWeight(sets(135, [8, 8, 8, 8]), [6, 8], 4, barbell)).toEqual({
      weight: 140,
      reason: 'increase',
      last: 135,
    })
  })

  it('holds while any set is short', () => {
    expect(nextWorkingWeight(sets(135, [8, 8, 7, 8]), [6, 8], 4, barbell)).toEqual({
      weight: 135,
      reason: 'hold',
      last: 135,
    })
  })

  it('holds when fewer sets were done than the scheme asks for', () => {
    expect(nextWorkingWeight(sets(135, [8, 8, 8]), [6, 8], 4, barbell)).toMatchObject({ weight: 135, reason: 'hold' })
  })

  it('ignores a lighter back-off set', () => {
    const session = [...sets(135, [8, 8, 8, 8]), { weight: 115, reps: 12 }]
    expect(nextWorkingWeight(session, [6, 8], 4, barbell)).toMatchObject({ weight: 140, reason: 'increase' })
  })

  it('moves to the next dumbbell pair', () => {
    expect(nextWorkingWeight(sets(35, [12, 12, 12]), [8, 12], 3, dumbbell)).toMatchObject({ weight: 40, reason: 'increase' })
  })

  it('holds at the 55s, the heaviest dumbbells in the garage', () => {
    expect(nextWorkingWeight(sets(55, [12, 12, 12]), [8, 12], 3, dumbbell)).toEqual({
      weight: 55,
      reason: 'maxed',
      last: 55,
    })
  })

  describe('for accessories, one set at the top is enough', () => {
    it('steps up when any set at the working weight reaches the top', () => {
      expect(nextWorkingWeight(sets(30, [10, 8, 7]), [6, 10], 3, dumbbell, 'any')).toMatchObject({
        weight: 35,
        reason: 'increase',
      })
    })

    it('holds when none did', () => {
      expect(nextWorkingWeight(sets(30, [9, 8, 7]), [6, 10], 3, dumbbell, 'any')).toMatchObject({
        weight: 30,
        reason: 'hold',
      })
    })

    it('only counts sets at the working weight, not a lighter back-off', () => {
      const session = [...sets(30, [9, 8]), { weight: 25, reps: 10 }]
      expect(nextWorkingWeight(session, [6, 10], 3, dumbbell, 'any')).toMatchObject({ weight: 30, reason: 'hold' })
    })
  })

  describe('a big step up on an accessory waits for 20 reps', () => {
    const step = (weight: number, reps: number, range: [number, number], rule: 'any' | 'every' = 'any') =>
      nextWorkingWeight(sets(weight, [reps]), range, 1, dumbbell, rule)

    it('from 5 lb to 10 and from 10 to 15, and says so', () => {
      expect(step(10, 15, [10, 15])).toEqual({ weight: 10, reason: 'hold', last: 10, reach: { reps: 20, weight: 15 } })
      expect(step(10, 20, [10, 15])).toEqual({ weight: 15, reason: 'increase', last: 10 })
      // Up from the 5s, the 10s have a big step of their own ahead.
      expect(step(5, 20, [8, 12])).toEqual({ weight: 10, reason: 'increase', last: 5, reach: { reps: 20, weight: 15 } })
    })

    it('leaves every smaller step to the range', () => {
      expect(step(15, 12, [8, 12])).toEqual({ weight: 20, reason: 'increase', last: 15 })
      expect(step(30, 10, [6, 10])).toEqual({ weight: 35, reason: 'increase', last: 30 })
    })

    it('changes nothing for a range that goes that high, a timed carry or work judged on every set', () => {
      expect(step(10, 20, [15, 20])).toEqual({ weight: 15, reason: 'increase', last: 10 })
      expect(step(10, 45, [30, 45])).toEqual({ weight: 15, reason: 'increase', last: 10 })
      expect(step(10, 10, [10, 10], 'every')).toEqual({ weight: 15, reason: 'increase', last: 10 })
    })
  })

  it('leaves a failed set out when finding the working weight', () => {
    const session = [...sets(30, [10, 9]), { weight: 35, reps: 0 }]
    expect(nextWorkingWeight(session, [6, 10], 3, dumbbell, 'any')).toMatchObject({ weight: 35, reason: 'increase', last: 30 })
    expect(nextWorkingWeight(sets(35, [0, 0]), [6, 10], 3, dumbbell, 'any')).toMatchObject({ weight: 35, reason: 'hold' })
  })
})

describe('suggesting a deload or a TM test', () => {
  const weeks = (types: string[]) => types.map((type, i) => ({ number: i + 1, type: type as 'normal' | 'deload' | 'tmTest' }))

  it('calls for a deload when two or more lifts have stalled', () => {
    expect(suggestWeekType(weeks(['normal', 'normal']), 2)).toMatchObject({ type: 'deload' })
    expect(suggestWeekType(weeks(['normal', 'normal']), 1)).toBeUndefined()
  })

  it('comes up after six normal weeks, taking turns', () => {
    expect(suggestWeekType(weeks(Array(5).fill('normal')), 0)).toBeUndefined()
    expect(suggestWeekType(weeks(Array(6).fill('normal')), 0)).toMatchObject({ type: 'deload' })
    expect(suggestWeekType(weeks(['deload', ...Array(6).fill('normal')]), 0)).toMatchObject({
      type: 'tmTest',
      reason: '6 normal weeks since the last deload.',
    })
    expect(suggestWeekType(weeks(['deload', ...Array(6).fill('normal'), 'tmTest', ...Array(6).fill('normal')]), 0)).toMatchObject({
      type: 'deload',
    })
    expect(suggestWeekType(weeks([...Array(6).fill('normal'), 'deload']), 0)).toBeUndefined()
  })
})
