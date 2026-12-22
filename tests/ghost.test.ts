import { describe, expect, it } from 'vitest'
import { ghostFor, race, repsToBeatGhost } from '../src/engine/ghost.ts'

const week = (number: number, extra: object = {}) => ({ id: `w${number}`, number, type: 'normal' as const, ...extra })
const did = (weekId: string, index: number, weight: number, reps: number, extra: object = {}) => ({
  weekId,
  slotId: 'main',
  index,
  exerciseId: 'squat',
  schemeId: '531-main',
  warmup: false,
  weight,
  reps,
  at: Number(weekId.slice(1)) * 100 + index,
  ...extra,
})
const lifts = [{ slotId: 'main', exerciseId: 'squat', schemeId: '531-main' }]

describe('ghostFor', () => {
  const weeks = [1, 2, 3, 4, 5].map((n) => week(n))

  it('is the same week of the last cycle, not last week', () => {
    const history = [did('w1', 0, 135, 5), did('w2', 0, 145, 3), did('w3', 0, 155, 5), did('w4', 0, 140, 5)]
    const ghost = ghostFor({ lifts, week: weeks[4]!, weeks, history, cycleLength: 3 })!
    expect(ghost.cycle).toBe(true)
    expect(ghost.sets.get('main')!.get(0)).toMatchObject({ weight: 145, reps: 3 })
  })

  it('is the last normal week for a program with no cycle', () => {
    const mixed = [week(1), week(2), week(3, { type: 'deload' }), week(4)]
    const history = [did('w1', 0, 135, 5), did('w2', 0, 145, 3), did('w3', 0, 95, 5)]
    const ghost = ghostFor({ lifts, week: mixed[3]!, weeks: mixed, history, cycleLength: 0 })!
    expect(ghost.sets.get('main')!.get(0)).toMatchObject({ weight: 145 })
  })

  it('looks further back for a lift that was skipped, swapped, or run another way', () => {
    const history = [
      did('w1', 0, 135, 5),
      did('w2', 0, 100, 5, { exerciseId: 'front-squat' }),
      did('w3', 0, 100, 5, { schemeId: '531-bbs' }),
      did('w4', 0, 200, 1, { maxOut: 'attempt' }),
    ]
    const ghost = ghostFor({ lifts, week: weeks[4]!, weeks, history, cycleLength: 0 })!
    expect(ghost.sets.get('main')!.get(0)).toMatchObject({ weight: 135 })
  })

  it('has nobody to race on a deload, a 1RM day or a restarted week', () => {
    const history = [did('w1', 0, 135, 5)]
    expect(ghostFor({ lifts, week: week(2, { type: 'deload' }), weeks, history, cycleLength: 0 })).toBeUndefined()
    expect(ghostFor({ lifts: [{ ...lifts[0]!, maxOut: {} }], week: weeks[1]!, weeks, history, cycleLength: 0 })).toBeUndefined()
    const restarted = [week(1, { restartedAt: 5 }), week(2)]
    expect(ghostFor({ lifts, week: restarted[1]!, weeks: restarted, history, cycleLength: 0 })).toBeUndefined()
  })
})

describe('racing it', () => {
  const ghost = { cycle: true, sets: new Map([['main', new Map([[0, { index: 0, weight: 100, reps: 5, at: 1 }], [1, { index: 1, weight: 110, reps: 6, at: 2 }]])]]) }
  const today = (index: number, weight: number, reps: number, extra: object = {}) => ({ slotId: 'main', index, warmup: false, weight, reps, ...extra })

  it('counts each set as ahead, level or behind', () => {
    expect(race(ghost, [today(0, 105, 5), today(1, 115, 4)])).toEqual({ ahead: 1, level: 0, behind: 1 })
    expect(race(ghost, [today(0, 100, 5)])).toEqual({ ahead: 0, level: 1, behind: 0 })
  })

  it("doesn't race warm-ups, other lifts, or sets only one of them did", () => {
    expect(race(ghost, [today(0, 105, 5, { warmup: true }), today(2, 105, 5), today(0, 50, 10, { slotId: 'curl' })])).toBeUndefined()
  })

  it('says how many reps beat it', () => {
    // 110 × 6 is worth 132. At 115, 4 reps is 130.3 and 5 is 134.2.
    expect(repsToBeatGhost(115, { index: 1, weight: 110, reps: 6, at: 1 })).toBe(5)
    expect(repsToBeatGhost(110, { index: 1, weight: 110, reps: 6, at: 1 })).toBe(7)
    expect(repsToBeatGhost(0, { index: 0, weight: 0, reps: 8, at: 1 })).toBe(9)
  })
})
