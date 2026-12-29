import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { DEFAULT_TARGETS } from '../src/data/targets.ts'
import { loadDemo } from '../src/db/demo.ts'
import { loadWeekToStart } from '../src/db/overview.ts'
import { loadReview, loadReviewBlocks } from '../src/db/review.ts'
import { startWeeks } from '../src/db/weeks.ts'
import { reviewBlocks, reviewCycle, type ReviewSet, type ReviewWeek } from '../src/engine/review.ts'
import { addLeader, doWorkout, freshDb, lifts, THEN } from './helpers.ts'

const DAY = 24 * 60 * 60 * 1000
const week = (number: number, extra: Partial<ReviewWeek> = {}): ReviewWeek => ({
  id: `w${number}`,
  number,
  type: 'normal',
  startedAt: number * 100,
  completedAt: number * 100 + 50,
  days: { d1: 'done', d2: 'done' },
  ...extra,
})
const numbers = (blocks: ReviewWeek[][]) => blocks.map((b) => b.map((w) => w.number))

describe('what there is to review', () => {
  it('is each whole 5/3/1 cycle, starting again after a deload', () => {
    const weeks = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => week(n, n === 4 ? { type: 'deload' } : {}))
    expect(numbers(reviewBlocks(weeks, 3))).toEqual([[1, 2, 3], [5, 6, 7]])
  })

  it('leaves out a cycle cut short, and takes one joined partway', () => {
    const cut = [1, 2, 3, 4, 5, 6].map((n) => week(n, n === 3 ? { type: 'deload' } : {}))
    expect(numbers(reviewBlocks(cut, 3))).toEqual([[4, 5, 6]])
    const joined = [week(1, { wave: 1 }), week(2), week(3), week(4), week(5)]
    expect(numbers(reviewBlocks(joined, 3))).toEqual([[1, 2], [3, 4, 5]])
  })

  it('is four normal weeks at a time otherwise, and never an unfinished one', () => {
    const weeks = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => week(n, n === 3 ? { type: 'deload' } : {}))
    expect(numbers(reviewBlocks(weeks, 0))).toEqual([[1, 2, 4, 5], [6, 7, 8, 9]])
    expect(numbers(reviewBlocks([...weeks.slice(0, 8), week(9, { completedAt: undefined })], 0))).toEqual([[1, 2, 4, 5]])
  })
})

describe('how it went', () => {
  let id = 0
  const set = (w: number, exerciseId: string, weight: number, reps: number, extra: Partial<ReviewSet> = {}): ReviewSet => ({
    id: String(++id),
    exerciseId,
    sessionId: `s${w}`,
    weekId: `w${w}`,
    weight,
    reps,
    prescribedReps: 1,
    amrap: true,
    warmup: false,
    at: w * 100 + 10,
    ...extra,
  })
  const base = {
    before: [week(1), week(2)],
    block: [week(3), week(4)],
    cycle: false,
    lifts: ['squat', 'bench-press', 'deadlift', 'overhead-press'],
    tmHistory: [
      { exerciseId: 'squat', lb: 300, at: 1 },
      { exerciseId: 'squat', lb: 310, at: 500 },
      { exerciseId: 'bench-press', lb: 200, at: 1 },
      { exerciseId: 'deadlift', lb: 400, at: 1 },
      { exerciseId: 'deadlift', lb: 405, at: 350 },
    ],
    nextStartedAt: 500,
    ratings: [],
    targets: Object.fromEntries(Object.keys(DEFAULT_TARGETS).map((m) => [m, 0])) as typeof DEFAULT_TARGETS,
    lookup: findExercise,
    load: (s: { weight: number }) => s.weight,
  }
  const sets = [
    set(1, 'squat', 300, 1), set(4, 'squat', 320, 1),
    set(1, 'bench-press', 200, 1), set(4, 'bench-press', 201, 1), set(4, 'bench-press', 200, 0),
    set(1, 'deadlift', 420, 1), set(4, 'deadlift', 400, 1),
  ]

  it('compares each lift with the stretch before', () => {
    const { lifts } = reviewCycle({ ...base, sets })
    expect(lifts.map((l) => [l.exerciseId, l.verdict, l.tmFrom, l.tmTo, l.missed])).toEqual([
      ['squat', 'up', 300, 310, 0],
      ['bench-press', 'stalled', 200, 200, 1],
      ['deadlift', 'down', 400, 405, 0],
      ['overhead-press', 'skipped', undefined, undefined, 0],
    ])
  })

  it('suggests a reset only for a lift stuck on both counts', () => {
    expect(reviewCycle({ ...base, sets }).changes).toEqual([{ kind: 'reset', exerciseId: 'bench-press', tm: 180 }])
    // Already brought down: dealt with.
    const lowered = [...base.tmHistory, { exerciseId: 'bench-press', lb: 180, at: 400 }]
    expect(reviewCycle({ ...base, sets, tmHistory: lowered }).changes).toEqual([])
  })

  it('waits for a second cycle without a raise before calling it a stall, as Start Week does', () => {
    const bench = (tmHistory = base.tmHistory) =>
      reviewCycle({ ...base, cycle: true, sets, tmHistory }).lifts.find((l) => l.exerciseId === 'bench-press')!.verdict
    expect(bench()).toBe('stalled') // 200 going into the last cycle too
    expect(bench([{ exerciseId: 'bench-press', lb: 195, at: 1 }, { exerciseId: 'bench-press', lb: 200, at: 250 }])).toBe('level')
    expect(reviewCycle({ ...base, cycle: true, sets, before: undefined }).changes).toEqual([])
  })

  it('uses what Start Week will suggest while the TM has not moved yet', () => {
    const { lifts } = reviewCycle({ ...base, sets, nextStartedAt: undefined, proposed: { 'bench-press': 205 } })
    expect(lifts[1]).toMatchObject({ tmFrom: 200, tmTo: 205, verdict: 'level' })
  })

  it('has nothing to compare the first one with', () => {
    const { lifts, tonnageChange } = reviewCycle({ ...base, before: undefined, sets })
    expect(lifts[0]!.verdict).toBe('new')
    expect(tonnageChange).toBeUndefined()
  })

  it('notices skipped days, neglected muscles and poor ratings', () => {
    const block = [week(3, { days: { d1: 'done', d2: 'skipped' } }), week(4, { days: { d1: 'done', d2: 'skipped' } })]
    const review = reviewCycle({
      ...base,
      block,
      sets: [],
      lifts: [],
      targets: { ...base.targets, hamstrings: 8 },
      ratings: [{ weekId: 'w3', rating: 2 }, { weekId: 'w4', rating: 2 }, { weekId: 'w1', rating: 5 }],
    })
    expect(review).toMatchObject({ daysDone: 2, daysPlanned: 4, rating: 2 })
    expect(review.changes).toEqual([
      { kind: 'days', done: 2, planned: 4 },
      { kind: 'muscles', muscles: ['hamstrings'] },
      { kind: 'ratings', average: 2 },
    ])
  })

  it('counts weight moved week for week', () => {
    const review = reviewCycle({ ...base, block: [week(4)], before: [week(1), week(2)], sets: [set(1, 'squat', 100, 2), set(4, 'squat', 100, 2)], lifts: [] })
    expect(review.tonnageChange).toBe(1)
  })
})

describe('reading it from the phone', () => {
  it('is ready at Start Week when a cycle has just ended', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 300, 120, 400), 1, '531-bbb-4day')
    for (let w = 0; w < 3; w++) {
      if (w) await startWeeks([{ profileId: lead, type: 'normal', tms: [] }], db, w * 7 * DAY)
      expect(await loadReview(lead, 0, db, THEN)).toBeUndefined()
      expect((await loadWeekToStart(lead, db, THEN))?.reviewReady ?? false).toBe(false)
      for (const [i, dayId] of ['d1', 'd2', 'd3', 'd4'].entries()) {
        await doWorkout(db, [{ profileId: lead, dayId, top: 6 }], (w * 7 + i + 0.5) * DAY)
      }
    }
    expect((await loadWeekToStart(lead, db, THEN))!.reviewReady).toBe(true)
    const page = (await loadReview(lead, 0, db, THEN))!
    expect(page).toMatchObject({ cycle: true, pending: true, count: 1, review: { daysDone: 12, daysPlanned: 12, weeks: { from: 1, to: 3 } } })
    expect(page.review.lifts.map((l) => [l.exerciseId, l.tmFrom, l.tmTo]).sort()).toEqual([
      ['bench-press', 200, 205],
      ['deadlift', 400, 410],
      ['overhead-press', 120, 125],
      ['squat', 300, 310],
    ])
    // Once the next week starts, it's the TM that was actually set.
    await startWeeks([{ profileId: lead, type: 'normal', tms: [{ exerciseId: 'squat', lb: 305, reason: 'manual' }] }], db, 30 * DAY)
    const after = (await loadReview(lead, 0, db, THEN))!
    expect(after.pending).toBe(false)
    expect(after.review.lifts.find((l) => l.exerciseId === 'squat')).toMatchObject({ tmFrom: 300, tmTo: 305 })
    expect(after.review.lifts.find((l) => l.exerciseId === 'deadlift')).toMatchObject({ tmFrom: 400, tmTo: 400 })
  })

  it('steps back through six months', async () => {
    const db = freshDb()
    const id = await loadDemo(db, Date.UTC(2026, 9, 24))
    expect((await loadReviewBlocks(id, db)).map((b) => b.length)).toEqual([4, 4, 4, 4, 4, 4])
    const latest = (await loadReview(id, 0, db, THEN))!
    expect(latest).toMatchObject({ count: 6, cycle: false, pending: false, review: { weeks: { from: 21, to: 24 }, daysDone: 16 } })
    expect(latest.conditioning.sessions).toBeGreaterThan(0)
    expect((await loadReview(id, 5, db, THEN))!.review.weeks).toMatchObject({ from: 1, to: 4 })
    expect(await loadReview(id, 6, db, THEN)).toBeUndefined()
  })
})
