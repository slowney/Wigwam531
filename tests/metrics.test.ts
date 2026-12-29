import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import {
  bests,
  change,
  dots,
  e1rmPrs,
  e1rmSeries,
  loadOf,
  rangeStart,
  repMaxes,
  tmSteps,
  tonnage,
  weekRecap,
  weeklyVolume,
  weeklyWork,
  workoutStats,
  type MetricSet,
} from '../src/engine/metrics.ts'

const load = loadOf([], findExercise)

let n = 0
const set = (sessionId: string, at: number, weight: number, reps: number, extra: Partial<MetricSet> = {}): MetricSet => ({
  id: `s${++n}`,
  exerciseId: 'bench-press',
  sessionId,
  weight,
  reps,
  warmup: false,
  at,
  ...extra,
})

describe('e1RM over time', () => {
  const sets = [
    set('a', 1, 185, 5),
    set('a', 2, 205, 3),
    set('a', 3, 45, 10, { warmup: true }),
    set('b', 10, 210, 3),
    set('b', 11, 150, 15), // past 10 reps: no estimate
    set('c', 20, 200, 1),
    set('d', 30, 135, 12),
  ]

  it("takes each workout's best set, ignoring warm-ups and sets past 10 reps", () => {
    const series = e1rmSeries(sets, 'bench-press')
    expect(series.map((p) => [p.sessionId, Math.round(p.e1rm)])).toEqual([
      ['a', 226],
      ['b', 231],
      ['c', 200],
    ])
    expect(series[0]).toMatchObject({ weight: 205, reps: 3 })
  })

  it('marks the workouts that beat every earlier one, never the first', () => {
    const series = e1rmSeries(sets, 'bench-press')
    const prs = e1rmPrs(series)
    expect(series.filter((p) => prs.has(p.setId)).map((p) => p.sessionId)).toEqual(['b'])
  })

  it("has no point for a lift's light day, or for a week with only that in it", () => {
    const star = { pct: 95, amrap: true }
    const light = set('w2-day1', 10, 125, 8, { weekId: 'w2', pct: 70 })
    const weeks = [
      set('w1-day1', 1, 125, 8, { weekId: 'w1', pct: 70 }),
      set('w1-day3', 3, 170, 2, { weekId: 'w1', ...star }),
      light,
    ]
    const best = (sets: MetricSet[], by?: 'workout') => e1rmSeries(sets, 'bench-press', by ?? 'week').map((p) => `${p.weight}x${p.reps}`)
    // Day 1 of week 2 is done, and its heavy day is still to come.
    expect(best(weeks)).toEqual(['170x2'])
    expect(best([...weeks, set('w2-day3', 12, 170, 1, { weekId: 'w2', ...star })])).toEqual(['170x2', '170x1'])
    // Workout by workout, the light days between the heavy ones would zigzag.
    expect(best([...weeks, set('w2-day3', 12, 170, 1, { weekId: 'w2', ...star })], 'workout')).toEqual(['125x8', '170x2', '170x1'])
    // A + set that got nothing is news, and so is a T2 that beats the week before.
    expect(best([...weeks, set('w2-day3', 12, 170, 0, { weekId: 'w2', ...star })])).toEqual(['170x2', '125x8'])
    expect(best([...weeks.slice(0, 2), { ...light, weight: 150 }])).toEqual(['170x2', '150x8'])
    // A program without + sets (or two weeks without the heavy day) draws every week.
    expect(best([light, set('w3', 20, 120, 8, { weekId: 'w3' })])).toEqual(['125x8', '120x8'])
  })

  it("can take each week's best instead, so a lift done heavy and light reads as one trend", () => {
    const weekly = [
      set('t1', 1, 225, 3, { weekId: 'w1' }),
      set('t2', 2, 155, 8, { weekId: 'w1' }),
      set('t1b', 8, 230, 3, { weekId: 'w2' }),
    ]
    expect(e1rmSeries(weekly, 'bench-press', 'week').map((p) => p.weight)).toEqual([225, 230])
    expect(e1rmSeries(weekly, 'bench-press')).toHaveLength(3)
  })

  it('leaves out failed sets', () => {
    expect(e1rmSeries([set('x', 1, 300, 0)], 'bench-press')).toEqual([])
  })
})

describe('TM history', () => {
  it('runs oldest first, one step per change', () => {
    const history = [
      { exerciseId: 'bench-press', lb: 210, at: 20, reason: 'progression' },
      { exerciseId: 'bench-press', lb: 200, at: 0, reason: 'start' },
      { exerciseId: 'squat', lb: 300, at: 5, reason: 'start' },
      { exerciseId: 'bench-press', lb: 205, at: 10, reason: 'progression' },
    ]
    expect(tmSteps(history, 'bench-press').map((s) => s.lb)).toEqual([200, 205, 210])
  })
})

describe('rep maxes and bests', () => {
  const sets = [set('a', 1, 225, 3), set('b', 2, 205, 8), set('c', 3, 225, 4), set('d', 4, 235, 1)]

  it('find the heaviest weight done for at least each rep count', () => {
    const table = repMaxes(sets, 'bench-press')
    expect(table.slice(0, 5).map((r) => r?.weight)).toEqual([235, 225, 225, 225, 205])
    expect(table[7]).toMatchObject({ weight: 205, at: 2 })
    expect(table[8]).toBeUndefined()
    // 225 × 3 was done first, so it keeps the earlier date.
    expect(table[2]?.at).toBe(1)
  })

  it('find the best e1RM and the heaviest set', () => {
    const best = bests(sets, 'bench-press')
    expect(best.heaviest).toEqual({ weight: 235, reps: 1, at: 4 })
    expect(best.e1rm).toMatchObject({ weight: 205, reps: 8 })
    // The same weight for more reps is the better set: all that counts when there's no weight at all.
    const pullUps = [8, 11, 10].map((reps, i) => set('p', i, 0, reps, { exerciseId: 'pull-up' }))
    expect(bests(pullUps, 'pull-up').heaviest).toEqual({ weight: 0, reps: 11, at: 1 })
  })
})

describe('weekly volume', () => {
  it('counts each of the last weeks, oldest first', () => {
    const weeks = [1, 2, 3].map((number) => ({ id: `w${number}`, number }))
    const sets = [
      { weekId: 'w1', exerciseId: 'bench-press', warmup: false },
      { weekId: 'w3', exerciseId: 'bench-press', warmup: false },
      { weekId: 'w3', exerciseId: 'bench-press', warmup: true },
      { weekId: 'w3', exerciseId: 'db-curl', warmup: false },
    ]
    const volume = weeklyVolume(sets, weeks, findExercise, 2)
    expect(volume.map((w) => w.number)).toEqual([2, 3])
    expect(volume[0]!.counts).toEqual({})
    expect(volume[1]!.counts).toMatchObject({ chest: 1, biceps: 1 })
  })
})

describe('DOTS', () => {
  it('matches the published formula', () => {
    // 600 kg total at 100 kg bodyweight is a DOTS of about 369.3.
    expect(dots(600 * 2.20462, 100 * 2.20462, 'male')).toBeCloseTo(369.3, 0)
    expect(dots(400 * 2.20462, 60 * 2.20462, 'female')).toBeGreaterThan(dots(400 * 2.20462, 60 * 2.20462, 'male'))
  })
})

describe('ranges', () => {
  it('count back from now', () => {
    const now = 1_000 * 24 * 60 * 60 * 1000
    expect(now - rangeStart('3M', now)).toBe(91 * 24 * 60 * 60 * 1000)
    expect(rangeStart('All', now)).toBe(-Infinity)
  })
})

describe('workout and week numbers', () => {
  it('count weight moved over working sets only', () => {
    expect(tonnage([set('a', 1, 200, 5), set('a', 2, 100, 10, { warmup: true }), set('a', 3, 0, 12)], load)).toBe(1000)
  })

  it('count both dumbbells, unless the exercise uses one', () => {
    const of = (exerciseId: string, weight: number, reps: number) => tonnage([set('a', 1, weight, reps, { exerciseId })], load)
    expect(of('db-bench-press', 50, 10)).toBe(1000)
    expect(of('db-row', 50, 10)).toBe(1000) // one arm, but both sides do it
    expect(of('goblet-squat', 50, 10)).toBe(500)
    expect(of('cable-fly', 30, 10)).toBe(300)
    expect(of('farmers-carry', 50, 30)).toBe(0) // seconds, not reps
  })

  it('count the lifter on pull-ups and the like, at their bodyweight that day', () => {
    const at = loadOf([{ lb: 200, at: 100 }, { lb: 180, at: 10 }], findExercise)
    const chin = (when: number, added = 0) => at({ exerciseId: 'chin-up', weight: added, at: when })
    expect([chin(5), chin(50), chin(150), chin(150, 25)]).toEqual([180, 180, 200, 225])
    expect(at({ exerciseId: 'push-up', weight: 0, at: 150 })).toBe(130)
    // No fair share for these, or no weigh-in at all: only what's added.
    expect(at({ exerciseId: 'plank', weight: 0, at: 150 })).toBe(0)
    expect(load({ exerciseId: 'chin-up', weight: 10, at: 150 })).toBe(10)
  })

  it('add up an exercise week by week, empty weeks and all', () => {
    const weeks = [{ id: 'w1', number: 1 }, { id: 'w2', number: 2, type: 'deload' }, { id: 'w3', number: 3 }]
    const at = (weekId: string, weight: number, reps: number) => ({ ...set('a', 1, weight, reps), weekId })
    expect(weeklyWork([at('w1', 200, 5), at('w1', 100, 10), at('w3', 210, 5)], weeks, load)).toEqual([
      { number: 1, deload: false, lb: 2000, reps: 15 },
      { number: 2, deload: true, lb: 0, reps: 0 },
      { number: 3, deload: false, lb: 1050, reps: 5 },
    ])
  })

  it('compare a workout with the last time its day was done, and each lift with its last workout', () => {
    const earlier = [set('old', 1, 200, 5), set('old', 2, 210, 3)]
    const today = [set('now', 10, 205, 5), set('now', 11, 215, 3)]
    const stats = workoutStats({ today, lastTime: earlier, earlier, mainLifts: ['bench-press', 'squat'], load })
    expect(stats).toMatchObject({ tonnage: 205 * 5 + 215 * 3, sets: 2, reps: 8, lastTime: 200 * 5 + 210 * 3 })
    expect(stats.lifts).toHaveLength(1)
    expect(stats.lifts[0]!.e1rm).toBeGreaterThan(stats.lifts[0]!.before!)
    expect(change(110, 100)).toBeCloseTo(0.1)
    expect(change(110, undefined)).toBeUndefined()
  })

  it('compare a lift with the same day last time, not with its heavy day in between', () => {
    const lastDay1 = [set('d1', 1, 125, 8)]
    const heavyDay3 = [set('d3', 2, 170, 3)]
    const today = [set('today', 3, 130, 8)]
    const [bench] = workoutStats({ today, lastTime: lastDay1, earlier: [...lastDay1, ...heavyDay3], mainLifts: ['bench-press'], load }).lifts
    expect(bench!.before).toBeCloseTo(125 * (1 + 8 / 30))
    // Swapped in today, say, so it wasn't in the day last time: its last workout is all there is.
    const [swapped] = workoutStats({ today, lastTime: [set('d1', 1, 200, 5, { exerciseId: 'squat' })], earlier: heavyDay3, mainLifts: ['bench-press'], load }).lifts
    expect(swapped!.before).toBeCloseTo(170 * (1 + 3 / 30))
  })

  it('sum up a week against an earlier one, with muscles on target', () => {
    const recap = weekRecap({
      week: [set('a', 1, 200, 5), set('a', 2, 200, 5)],
      against: { week: 4, sets: [set('p', 0, 190, 5)] },
      prs: 1,
      targets: { chest: 2, biceps: 4, calves: 0 },
      lookup: findExercise,
      mainLifts: ['bench-press'],
      load,
    })
    expect(recap).toMatchObject({ tonnage: 2000, against: { week: 4, tonnage: 950 }, prs: 1, musclesOnTarget: 1, musclesWithTarget: 2 })
  })

  it('leave out a lift whose heavy day was skipped, and never hold a light day against a heavy one', () => {
    const heavy = [set('a', 1, 200, 3, { pct: 95, amrap: true })]
    const light = [set('b', 2, 130, 8, { pct: 70 })]
    const lifts = (week: MetricSet[], before: MetricSet[]) =>
      weekRecap({ week, against: { week: 1, sets: before }, prs: 0, targets: {}, lookup: findExercise, mainLifts: ['bench-press'], load })
        .lifts.map((l) => [Math.round(l.e1rm), l.before && Math.round(l.before)])
    expect(lifts(light, heavy)).toEqual([])
    expect(lifts(heavy, light)).toEqual([[220, undefined]])
    expect(lifts(heavy, heavy)).toEqual([[220, 220]])
    expect(lifts(light, light)).toEqual([[165, 165]])
  })
})
