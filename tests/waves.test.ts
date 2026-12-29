import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { FIVE_THREE_ONE_BBB, FIVE_THREE_ONE_BBS, NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme } from '../src/data/schemes.ts'
import { createProfile } from '../src/db/profiles.ts'
import { setCycleStep } from '../src/db/programs.ts'
import { loadWeekReview, startWeeks } from '../src/db/weeks.ts'
import { planSlot, waveIndex, type PlanContext } from '../src/engine/plan.ts'
import { cycleResults, cycleStep, proposeTmChanges, UPPER_TABLE, type CycleSet } from '../src/engine/progression.ts'
import { doWorkout, freshDb, THEN } from './helpers.ts'

const TMS = { 'bench-press': 200, squat: 300, 'overhead-press': 100, deadlift: 400 }
const ctx = (waveIndex: number, weekType: PlanContext['weekType'] = 'normal'): PlanContext => ({
  weekType,
  waveIndex,
  tms: TMS,
  schemes: findScheme,
})
const benchDay = (program: typeof FIVE_THREE_ONE_BBB) => program.days.find((d) => d.mains[0]!.exerciseId === 'bench-press')!

describe('5/3/1 waves', () => {
  it('count normal weeks since the last deload or TM test', () => {
    const weeks = ['normal', 'normal', 'deload', 'normal', 'normal', 'normal'].map((type, i) => ({
      number: i + 1,
      type: type as 'normal' | 'deload',
    }))
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => waveIndex(weeks, n))).toEqual([0, 1, 2, 0, 1, 2, 3])
  })

  it('run 5s, 3s and 5/3/1 weeks, each ending on a 1+ set', () => {
    const slot = benchDay(FIVE_THREE_ONE_BBB).mains[0]!
    const weights = [0, 1, 2, 3].map((w) => planSlot(slot, ctx(w)).sets.map((s) => `${s.weight}x${s.reps}${s.amrap ? '+' : ''}`))
    expect(weights).toEqual([
      ['130x5', '150x5', '170x5+'],
      ['140x3', '160x3', '180x3+'],
      ['150x5', '170x3', '190x1+'],
      ['130x5', '150x5', '170x5+'],
    ])
    expect(planSlot(slot, ctx(1)).wave).toBe('3s week')
    // A TM-test week tests the TM a cycle runs.
    expect(planSlot(slot, ctx(1, 'tmTest')).sets.some((s) => s.tmTest)).toBe(true)
  })

  it('put BBB at 5 × 10 at 50%, and BBS at 10 × 5 at the first set of the week', () => {
    const bbb = planSlot(benchDay(FIVE_THREE_ONE_BBB).mains[1]!, ctx(2)).sets
    expect(bbb.map((s) => `${s.weight}x${s.reps}`)).toEqual(Array(5).fill('100x10'))
    const bbs = [0, 1, 2].map((w) => planSlot(benchDay(FIVE_THREE_ONE_BBS).mains[1]!, ctx(w)).sets)
    expect(bbs.map((sets) => [sets.length, sets[0]!.weight])).toEqual([
      [10, 130],
      [10, 140],
      [10, 150],
    ])
  })
})

describe('5/3/1 progression', () => {
  const week = (number: number, more: { type?: 'normal' | 'deload'; wave?: number } = {}) => ({
    id: `w${number}`,
    number,
    type: 'normal' as const,
    ...more,
  })
  /** The 5+, 3+ or 1+ set of one week: `reps` of `needed`. */
  const top = (number: number, exerciseId: string, reps: number, needed: number, tm?: number): CycleSet => ({
    weekId: `w${number}`,
    exerciseId,
    schemeId: '531-main',
    amrap: true,
    warmup: false,
    weight: 100,
    reps,
    prescribedReps: needed,
    ...(tm === undefined ? {} : { tm }),
  })
  const results = (weeks: ReturnType<typeof week>[], sets: CycleSet[]) =>
    cycleResults(FIVE_THREE_ONE_BBB, findScheme, weeks, weeks.at(-1)!, sets)
  const proposals = (cycles: ReturnType<typeof results>) =>
    Object.fromEntries(
      proposeTmChanges({
        weekType: 'normal',
        tms: TMS,
        results: {},
        previous: {},
        tables: () => UPPER_TABLE,
        cycles,
        cycleStep: (id) => cycleStep(findExercise(id)?.region ?? 'upper'),
      }).map((p) => [p.exerciseId, p]),
    )
  const three = [week(1), week(2), week(3)]

  it('moves a TM only at the end of a cycle, and only if every 1+ set made its reps', () => {
    expect(results([week(1), week(2)], [top(2, 'bench-press', 5, 3)])['bench-press']).toMatchObject({ last: false, made: true })
    const end = results(three, [top(3, 'bench-press', 3, 1), top(3, 'squat', 0, 1)])
    expect(end).toMatchObject({ 'bench-press': { last: true, made: true }, squat: { last: true, made: false } })
    expect(end['deadlift']).toMatchObject({ last: true, made: undefined })
    // nSuns lifts are left to their weekly ★ sets.
    expect(cycleResults(NSUNS_4DAY, findScheme, three, three[2]!, [])).toEqual({})

    const out = proposals({ ...end, 'overhead-press': { last: false, made: true, missed: [], stalled: false } })
    expect(Object.values(out).map((p) => [p.exerciseId, p.reason, p.proposed])).toEqual([
      ['bench-press', 'cycle', 205],
      ['squat', 'cycleMissed', 300],
      ['overhead-press', 'midCycle', 100],
      ['deadlift', 'skipped', 400],
    ])
  })

  it('counts the whole cycle: a miss in the first week holds the TM, with the raise offered', () => {
    const end = results(three, [top(1, 'squat', 3, 5), top(2, 'squat', 6, 3), top(3, 'squat', 4, 1)])
    expect(end.squat).toMatchObject({ last: true, made: false, stalled: false })
    expect(end.squat!.missed).toEqual([{ week: '5s week', weight: 100, reps: 3, needed: 5 }])
    expect(proposals(end).squat).toMatchObject({ reason: 'cycleMissed', proposed: 300, raiseTo: 310 })
    expect(proposals(end).squat!.resetTo).toBeUndefined()
    // Partway through, it's already known.
    expect(proposals(results([week(1), week(2)], [top(1, 'squat', 3, 5), top(2, 'squat', 6, 3)])).squat).toMatchObject({
      reason: 'midCycle',
      missed: [{ reps: 3 }],
    })
  })

  it('offers a lower TM when two cycles running fall short, deloads between or not', () => {
    const six = [...three, week(4, { type: 'deload' }), week(5), week(6), week(7)]
    const sets = [top(2, 'squat', 1, 3, 300), top(7, 'squat', 0, 1, 300)]
    expect(proposals(results(six, sets)).squat).toMatchObject({ reason: 'cycleStall', proposed: 300, raiseTo: 310, resetTo: 270 })
    // Lowered since the first miss: it's had its reset, so this is a first miss again.
    expect(proposals(results(six, [top(2, 'squat', 1, 3, 330), top(7, 'squat', 0, 1, 300)])).squat!.reason).toBe('cycleMissed')
    // The cycle in between went fine.
    const nine = [...six, week(8), week(9), week(10)]
    const fine = [...sets.slice(0, 1), top(7, 'squat', 3, 1, 300), top(10, 'squat', 0, 1, 310)]
    expect(proposals(results(nine, fine)).squat!.reason).toBe('cycleMissed')
  })

  it('leaves out another scheme’s AMRAP off the same TM, and weeks from before lining up', () => {
    const other = { ...top(3, 'squat', 2, 5), schemeId: 'nsuns-t1-squat' }
    expect(results(three, [top(3, 'squat', 2, 1), other]).squat).toMatchObject({ made: true, missed: [] })
    const jumped = [week(1), week(2, { wave: 2 })]
    expect(results(jumped, [top(1, 'squat', 0, 5), top(2, 'squat', 2, 1)]).squat).toMatchObject({ last: true, made: true })
  })

  it('stalls bring up a deload, like nSuns ones', async () => {
    const db = freshDb()
    const id = await createProfile(
      { name: 'Stuck', color: '#000', program: { kind: 'preset', presetId: '531-bbb-4day' }, tms: TMS, ratingPreset: 'blank' },
      db,
    )
    let clock = 1_000
    for (let n = 1; n <= 6; n++) {
      for (const dayId of ['d3', 'd4']) await doWorkout(db, [{ profileId: id, dayId, top: 0 }], (clock += 1_000))
      const review = (await loadWeekReview(id, db, THEN))!
      const reasons = Object.fromEntries(review.proposals.map((p) => [p.exerciseId, p.reason]))
      if (n === 3) expect(reasons).toMatchObject({ 'bench-press': 'cycleMissed', squat: 'cycleMissed', deadlift: 'skipped' })
      if (n === 6) {
        expect(reasons).toMatchObject({ 'bench-press': 'cycleStall', squat: 'cycleStall' })
        expect(review.suggestion).toEqual({ type: 'deload', reason: '2 lifts have stalled.' })
      }
      await startWeeks([{ profileId: id, type: 'normal', tms: [] }], db, (clock += 1_000))
    }
  })

  it('takes each person’s own step for a finished cycle', async () => {
    const db = freshDb()
    const id = await createProfile(
      { name: 'Slow', color: '#000', program: { kind: 'preset', presetId: '531-bbb-4day' }, tms: TMS, ratingPreset: 'blank' },
      db,
    )
    await setCycleStep(id, 'bench-press', 2.5, db)
    await setCycleStep(id, 'squat', 10, db) // the usual: not kept as a change
    expect((await db.profiles.get(id))!.cycleSteps).toEqual({ 'bench-press': 2.5 })
    let clock = 1_000
    for (let n = 1; n <= 3; n++) {
      for (const dayId of ['d3', 'd4']) await doWorkout(db, [{ profileId: id, dayId }], (clock += 1_000))
      if (n < 3) await startWeeks([{ profileId: id, type: 'normal', tms: [] }], db, (clock += 1_000))
    }
    const review = (await loadWeekReview(id, db, THEN))!
    expect(Object.fromEntries(review.proposals.map((p) => [p.exerciseId, p.proposed]))).toMatchObject({ 'bench-press': 202.5, squat: 310 })
  })

  it('runs a whole cycle in the app: TMs hold for two weeks, then step up', async () => {
    const db = freshDb()
    const id = await createProfile(
      { name: 'Wave', color: '#000', program: { kind: 'preset', presetId: '531-bbb-4day' }, tms: TMS, ratingPreset: 'blank' },
      db,
    )
    let clock = 1_000
    for (let week = 1; week <= 3; week++) {
      for (const dayId of ['d1', 'd2', 'd3', 'd4']) await doWorkout(db, [{ profileId: id, dayId }], (clock += 1_000))
      const review = (await loadWeekReview(id, db, THEN))!
      const bench = review.proposals.find((p) => p.exerciseId === 'bench-press')!
      if (week < 3) {
        expect(bench.reason).toBe('midCycle')
      } else {
        expect(review.proposals.map((p) => [p.exerciseId, p.proposed - p.current])).toEqual(
          expect.arrayContaining([
            ['bench-press', 5],
            ['squat', 10],
            ['overhead-press', 5],
            ['deadlift', 10],
          ]),
        )
      }
      await startWeeks(
        [{ profileId: id, type: 'normal', tms: review.proposals.map((p) => ({ exerciseId: p.exerciseId, lb: p.proposed, reason: 'progression' })) }],
        db,
        (clock += 1_000),
      )
    }
  })
})
