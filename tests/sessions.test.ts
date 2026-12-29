import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db/db.ts'
import { addAccessory, fillAccessories, removeAccessory } from '../src/db/accessories.ts'
import {
  deleteSets,
  logSet,
  logWarmups,
  setFromPlan,
  setRest,
  setSlotWeight,
  skipSet,
  swapExercise,
  undoSet,
} from '../src/db/logging.ts'
import { editProgram } from '../src/db/programs.ts'
import {
  activeSession,
  deleteSession,
  discardSession,
  finishSession,
  rateEntry,
  reopenSession,
  skipEntry,
  startSession,
} from '../src/db/sessions.ts'
import { setActiveProfile, setCollapsed } from '../src/db/screen.ts'
import { loadWorkout } from '../src/db/workout.ts'
import { endWeek, ensureFirstWeek, loadWeekOverview, setDayStatus, skipDay } from '../src/db/weeks.ts'
import type { MainSlot } from '../src/engine/program.ts'
import { removeMainSlot, updateMainSlot } from '../src/engine/programEdit.ts'
import { dayProgress, nextSet } from '../src/engine/session.ts'
import { addFollower, addLeader, doWorkout, freshDb, lifts, planFor } from './helpers.ts'

async function entryOf(db: ReturnType<typeof freshDb>, sessionId: string, profileId: string) {
  return (await db.entries.where('sessionId').equals(sessionId).toArray()).find((e) => e.profileId === profileId)!
}

describe('starting a workout', () => {
  it('creates an entry per person, starting Week 1 for anyone new', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
    const id = await startSession(
      [
        { profileId: lead, dayId: 'd1' },
        { profileId: partner, dayId: 'd2' },
      ],
      'home',
      db,
      100,
    )
    expect(await activeSession(db)).toMatchObject({ id, activeProfileId: lead, rotate: true, participants: [lead, partner] })
    expect((await entryOf(db, id, partner)).dayId).toBe('d2')
    expect(await db.weeks.count()).toBe(2)
  })

  it('only allows one workout at a time', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    await expect(startSession([{ profileId: lead, dayId: 'd2' }], 'home', db)).rejects.toThrow('already going')
  })

  it("refuses a day that's done, or a week that's finished", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const week = await ensureFirstWeek(lead, db)
    await setDayStatus(week.id, 'd1', 'done', db)
    await expect(startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)).rejects.toThrow('already done')
    await endWeek(week.id, db)
    await expect(startSession([{ profileId: lead, dayId: 'd2' }], 'home', db)).rejects.toThrow('Start the next week')
  })
})

describe('logging', () => {
  it('saves the set and that person\'s rest together', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const id = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, id, lead)
    const { slots } = await planFor(db, lead, entry.id)
    const bench = slots[0]!

    const setId = await logSet(setFromPlan(entry, bench, 0, bench.sets[0]!, { weight: 170, reps: 5 }), 120, db, 1000)
    expect(await db.sets.get(setId!)).toMatchObject({
      exerciseId: 'bench-press',
      schemeId: 'nsuns-t1-bench', // what a build-up counts its weeks by
      prescribedWeight: 170,
      pct: 75,
      tm: 225,
      tmExerciseId: 'bench-press',
      weight: 170,
      reps: 5,
      at: 1000,
    })
    expect(await db.entries.get(entry.id)).toMatchObject({ restEndsAt: 121_000, restSeconds: 120 })
    await setRest(entry.id, undefined, undefined, db)
    expect((await db.entries.get(entry.id))?.restEndsAt).toBeUndefined()
  })

  it('saves a set once, however many times the button is tapped', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const id = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, id, lead)
    const { slots } = await planFor(db, lead, entry.id)
    const bench = slots[0]!
    const set = (index: number, reps = 5) =>
      setFromPlan(entry, bench, index, bench.sets[index]!, { weight: 170, reps })

    // Both taps land before the first has saved.
    const ids = await Promise.all([logSet(set(0), 120, db, 1000), logSet(set(0, 3), 120, db, 1200)])
    expect(ids.filter((x) => x !== undefined)).toHaveLength(1)
    expect((await db.sets.toArray()).map((s) => [s.index, s.reps])).toEqual([[0, 5]])
    // The second tap doesn't restart the rest either.
    expect((await db.entries.get(entry.id))?.restEndsAt).toBe(121_000)

    // The next set, another lift's first set, and this one again after an undo are all new.
    expect(await logSet(set(1), 120, db)).toBeDefined()
    expect(await logSet(setFromPlan(entry, slots[1]!, 0, slots[1]!.sets[0]!, { weight: 95, reps: 6 }), 120, db)).toBeDefined()
    await deleteSets([ids[0]!], db)
    expect(await logSet(set(0), 120, db)).toBeDefined()
    expect(await db.sets.count()).toBe(3)
  })

  it('saves warm-ups once, and apart from the working sets', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const id = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, id, lead)
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    const warmups = bench.warmups.map((w, i) => setFromPlan(entry, bench, i, w, { weight: w.weight!, reps: w.reps }, true))
    await Promise.all([logWarmups(warmups, db), logWarmups(warmups, db)])
    expect(await db.sets.count()).toBe(warmups.length)
    // Working set 1 shares its number with warm-up 1, but isn't it.
    expect(await logSet(setFromPlan(entry, bench, 0, bench.sets[0]!, { weight: 170, reps: 5 }), 120, db)).toBeDefined()
  })

  it('logs all of a lift\'s warm-ups in one go, in order', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const id = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, id, lead)
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    await logWarmups(
      bench.warmups.map((w, i) => setFromPlan(entry, bench, i, w, { weight: w.weight!, reps: w.reps }, true)),
      db,
      500,
    )
    const logged = await db.sets.where('entryId').equals(entry.id).sortBy('at')
    expect(logged.map((s) => [s.weight, s.warmup])).toEqual([
      [45, true],
      [90, true],
      [115, true],
      [135, true],
    ])
  })
})

describe('filling the open slots', () => {
  it('adds each once, however often it is tapped', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const sessionId = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const { id } = await entryOf(db, sessionId, lead)
    const picked = async () => (await db.entries.get(id))!.accessories.map((a) => a.exerciseId)
    await addAccessory(id, 'face-pull', { forFollowers: false }, db)
    const fill = () => fillAccessories(id, ['db-row', 'hammer-curl'], 1, { forFollowers: false }, db)
    await Promise.all([fill(), fill()])
    expect(await picked()).toEqual(['face-pull', 'db-row', 'hammer-curl'])
    await fill()
    expect(await picked()).toHaveLength(3)
  })
})

describe('today-only changes', () => {
  it('shares an accessory with followers in the session, once', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
    const other = await addLeader(db, 'Solo', lifts(205, 245, 115, 295))
    const id = await startSession(
      [lead, partner, other].map((profileId) => ({ profileId, dayId: 'd1' })),
      'home',
      db,
    )
    await addAccessory((await entryOf(db, id, lead)).id, 'db-row', { forFollowers: true }, db)
    await addAccessory((await entryOf(db, id, lead)).id, 'db-row', { forFollowers: true }, db)

    expect((await entryOf(db, id, lead)).accessories.map((a) => a.exerciseId)).toEqual(['db-row', 'db-row'])
    expect((await entryOf(db, id, partner)).accessories).toMatchObject([{ exerciseId: 'db-row', sets: 3, reps: [6, 10] }])
    expect((await entryOf(db, id, other)).accessories).toEqual([])
  })

  it("won't swap or remove something once its sets are logged", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const id = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, id, lead)
    await addAccessory(entry.id, 'db-curl', { forFollowers: false }, db)
    await swapExercise(entry.id, 'd1-t2', 'landmine-press', db)
    expect((await db.entries.get(entry.id))?.swaps).toEqual({ 'd1-t2': 'landmine-press' })

    const { slots } = await planFor(db, lead, entry.id)
    const curl = slots.find((s) => s.role === 'accessory')!
    await logSet(setFromPlan(entry, slots[0]!, 0, slots[0]!.sets[0]!, { weight: 170, reps: 5 }), undefined, db)
    await logSet(setFromPlan(entry, curl, 0, curl.sets[0]!, { weight: 30, reps: 12 }), undefined, db)

    await expect(swapExercise(entry.id, 'd1-t1', 'db-bench-press', db)).rejects.toThrow('already logged')
    await expect(removeAccessory(entry.id, curl.slotId, db)).rejects.toThrow('already logged')
    await swapExercise(entry.id, 'd1-t2', undefined, db)
    expect((await db.entries.get(entry.id))?.swaps).toEqual({})
  })
})

describe('folding and rating', () => {
  it('remembers exercises folded by hand and the workout rating', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const id = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, id, lead)

    await setCollapsed(entry.id, 'd1-t1', true, db)
    await setCollapsed(entry.id, 'd1-t2', false, db)
    await rateEntry(entry.id, 4, db)
    const person = (await loadWorkout(undefined, db)).people[0]!
    expect(person.folded).toEqual({ 'd1-t1': true, 'd1-t2': false })
    expect(person.entry.rating).toBe(4)

    await rateEntry(entry.id, undefined, db)
    expect((await db.entries.get(entry.id))?.rating).toBeUndefined()
  })

  it('carries on from a workout started before that was kept apart', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
    const id = await startSession([lead, partner].map((profileId) => ({ profileId, dayId: 'd1' })), 'home', db)
    await db.sessions.update(id, { activeProfileId: partner, rotate: false })
    const entry = await entryOf(db, id, lead)
    await db.entries.update(entry.id, { collapsed: { 'd1-t1': true } })

    const before = await loadWorkout(undefined, db)
    expect(before).toMatchObject({ activeProfileId: partner, rotate: false })
    expect(before.people[0]!.folded).toEqual({ 'd1-t1': true })
    await setCollapsed(entry.id, 'd1-t1', false, db)
    await setActiveProfile(id, lead, db)
    const after = await loadWorkout(undefined, db)
    expect(after).toMatchObject({ activeProfileId: lead, rotate: false })
    expect(after.people[0]!.folded).toEqual({ 'd1-t1': false })
  })

  it('forgets workouts that are over', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const first = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    await setCollapsed((await entryOf(db, first, lead)).id, 'd1-t1', true, db)
    await finishSession(first, db)
    const second = await entryOf(db, await startSession([{ profileId: lead, dayId: 'd2' }], 'home', db), lead)
    await setCollapsed(second.id, 'd2-t1', true, db)
    expect((await db.settings.get('workoutScreen'))?.value).toMatchObject({ folded: { [second.id]: { 'd2-t1': true } } })
    expect(Object.keys(((await db.settings.get('workoutScreen'))!.value as { folded: object }).folded)).toHaveLength(1)
  })
})

describe('finishing', () => {
  it("marks each person's day done, unless they logged nothing", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
    const id = await startSession(
      [lead, partner].map((profileId) => ({ profileId, dayId: 'd1' })),
      'home',
      db,
    )
    const entry = await entryOf(db, id, lead)
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    await logSet(setFromPlan(entry, bench, 0, bench.sets[0]!, { weight: 170, reps: 5 }), 120, db)

    await finishSession(id, db, 5000)
    expect(await db.sessions.get(id)).toMatchObject({ status: 'done', endedAt: 5000 })
    expect(await entryOf(db, id, lead)).toMatchObject({ status: 'done' })
    expect((await entryOf(db, id, lead)).restEndsAt).toBeUndefined()
    expect(await entryOf(db, id, partner)).toMatchObject({ status: 'empty' })
    const weeks = await db.weeks.toArray()
    expect(weeks.find((w) => w.profileId === lead)?.days).toEqual({ d1: 'done' })
    expect(weeks.find((w) => w.profileId === partner)?.days).toEqual({})
    expect(await activeSession(db)).toBeUndefined()
  })

  it('can throw away a workout started by mistake, but not one with sets in it', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const id = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, id, lead)
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    const setId = await logSet(setFromPlan(entry, bench, 0, bench.sets[0]!, { weight: 170, reps: 5 }), undefined, db)
    await expect(discardSession(id, db)).rejects.toThrow('Finish it instead')
    await db.sets.delete(setId!)
    await discardSession(id, db)
    expect(await db.sessions.count()).toBe(0)
    expect(await db.entries.count()).toBe(0)
  })
})

describe('the app being killed mid-workout', () => {
  it('reopens on the same tab, with the same sets and rest countdown', async () => {
    const name = `test-kill-${crypto.randomUUID()}`
    const db = openDb(name)
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
    const id = await startSession(
      [lead, partner].map((profileId) => ({ profileId, dayId: 'd1' })),
      'home',
      db,
      0,
    )
    const entry = await entryOf(db, id, lead)
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    await logSet(setFromPlan(entry, bench, 0, bench.sets[0]!, { weight: 170, reps: 5 }), 120, db, 1000)
    await setActiveProfile(id, partner, db)
    db.close()

    const reopened = openDb(name)
    expect((await activeSession(reopened))?.id).toBe(id)
    expect((await loadWorkout(undefined, reopened)).activeProfileId).toBe(partner)
    expect(await reopened.entries.get(entry.id)).toMatchObject({ restEndsAt: 121_000 })
    expect(await reopened.sets.where('sessionId').equals(id).count()).toBe(1)
    reopened.close()
  })
})

describe('fixing a finished workout', () => {
  it('deleting one puts its days back to to-do and leaves every other workout alone', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
    const dummy = await doWorkout(db, [{ profileId: lead, dayId: 'd1', startWeight: 135 }, { profileId: partner, dayId: 'd1', startWeight: 95 }], 1_000)
    const real = await doWorkout(db, [{ profileId: lead, dayId: 'd2' }], 5_000)
    const kept = await db.sets.where('sessionId').equals(real).count()

    await deleteSession(dummy, db)
    expect(await db.sessions.get(dummy)).toBeUndefined()
    expect(await db.entries.where('sessionId').equals(dummy).count()).toBe(0)
    expect(await db.sets.where('sessionId').equals(dummy).count()).toBe(0)
    expect(await db.sets.where('sessionId').equals(real).count()).toBe(kept)
    expect((await loadWeekOverview(lead, db)).week?.days).toEqual({ d2: 'done' })
    expect((await loadWeekOverview(partner, db)).week?.days).toEqual({})
    // Day 1 can be done for real now.
    await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
  })

  it('deleting one from a week that has ended leaves its days skipped', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await doWorkout(db, [{ profileId: lead, dayId: 'd1', startWeight: 135 }], 1_000)
    const week = (await loadWeekOverview(lead, db)).week!
    await endWeek(week.id, db)
    await deleteSession(session, db)
    expect((await db.weeks.get(week.id))?.days.d1).toBe('skipped')
  })

  it("won't delete one that's still going", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    await expect(deleteSession(session, db)).rejects.toThrow('still going')
  })

  it('a reopened workout carries on and finishes again correctly', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await doWorkout(db, [{ profileId: lead, dayId: 'd1', startWeight: 135 }], 1_000)
    const logged = await db.sets.where('sessionId').equals(session).count()

    await reopenSession(session, db)
    expect((await activeSession(db))?.id).toBe(session)
    expect((await entryOf(db, session, lead)).status).toBe('active')
    expect((await loadWeekOverview(lead, db)).week?.days).toEqual({})
    expect(await db.sets.where('sessionId').equals(session).count()).toBe(logged)

    await finishSession(session, db, 9_000)
    expect((await db.sessions.get(session))?.status).toBe('done')
    expect((await entryOf(db, session, lead)).status).toBe('done')
    expect((await loadWeekOverview(lead, db)).week?.days).toEqual({ d1: 'done' })
  })

  it("can't reopen one whose lift has changed in the program since, but can if it was only swapped that day", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await doWorkout(db, [{ profileId: lead, dayId: 'd1', startWeight: 135 }], 1_000)
    const before = (await db.programs.get(lead))!.program!
    const change = (fields: Partial<MainSlot>) => editProgram(lead, () => updateMainSlot(before, 'd1-t2', fields), db)
    for (const fields of [{ exerciseId: 'landmine-press', tmExerciseId: 'overhead-press' }, { schemeId: 'range-3x8-12' }]) {
      await change(fields)
      await expect(reopenSession(session, db)).rejects.toThrow('has changed')
      expect((await db.sessions.get(session))!.status).toBe('done')
    }
    await editProgram(lead, () => removeMainSlot(before, 'd1-t2'), db)
    await expect(reopenSession(session, db)).rejects.toThrow('has changed')
    // Another day's lift is nothing to do with it.
    await editProgram(lead, () => removeMainSlot(before, 'd2-t2'), db)
    await reopenSession(session, db)
    await finishSession(session, db)

    const swapped = await startSession([{ profileId: lead, dayId: 'd3' }], 'home', db, 9_000)
    const entry = await entryOf(db, swapped, lead)
    await swapExercise(entry.id, 'd3-t2', 'db-incline-press', db)
    const slot = (await planFor(db, lead, entry.id)).slots.find((s) => s.slotId === 'd3-t2')!
    await logSet(setFromPlan(entry, slot, 0, slot.sets[0]!, { weight: 40, reps: 8 }), undefined, db)
    await finishSession(swapped, db)
    await reopenSession(swapped, db)
    expect((await activeSession(db))?.id).toBe(swapped)
  })

  it("can't reopen one while another workout is going, or once the week has ended", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const first = await doWorkout(db, [{ profileId: lead, dayId: 'd1', startWeight: 135 }], 1_000)
    const going = await startSession([{ profileId: lead, dayId: 'd2' }], 'home', db, 2_000)
    await expect(reopenSession(first, db)).rejects.toThrow('already going')
    await discardSession(going, db)
    await endWeek((await loadWeekOverview(lead, db)).week!.id, db)
    await expect(reopenSession(first, db)).rejects.toThrow('week has ended')
  })
})

describe('a failed set', () => {
  it('logs short, counts as done, and the day still finishes', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, session, lead)
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    const triple = bench.sets.findIndex((s) => s.reps === 3 && !s.amrap)
    const id = await logSet(setFromPlan(entry, bench, triple, bench.sets[triple]!, { weight: 190, reps: 2 }), undefined, db)
    expect(await db.sets.get(id!)).toMatchObject({ reps: 2, prescribedReps: 3 })
    await finishSession(session, db)
    expect((await loadWeekOverview(lead, db)).week?.days).toEqual({ d1: 'done' })
  })
})

describe('nudging a weight', () => {
  it("is saved with the workout, and cleared once a set is logged at it", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, session, lead)
    await addAccessory(entry.id, 'db-row', { forFollowers: false }, db)
    const pick = (await db.entries.get(entry.id))!.accessories[0]!
    await setSlotWeight(entry.id, pick.id, 55, db)
    expect((await db.entries.get(entry.id))?.weights).toEqual({ [pick.id]: 55 })
    const slot = (await planFor(db, lead, entry.id)).slots.find((s) => s.slotId === pick.id)!
    const id = await logSet(setFromPlan(entry, slot, 0, slot.sets[0]!, { weight: 55, reps: 10 }), undefined, db)
    expect((await db.entries.get(entry.id))?.weights).toEqual({})
    // Taken back, it's still the weight they'd picked.
    await undoSet({ id: id!, entryId: entry.id }, db)
    expect((await db.entries.get(entry.id))?.weights).toEqual({ [pick.id]: 55 })
    // A set at a percentage only ever has the plan's.
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    const first = await logSet(setFromPlan(entry, bench, 0, bench.sets[0]!, { weight: 170, reps: 8 }), undefined, db)
    await undoSet({ id: first!, entryId: entry.id }, db)
    expect((await db.entries.get(entry.id))?.weights).toEqual({ [pick.id]: 55 })
  })

  it("goes when the lift is swapped, because it was for the other one", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, session, lead)
    await setSlotWeight(entry.id, 'd1-t3', 155, db)
    await swapExercise(entry.id, 'd1-t3', 'db-row', db)
    expect((await db.entries.get(entry.id))?.weights).toEqual({})
  })
})

describe('skipping a day', () => {
  it('from inside a workout: the day is skipped, its warm-ups go, and the others carry on', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const partner = await addFollower(db, 'Partner', lead, lifts(185, 225, 95, 275))
    const session = await startSession([{ profileId: lead, dayId: 'd1' }, { profileId: partner, dayId: 'd1' }], 'home', db)
    const mine = await entryOf(db, session, lead)
    const { slots } = await planFor(db, lead, mine.id)
    const bench = slots[0]!
    await logWarmups(bench.warmups.map((w, i) => setFromPlan(mine, bench, i, w, { weight: w.weight!, reps: w.reps }, true)), db)

    expect(await skipEntry(mine.id, db)).toBe('continues')
    expect(await db.sets.where('entryId').equals(mine.id).count()).toBe(0)
    expect((await loadWeekOverview(lead, db)).week?.days).toMatchObject({ d1: 'skipped' })
    expect(await db.sessions.get(session)).toMatchObject({ participants: [partner], activeProfileId: partner })

    // The last one out ends the workout.
    expect(await skipEntry((await entryOf(db, session, partner)).id, db)).toBe('ended')
    expect(await activeSession(db)).toBeUndefined()
  })

  it('refuses once a working set is logged', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, session, lead)
    const bench = (await planFor(db, lead, entry.id)).slots[0]!
    await logSet(setFromPlan(entry, bench, 0, bench.sets[0]!, { weight: 170, reps: 5 }), undefined, db)
    await expect(skipEntry(entry.id, db)).rejects.toThrow('Finish the workout')
  })

  it('before starting: the next day comes up instead', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    await skipDay(lead, 'd1', db)
    expect((await loadWeekOverview(lead, db)).pending[0]?.id).toBe('d2')
  })
})

describe('skipping a set today', () => {
  it("drops it from the count and the next set, and can't skip one already logged", async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
    const session = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db)
    const entry = await entryOf(db, session, lead)
    const before = await planFor(db, lead, entry.id)
    const ohp = before.slots[1]!
    await skipSet(entry.id, ohp.slotId, 2, true, db)
    await skipSet(entry.id, ohp.slotId, 1, true, db)
    const after = await planFor(db, lead, (await entryOf(db, session, lead)).id)
    expect(after.slots[1]!.sets.filter((s) => s.skipped)).toHaveLength(2)
    expect(dayProgress(after.slots, []).total).toBe(dayProgress(before.slots, []).total - 2)

    const bench = after.slots[0]!
    const fresh = await entryOf(db, session, lead)
    await logSet(setFromPlan(fresh, bench, 0, bench.sets[0]!, { weight: 170, reps: 5 }), undefined, db)
    await expect(skipSet(entry.id, bench.slotId, 0, true, db)).rejects.toThrow('already logged')
    await skipSet(entry.id, ohp.slotId, 2, false, db)
    expect((await entryOf(db, session, lead)).skips).toEqual({ [ohp.slotId]: [1] })
  })

  it('moves the next set past it', () => {
    const slots = [{ slotId: 'a', sets: [{ skipped: true }, {}] }] as unknown as Parameters<typeof nextSet>[0]
    expect(nextSet(slots, [])).toEqual({ slotId: 'a', index: 1 })
  })
})
