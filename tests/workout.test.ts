import { liveQuery } from 'dexie'
import { describe, expect, it, vi } from 'vitest'
import { addAccessory, removeAccessory } from '../src/db/accessories.ts'
import { deleteSets, findRepeats, logSet, removeRepeats, restoreSet, setFromPlan, setRest } from '../src/db/logging.ts'
import { planDay } from '../src/db/plans.ts'
import { deleteSession, rateEntry, startSession } from '../src/db/sessions.ts'
import { loadPast, loadWorkout } from '../src/db/workout.ts'
import { addFollower, addLeader, doWorkout, freshDb, lifts, planFor } from './helpers.ts'

async function twoLifters() {
  const db = freshDb()
  const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
  const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
  const before = await doWorkout(
    db,
    [
      { profileId: lead, dayId: 'd1', star: 3 },
      { profileId: partner, dayId: 'd1', star: 2 },
    ],
    1_000,
  )
  const now = await startSession(
    [
      { profileId: lead, dayId: 'd2' },
      { profileId: partner, dayId: 'd2' },
    ],
    'home',
    db,
    1_000_000,
  )
  return { db, lead, partner, before, now }
}

describe('what the workout screen loads', () => {
  it("splits today's sets from everything before, losing none", async () => {
    const { db, lead, partner, now } = await twoLifters()
    const [ana, ben] = (await loadWorkout(undefined, db)).people
    expect([ana!.profile.id, ben!.profile.id]).toEqual([lead, partner])
    const plan = await planFor(db, lead, ana!.entry.id)
    await logSet(setFromPlan(ana!.entry, plan.slots[0]!, 0, plan.sets[0]!, { weight: 180, reps: 5 }), 120, db, 1_000_500)

    const workout = await loadWorkout(undefined, db)
    const past = await loadPast(now, db)
    expect(workout.people.map((p) => p.today.length)).toEqual([1, 0])
    for (const id of [lead, partner]) {
      const today = workout.people.find((p) => p.profile.id === id)!.today
      const all = await db.sets.where('profileId').equals(id).toArray()
      expect([...past.sets.get(id)!, ...today].map((s) => s.id).sort()).toEqual(all.map((s) => s.id).sort())
      expect(past.workouts.get(id)).toHaveLength(1)
    }
  })

  it('loads a plan with all of its history as the past, and other plans left out', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    await doWorkout(db, [{ profileId: lead, dayId: 'd1' }], 1_000)
    const planId = await planDay(lead, 'd2', db, 5_000)
    await planDay(lead, 'd3', db, 6_000)
    const { plan, session, people } = await loadWorkout(planId, db)
    expect([plan?.id, session, people.length]).toEqual([planId, undefined, 1])
    const past = await loadPast('', db)
    expect(past.sets.get(lead)).toHaveLength(await db.sets.count())
    expect(past.workouts.get(lead)).toHaveLength(1)
  })

  it("doesn't reload the past when a set is logged, only when the past changes", async () => {
    const { db, lead, before, now } = await twoLifters()
    let runs = 0
    let latest: Awaited<ReturnType<typeof loadPast>> | undefined
    const watching = liveQuery(() => loadPast(now, db)).subscribe((past) => {
      runs++
      latest = past
    })
    // Waits for the run itself, however busy the machine is, then a little longer for any extra one.
    const ranTimes = async (times: number) => {
      await vi.waitFor(() => expect(runs).toBeGreaterThanOrEqual(times), 5_000)
      await new Promise((done) => setTimeout(done, 60))
      expect(runs).toBe(times)
    }
    await ranTimes(1)

    const entry = (await loadWorkout(undefined, db)).people[0]!.entry
    const plan = await planFor(db, lead, entry.id)
    const id = (await logSet(setFromPlan(entry, plan.slots[0]!, 0, plan.sets[0]!, { weight: 180, reps: 5 }), 120, db))!
    await setRest(entry.id, undefined, undefined, db)
    await db.sets.update(id, { reps: 6 })
    await deleteSets([id], db)
    await ranTimes(1)

    await rateEntry((await db.entries.where('sessionId').equals(before).toArray())[0]!.id, 4, db)
    await ranTimes(2)
    await deleteSession(before, db)
    await ranTimes(3)
    expect(latest!.sets.size).toBe(0)
    watching.unsubscribe()
  })
})

describe('putting a deleted set back', () => {
  it('comes back exactly as it was', async () => {
    const { db, lead } = await twoLifters()
    const entry = (await loadWorkout(undefined, db)).people[0]!.entry
    const plan = await planFor(db, lead, entry.id)
    const values = { weight: 180, reps: 4, rpe: 9, note: 'slow' }
    const id = (await logSet(setFromPlan(entry, plan.slots[0]!, 2, plan.sets[2]!, values), 120, db, 77))!
    const row = (await db.sets.get(id))!
    await deleteSets([id], db)
    await restoreSet(row, db)
    expect(await db.sets.get(id)).toEqual(row)
  })

  it("won't make a second copy, or a set of an exercise that's gone", async () => {
    const { db, lead } = await twoLifters()
    const { entry } = (await loadWorkout(undefined, db)).people[0]!
    await addAccessory(entry.id, 'db-curl', { forFollowers: false }, db)
    const plan = await planFor(db, lead, entry.id)
    const [main, curl] = [plan.slots[0]!, plan.slots.at(-1)!]
    const mainId = (await logSet(setFromPlan(entry, main, 0, main.sets[0]!, { weight: 180, reps: 5 }), 0, db))!
    const curlId = (await logSet(setFromPlan(entry, curl, 0, curl.sets[0]!, { weight: 20, reps: 10 }), 0, db))!
    const [mainRow, curlRow] = [(await db.sets.get(mainId))!, (await db.sets.get(curlId))!]

    await deleteSets([mainId, curlId], db)
    await logSet(setFromPlan(entry, main, 0, main.sets[0]!, { weight: 180, reps: 5 }), 0, db)
    await expect(restoreSet(mainRow, db)).rejects.toThrow('logged again')
    await removeAccessory(entry.id, curl.slotId, db)
    await expect(restoreSet(curlRow, db)).rejects.toThrow("isn't in the workout")
    expect(await db.sets.where('entryId').equals(entry.id).count()).toBe(1)
  })
})

describe('clearing copies left by old double taps', () => {
  it('removes only the copies, and leaves nothing to find', async () => {
    const { db, before } = await twoLifters()
    const rows = await db.sets.where('sessionId').equals(before).toArray()
    const total = await db.sets.count()
    expect(await findRepeats(db)).toEqual([])
    // How an old double tap looks: the same row again, a moment later.
    await db.sets.bulkAdd(rows.slice(0, 3).map((s, i) => ({ ...s, id: `copy-${i}`, at: s.at + 300 })))
    await db.sets.add({ ...rows[3]!, id: 'edited', at: rows[3]!.at + 300, reps: rows[3]!.reps + 1 })

    expect((await findRepeats(db)).sort()).toEqual(['copy-0', 'copy-1', 'copy-2'])
    expect(await removeRepeats(db)).toBe(3)
    expect(await db.sets.count()).toBe(total + 1)
    expect(await db.sets.get('edited')).toBeDefined()
    expect(await removeRepeats(db)).toBe(0)
  })
})
