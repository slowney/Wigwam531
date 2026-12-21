import { describe, expect, it } from 'vitest'
import { exportBackup, importBackup, parseBackup } from '../src/db/backup.ts'
import { deleteSavedDay, loadSavedDays, saveDay } from '../src/db/savedDays.ts'
import { addAccessory, addToSuperset } from '../src/db/accessories.ts'
import { logSet, setFromPlan } from '../src/db/logging.ts'
import { applySavedDay, planExtraDay } from '../src/db/plans.ts'
import {
  deleteSession,
  discardSession,
  finishSession,
  reopenSession,
  skipEntry,
  startSession,
} from '../src/db/sessions.ts'
import { canChangeDeload, currentWeek, endWeek, loadWeekOverview, setDeloadChoice, startWeeks } from '../src/db/weeks.ts'
import type { WigwamDb } from '../src/db/db.ts'
import { findDay } from '../src/engine/deload.ts'
import { isExtraDay } from '../src/engine/extra.ts'
import { addFollower, addLeader, doWorkout, freshDb, lifts, planFor } from './helpers.ts'

const DAY = 86_400_000
const tms = lifts(200, 250, 120, 300)
const items = (...ids: string[]) => ids.map((exerciseId) => ({ exerciseId, sets: 4, reps: [8, 10] as [number, number] }))

const entryOf = async (db: WigwamDb, sessionId: string, profileId: string) =>
  (await db.entries.where('sessionId').equals(sessionId).toArray()).find((e) => e.profileId === profileId)!

/** Logs every planned set of an entry at `weight`. */
async function logAll(db: WigwamDb, entryId: string, weight: number, at: number) {
  const entry = (await db.entries.get(entryId))!
  for (const slot of (await planFor(db, entry.profileId, entryId)).slots) {
    for (const [i, set] of slot.sets.entries()) {
      await logSet(setFromPlan(entry, slot, i, set, { weight, reps: set.reps }), undefined, db, ++at)
    }
  }
}

describe('an extra day', () => {
  it('starts empty, logs like any workout, and leaves the week alone', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 3 }], DAY)
    const before = (await currentWeek(lead, db))!

    const sessionId = await startSession([{ profileId: lead, extra: {} }], 'home', db, 2 * DAY)
    const entry = await entryOf(db, sessionId, lead)
    expect(isExtraDay(entry.dayId)).toBe(true)
    expect(entry.accessories).toEqual([])
    await addAccessory(entry.id, 'db-row', { forFollowers: false }, db)
    await logAll(db, entry.id, 50, 2 * DAY)
    await finishSession(sessionId, db, 3 * DAY)

    expect((await db.entries.get(entry.id))!.status).toBe('done')
    const sets = await db.sets.where('entryId').equals(entry.id).toArray()
    expect(sets.length).toBeGreaterThan(0)
    expect(sets.every((s) => s.weekId === before.id)).toBe(true) // so it counts toward the week's volume
    expect(await currentWeek(lead, db)).toEqual(before)
    expect((await loadWeekOverview(lead, db)).pending.map((d) => d.id)).toEqual(['d2', 'd3', 'd4'])

    await reopenSession(sessionId, db, 4 * DAY)
    await finishSession(sessionId, db, 5 * DAY)
    await deleteSession(sessionId, db, 6 * DAY)
    expect(await currentWeek(lead, db)).toEqual(before)
  })

  it('can be done once the week is finished, even after End week', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 3 }], DAY)
    await endWeek((await currentWeek(lead, db))!.id, db, 2 * DAY)
    const week = (await currentWeek(lead, db))!
    await expect(startSession([{ profileId: lead, dayId: 'd2' }], 'home', db, 3 * DAY)).rejects.toThrow('finished')

    const sessionId = await startSession([{ profileId: lead, extra: {} }], 'home', db, 3 * DAY)
    const entry = await entryOf(db, sessionId, lead)
    await addAccessory(entry.id, 'db-row', { forFollowers: false }, db)
    await logAll(db, entry.id, 50, 3 * DAY)
    await finishSession(sessionId, db, 4 * DAY)
    expect(await currentWeek(lead, db)).toEqual(week)
    await reopenSession(sessionId, db, 5 * DAY)
    expect((await db.sessions.get(sessionId))!.status).toBe('active')
  })

  it('can be planned ahead; an empty plan is used again, and cancelling keeps the plan', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    const planId = await planExtraDay(lead, db, DAY)
    expect(await planExtraDay(lead, db, DAY)).toBe(planId)
    await addAccessory(planId, 'db-row', { forFollowers: false }, db)
    expect(await planExtraDay(lead, db, DAY)).not.toBe(planId)

    const dayId = (await db.entries.get(planId))!.dayId
    const sessionId = await startSession([{ profileId: lead, dayId }], 'home', db, 2 * DAY)
    expect(await db.entries.get(planId)).toMatchObject({ sessionId, status: 'active', accessories: [{ exerciseId: 'db-row' }] })
    await discardSession(sessionId, db)
    expect(await db.entries.get(planId)).toMatchObject({ sessionId: '', status: 'planned' })
  })

  it('stays apart from a program day in the same workout', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    const partner = await addFollower(db, 'Partner', lead, lifts(150, 200, 90, 250))
    const sessionId = await startSession(
      [{ profileId: lead, extra: {} }, { profileId: partner, dayId: 'd1' }],
      'home',
      db,
      DAY,
    )
    const mine = await entryOf(db, sessionId, lead)
    const theirs = await entryOf(db, sessionId, partner)
    await addAccessory(mine.id, 'db-row', { forFollowers: true }, db)
    expect((await db.entries.get(theirs.id))!.accessories).toEqual(theirs.accessories)

    // Dropping it skips nothing: there's no day of the week to skip.
    expect(await skipEntry(mine.id, db, 2 * DAY)).toBe('continues')
    expect((await currentWeek(lead, db))!.days).toEqual({})
  })

  it('starts a big lift from the last time it was done for reps, not from its percentages', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 3 }], DAY)
    const bench = async (at: number) => {
      const sessionId = await startSession([{ profileId: lead, extra: {} }], 'home', db, at)
      const entry = await entryOf(db, sessionId, lead)
      await addAccessory(entry.id, 'bench-press', { forFollowers: false }, db)
      return { sessionId, entry, slot: (await planFor(db, lead, entry.id)).slots[0]! }
    }
    const first = await bench(2 * DAY)
    expect(first.slot.sets[0]!.weight).toBeUndefined() // the lifter picks
    await logAll(db, first.entry.id, 135, 2 * DAY)
    await finishSession(first.sessionId, db, 3 * DAY)
    expect((await bench(4 * DAY)).slot.sets[0]!.weight).toBe(135)
  })

  it('doesn’t lock a deload’s style, and its plan survives changing it', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms, 1, '531-bbb-4day')
    await doWorkout(db, [{ profileId: lead, dayId: 'd3' }], DAY)
    await endWeek((await currentWeek(lead, db))!.id, db, 2 * DAY)
    await startWeeks([{ profileId: lead, type: 'deload', tms: [], deload: { style: 'forever', days: 4 } }], db, 3 * DAY)
    const planId = await planExtraDay(lead, db, 4 * DAY)
    await addAccessory(planId, 'db-row', { forFollowers: false }, db)
    expect((await db.entries.get(planId))!.accessories[0]!.sets).toBe(2)

    const sessionId = await startSession([{ profileId: lead, extra: {} }], 'home', db, 4 * DAY)
    const entry = await entryOf(db, sessionId, lead)
    await addAccessory(entry.id, 'db-row', { forFollowers: false }, db)
    await logAll(db, entry.id, 40, 4 * DAY)
    await finishSession(sessionId, db, 5 * DAY)

    const week = (await currentWeek(lead, db))!
    expect(await canChangeDeload(week, db)).toBe(true)
    await setDeloadChoice(week.id, { style: 'classic', days: 3 }, db)
    expect(await db.entries.get(planId)).toBeDefined()
  })
})

describe('saved days', () => {
  it('bring back the exercises, sizes and supersets, for anyone', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    const other = await addLeader(db, 'Other', tms)
    const planId = await planExtraDay(lead, db, DAY)
    for (const id of ['db-row', 'face-pull']) await addAccessory(planId, id, { forFollowers: false }, db)
    const [a, b] = (await db.entries.get(planId))!.accessories
    await addToSuperset(planId, a!.id, b!.id, db)
    const savedId = await saveDay(planId, { name: ' Pull ', items: items('db-row', 'face-pull'), supersets: [[0, 1]] }, db, DAY)
    const planned = (await db.entries.get(planId))!
    expect(planned.extra).toEqual({ name: 'Pull', savedId })
    expect(findDay(undefined, planned.dayId, planned.extra?.name)?.name).toBe('Pull')

    const sessionId = await startSession([{ profileId: other, extra: { savedId } }], 'home', db, 2 * DAY)
    const entry = await entryOf(db, sessionId, other)
    expect(entry.extra).toEqual({ name: 'Pull', savedId })
    expect(entry.accessories).toMatchObject(items('db-row', 'face-pull'))
    expect(entry.supersets).toEqual([entry.accessories.map((p) => p.id)])

    // Or into an empty one already open.
    const emptyId = await planExtraDay(lead, db, 2 * DAY)
    await applySavedDay(emptyId, savedId, db)
    expect(await db.entries.get(emptyId)).toMatchObject({ extra: { name: 'Pull' }, accessories: items('db-row', 'face-pull') })
  })

  it('are replaced by saving under the same name, need a name, and can be deleted', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    const planId = await planExtraDay(lead, db, DAY)
    await expect(saveDay(planId, { name: ' ', items: items('db-row') }, db)).rejects.toThrow('name')
    const id = await saveDay(planId, { name: 'Arms', items: items('db-row') }, db)
    expect(await saveDay(planId, { name: 'arms', items: items('face-pull') }, db)).toBe(id)
    expect((await loadSavedDays(db)).map((d) => d.items.map((i) => i.exerciseId))).toEqual([['face-pull']])
    await deleteSavedDay(id, db)
    expect(await loadSavedDays(db)).toEqual([])
    expect((await db.entries.get(planId))!.extra?.name).toBe('arms')
  })

  it('go in the backup, and a backup from before them still restores', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', tms)
    await saveDay(await planExtraDay(lead, db, DAY), { name: 'Arms', items: items('db-row') }, db)
    const file = await exportBackup(db)
    const restored = freshDb()
    await importBackup(parseBackup(JSON.stringify(file)), restored)
    expect((await loadSavedDays(restored)).map((d) => d.name)).toEqual(['Arms'])

    const { savedDays: _, ...older } = file.tables
    await importBackup(parseBackup(JSON.stringify({ ...file, schemaVersion: 5, tables: older })), restored)
    expect(await loadSavedDays(restored)).toEqual([])
    expect(await restored.profiles.count()).toBe(1)
  })
})
