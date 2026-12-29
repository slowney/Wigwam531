import { describe, expect, it } from 'vitest'
import { applyTrim, deleteSets, leaveOut, logSet, setFromPlan, setLighter, skipSet, swapExercise, undoTrim } from '../src/db/logging.ts'
import { addAccessory, addToSuperset } from '../src/db/accessories.ts'
import { discardSession, finishSession, startSession } from '../src/db/sessions.ts'
import { planDay } from '../src/db/plans.ts'
import { loadWeekReview } from '../src/db/weeks.ts'
import type { WigwamDb } from '../src/db/db.ts'
import { offerLighter } from '../src/engine/session.ts'
import { addLeader, freshDb, lifts, planFor, THEN } from './helpers.ts'

async function started(presetId = 'nsuns-4day-row') {
  const db = freshDb()
  const id = await addLeader(db, 'Lead', lifts(200, 300, 120, 400), 1, presetId)
  const sessionId = await startSession([{ profileId: id, dayId: 'd1' }], 'home', db, 1_000)
  const entry = async () => (await db.entries.where('sessionId').equals(sessionId).first())!
  const main = async () => (await planFor(db, id, (await entry()).id)).slots[0]!
  let clock = 2_000
  const log = async (index: number, reps: number) => {
    const slot = await main()
    const set = slot.sets[index]!
    return logSet(setFromPlan(await entry(), slot, index, set, { weight: set.weight!, reps }), undefined, db, ++clock)
  }
  const logged = async () => (await db.sets.toArray()).sort((a, b) => a.at - b.at)
  return { db, id, sessionId, entry, main, log, logged }
}

describe('after a missed set', () => {
  it('offers the rest of the lift 10% lighter, then another 10%', async () => {
    const { db, entry, main, log, logged } = await started()
    await log(0, 5)
    expect(offerLighter(await main(), await logged(), undefined)).toBeUndefined()
    await log(1, 1)
    const offer = offerLighter(await main(), await logged(), undefined)!
    expect(offer).toEqual({ from: 2, pct: 90 })

    const before = await main()
    await setLighter((await entry()).id, before.slotId, offer, db)
    const after = await main()
    // 95% of 200 is 190; 10% off that is 171, so 170.
    expect(before.sets[2]).toMatchObject({ weight: 190, progression: true, amrap: true })
    expect(after.sets[2]).toMatchObject({ weight: 170, progression: false, amrap: false, reps: 1 })
    expect(after.sets.slice(0, 2)).toEqual(before.sets.slice(0, 2))
    expect(after.sets.slice(3).every((s, i) => s.weight! < before.sets[i + 3]!.weight!)).toBe(true)
    // The backoff's last set is still as many as possible.
    expect(after.sets.at(-1)!.amrap).toBe(true)

    // Taken, so it isn't offered again until another one is missed.
    expect(offerLighter(after, await logged(), offer)).toBeUndefined()
    await log(2, 1)
    expect(offerLighter(await main(), await logged(), offer)).toBeUndefined()
    await log(3, 1)
    expect(offerLighter(await main(), await logged(), offer)).toEqual({ from: 4, pct: 80 })
  })

  it('never raises a TM from a set that came down', async () => {
    const { db, id, sessionId, entry, main, log } = await started()
    await log(0, 5)
    await log(1, 1)
    await setLighter((await entry()).id, (await main()).slotId, { from: 2, pct: 90 }, db)
    await log(2, 8)
    await finishSession(sessionId, db, 9_000)
    const review = (await loadWeekReview(id, db, THEN))!
    expect(review.proposals.find((p) => p.exerciseId === 'bench-press')).toMatchObject({ reason: 'skipped', proposed: 200 })
  })

  it('takes the plus off a 5/3/1 lift too, so its cycle is not called made', async () => {
    const { db, id, sessionId, entry, main, log } = await started('531-bbb-4day')
    await log(0, 2)
    await setLighter((await entry()).id, (await main()).slotId, { from: 1, pct: 90 }, db)
    expect((await main()).sets.map((s) => s.amrap)).toEqual([false, false, false])
    await log(1, 5)
    await log(2, 5)
    await finishSession(sessionId, db, 9_000)
    const lift = (await main()).exerciseId
    expect((await loadWeekReview(id, db, THEN))!.proposals.find((p) => p.exerciseId === lift)!.missed).toBeUndefined()
  })

  it('says nothing about rep ranges, or a last set', async () => {
    const { main, log, logged } = await started()
    const slot = await main()
    await log(slot.sets.length - 1, 1)
    expect(offerLighter(slot, await logged(), undefined)).toBeUndefined()
    const working = [{ index: 0, reps: 1, at: 1, prescribedReps: 8 }]
    expect(offerLighter({ ...slot, role: 'accessory', kind: 'range' }, working, undefined)).toBeUndefined()
    expect(offerLighter({ ...slot, maxOut: { target: 200 } }, working, undefined)).toBeUndefined()
  })

  it('goes with the lift when it is swapped', async () => {
    const { db, entry, main, log } = await started()
    const setId = (await log(0, 1))!
    const { slotId } = await main()
    await setLighter((await entry()).id, slotId, { from: 1, pct: 90 }, db)
    await deleteSets([setId], db)
    await swapExercise((await entry()).id, slotId, 'incline-bench-press', db)
    expect((await entry()).lighter).toEqual({})
  })
})

describe('short on time', () => {
  async function withAccessories(db: WigwamDb, entryId: string) {
    for (const e of ['db-curl', 'triceps-pushdown', 'face-pull']) await addAccessory(entryId, e, { forFollowers: false }, db)
    return (await db.entries.get(entryId))!.accessories.map((a) => a.id)
  }

  it('takes sets out and puts back only those', async () => {
    const { db, entry, main, log } = await started()
    const { id } = await entry()
    const [curl, pushdown, pull] = await withAccessories(db, id)
    const { slotId } = await main()
    await skipSet(id, pull!, 2, true, db)
    await log(0, 5)
    await applyTrim(id, { skips: { [slotId]: [0, 7, 8], [pull!]: [1, 2] }, supersets: [[curl!, pushdown!]] }, 40, db)
    // The logged set stays, and the one already skipped by hand isn't the trim's.
    expect(await entry()).toMatchObject({
      skips: { [slotId]: [7, 8], [pull!]: [1, 2] },
      supersets: [[curl, pushdown]],
      trim: { minutes: 40, skips: { [slotId]: [7, 8], [pull!]: [1] } },
    })
    await undoTrim(id, db)
    const back = await entry()
    expect(back.skips).toEqual({ [pull!]: [2] })
    expect(back.supersets).toEqual([])
    expect(back.trim).toBeUndefined()
  })

  it('leaves a lift alone that was then left out by hand, all of it that was left', async () => {
    const { db, entry, main, log } = await started()
    const { id } = await entry()
    const { slotId, sets } = await main()
    await applyTrim(id, { skips: { [slotId]: [7, 8], other: [1] }, supersets: [] }, 40, db)
    await log(0, 5)
    await leaveOut(id, slotId, sets.map((_, i) => i), db)
    const rest = sets.map((_, i) => i).slice(1)
    expect((await entry()).skips).toEqual({ [slotId]: rest, other: [1] })
    await undoTrim(id, db)
    expect((await entry()).skips).toEqual({ [slotId]: rest })
    await leaveOut(id, slotId, [], db)
    expect((await entry()).skips).toEqual({})
  })

  it('works a new time out from the whole workout', async () => {
    const { db, entry, main } = await started()
    const { id } = await entry()
    const { slotId } = await main()
    await applyTrim(id, { skips: { [slotId]: [6, 7, 8] }, supersets: [] }, 30, db)
    await applyTrim(id, { skips: { [slotId]: [8] }, supersets: [] }, 50, db)
    expect(await entry()).toMatchObject({ skips: { [slotId]: [8] }, trim: { minutes: 50 } })
  })

  it('leaves a superset that has been added to since', async () => {
    const { db, entry } = await started()
    const { id } = await entry()
    const [curl, pushdown, pull] = await withAccessories(db, id)
    await applyTrim(id, { skips: {}, supersets: [[curl!, pushdown!]] }, 40, db)
    await addToSuperset(id, curl!, pull!, db)
    await undoTrim(id, db)
    expect((await entry()).supersets).toEqual([[curl, pushdown, pull]])
  })

  it('carries over from a day planned ahead, and back', async () => {
    const db = freshDb()
    const id = await addLeader(db, 'Lead', lifts(200, 300, 120, 400))
    const planId = await planDay(id, 'd1', db, 1_000)
    await applyTrim(planId, { skips: { any: [1] }, supersets: [] }, 40, db)
    const sessionId = await startSession([{ profileId: id, dayId: 'd1' }], 'home', db, 2_000)
    expect((await db.entries.where('sessionId').equals(sessionId).first())!.trim?.minutes).toBe(40)
    await discardSession(sessionId, db)
    expect((await db.entries.get(planId))!.trim?.minutes).toBe(40)
  })
})
