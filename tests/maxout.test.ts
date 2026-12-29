import { describe, expect, it } from 'vitest'
import { findScheme } from '../src/data/schemes.ts'
import { logSet, setFromPlan, setMaxOut, swapExercise } from '../src/db/logging.ts'
import { finishSession, startSession } from '../src/db/sessions.ts'
import { currentWeek, endWeek, loadWeekReview, startWeeks } from '../src/db/weeks.ts'
import { bestRecentE1rm, drivesTm, maxOutSets, maxResults, maxTarget } from '../src/engine/maxout.ts'
import { beatPrescription } from '../src/engine/session.ts'
import { addLeader, doWorkout, freshDb, lifts, planFor, THEN } from './helpers.ts'

const DAY = 86_400_000

describe('a 1RM day’s sets', () => {
  it('build up from half the target to three attempts, the last at the target', () => {
    const sets = maxOutSets(300, 45)
    expect(sets.map((s) => `${s.weight}×${s.reps}`)).toEqual([
      '150×5',
      '210×2',
      '255×1',
      '275×1', // 92% = 276
      '290×1', // 97% = 291
      '300×1',
    ])
    expect(sets.filter((s) => s.maxOut === 'attempt')).toHaveLength(3)
  })

  it('aim at the goal, else the best recent e1RM, else the TM’s 1RM', () => {
    expect(maxTarget(365, 330, 270)).toBe(365)
    expect(maxTarget(undefined, 331.6, 270)).toBe(330)
    expect(maxTarget(undefined, undefined, 270)).toBe(300)
    expect(maxTarget(undefined, undefined, undefined)).toBeUndefined()
  })

  it('take the best e1RM from the 12 weeks up to the lift’s latest set, deloads left out', () => {
    const set = (weight: number, reps: number, at: number, weekId = 'w') => ({
      exerciseId: 'squat',
      weight,
      reps,
      warmup: false,
      at: at * DAY,
      weekId,
    })
    const history = [set(300, 5, 0), set(280, 3, 100), set(250, 5, 120), set(400, 1, 119, 'deload')]
    // 300×5 (350) is more than 12 weeks before day 120; 280×3 is 308.
    expect(bestRecentE1rm(history, 'squat', new Set(['deload']))).toBeCloseTo(308)
    expect(bestRecentE1rm(history, 'bench-press')).toBeUndefined()
  })

  it('only come from the TM-driving lift', () => {
    expect(drivesTm(findScheme('nsuns-t1-bench'))).toBe(true)
    expect(drivesTm(findScheme('nsuns-t2-ohp'))).toBe(false)
    expect(drivesTm(findScheme('range-4x6-8'))).toBe(false)
  })

  it('count a made attempt as beating its prescription, a missed one not', () => {
    expect(beatPrescription({ reps: 1, prescribedReps: 1, amrap: false, maxOut: 'attempt' })).toBe(true)
    expect(beatPrescription({ reps: 0, prescribedReps: 1, amrap: false, maxOut: 'attempt' })).toBe(false)
    expect(beatPrescription({ reps: 1, prescribedReps: 1, amrap: false, maxOut: 'build' })).toBe(false)
  })

  it('report the heaviest single made, by TM', () => {
    const s = (weight: number, reps: number, maxOut?: 'build' | 'attempt') => ({
      tmExerciseId: 'squat',
      weight,
      reps,
      warmup: false,
      ...(maxOut ? { maxOut } : {}),
    })
    expect(maxResults([s(270, 1, 'build'), s(290, 1, 'attempt'), s(300, 0, 'attempt'), s(320, 3)])).toEqual({ squat: 290 })
  })
})

describe('making a day a 1RM day', () => {
  it('swaps the T1’s sets for the build-up, for today only, and only before it’s started', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const sessionId = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, DAY)
    const entry = (await db.entries.where('sessionId').equals(sessionId).first())!

    await expect(setMaxOut(entry.id, 'd1-t2', {}, db)).rejects.toThrow('T1')
    await setMaxOut(entry.id, 'd1-t1', {}, db)
    let plan = await planFor(db, lead, entry.id)
    const bench = plan.slots.find((s) => s.slotId === 'd1-t1')!
    // No history: the TM's 1RM, 200 / 0.9 = 222 → 220.
    expect(bench.maxOut).toMatchObject({ target: 220 })
    expect(bench.sets.at(-1)).toMatchObject({ weight: 220, reps: 1, maxOut: 'attempt' })
    expect(plan.slots.find((s) => s.slotId === 'd1-t2')!.maxOut).toBeUndefined()

    await setMaxOut(entry.id, 'd1-t1', { goal: 250 }, db)
    plan = await planFor(db, lead, entry.id)
    expect(plan.slots.find((s) => s.slotId === 'd1-t1')!.sets.at(-1)?.weight).toBe(250)

    const first = plan.slots.find((s) => s.slotId === 'd1-t1')!
    await logSet(setFromPlan(entry, first, 0, first.sets[0]!, { weight: 125, reps: 5 }), undefined, db, 2 * DAY)
    await expect(setMaxOut(entry.id, 'd1-t1', undefined, db)).rejects.toThrow('already logged')
    // The goal can still move once it's under way.
    await setMaxOut(entry.id, 'd1-t1', { goal: 245 }, db)
  })

  it('isn’t for a deload or TM-test week', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 3 }], DAY)
    await endWeek((await currentWeek(lead, db))!.id, db, 2 * DAY)
    await startWeeks([{ profileId: lead, type: 'deload', tms: [] }], db, 3 * DAY)
    const sessionId = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, 4 * DAY)
    const entry = (await db.entries.where('sessionId').equals(sessionId).first())!
    await expect(setMaxOut(entry.id, 'd1-t1', {}, db)).rejects.toThrow('normal week')
  })

  it('stays one when the lift is swapped, but the goal was for the other lift', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const sessionId = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, DAY)
    const entry = (await db.entries.where('sessionId').equals(sessionId).first())!
    await setMaxOut(entry.id, 'd1-t1', { goal: 245 }, db)
    await swapExercise(entry.id, 'd1-t1', 'overhead-press', db)
    expect((await db.entries.get(entry.id))!.maxOut).toEqual({ 'd1-t1': {} })
    const press = (await planFor(db, lead, entry.id)).slots[0]!
    expect([press.exerciseId, press.sets.at(-1)!.weight]).toEqual(['overhead-press', 135]) // 120 is 90% of it
  })

  it('only brings the TM down at Start Week', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const sessionId = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, DAY)
    const entry = (await db.entries.where('sessionId').equals(sessionId).first())!
    await setMaxOut(entry.id, 'd1-t1', { goal: 220 }, db)
    const bench = (await planFor(db, lead, entry.id)).slots.find((s) => s.slotId === 'd1-t1')!
    let at = 2 * DAY
    for (const [index, set] of bench.sets.entries()) {
      // Made everything up to 200, then missed 215 and 220.
      const reps = set.weight! <= 200 ? set.reps : 0
      await logSet(setFromPlan(entry, bench, index, set, { weight: set.weight!, reps }), undefined, db, ++at)
    }
    await finishSession(sessionId, db, ++at)
    await endWeek((await currentWeek(lead, db))!.id, db, 3 * DAY)
    const review = (await loadWeekReview(lead, db, THEN))!
    // 90% of 200.
    expect(review.proposals.find((p) => p.exerciseId === 'bench-press')).toMatchObject({
      current: 200,
      proposed: 180,
      reason: 'maxTestLowered',
      max: 200,
    })
  })
})
