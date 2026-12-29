import { describe, expect, it } from 'vitest'
import { addAccessory, rememberedPick, updateAccessory } from '../src/db/accessories.ts'
import { loadWeekPage } from '../src/db/overview.ts'
import { discardPlan, loadPlans, planDay } from '../src/db/plans.ts'
import { discardSession, startSession } from '../src/db/sessions.ts'
import { canChangeDeload, currentWeek, endWeek, restartWeek, setDeloadChoice, startWeeks } from '../src/db/weeks.ts'
import type { WigwamDb } from '../src/db/db.ts'
import { addFollower, addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

const DAY = 86_400_000

describe('the week page', () => {
  it('knows the day being trained, whichever of theirs it is', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const training = async () => (await loadWeekPage(lead, db))!.training
    expect(await training()).toBeUndefined()
    const session = await startSession([{ profileId: lead, dayId: 'd2' }], 'home', db, 10)
    expect(await training()).toBe('d2')
    await discardSession(session, db)
    expect(await training()).toBeUndefined()
    await startSession([{ profileId: lead, extra: {} }], 'home', db, 20)
    expect(await training()).toMatch(/^extra:/)
  })
})

describe('planning a day ahead', () => {
  it('keeps the picks, and the workout starts with them', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const planId = await planDay(lead, 'd2', db, DAY)
    expect(await planDay(lead, 'd2', db, DAY)).toBe(planId) // the same plan, opened again
    await addAccessory(planId, 'db-row', { forFollowers: false }, db)
    const pick = (await db.entries.get(planId))!.accessories[0]!
    await updateAccessory(planId, pick.id, { sets: 4, reps: [8, 10] }, db)

    const week = (await currentWeek(lead, db))!
    expect(Object.keys(await loadPlans(lead, week.id, db))).toEqual(['d2'])
    // Planned isn't started: no workout, and the day's still to do.
    expect(await db.sessions.count()).toBe(0)
    expect(week.days).toEqual({})

    const sessionId = await startSession([{ profileId: lead, dayId: 'd2' }], 'home', db, 2 * DAY)
    const entry = (await db.entries.get(planId))!
    expect(entry).toMatchObject({ sessionId, status: 'active' })
    expect(entry.accessories).toMatchObject([{ exerciseId: 'db-row', sets: 4, reps: [8, 10] }])
    expect(await db.entries.count()).toBe(1)
    expect(await loadPlans(lead, week.id, db)).toEqual({})
  })

  it('is only for days still to do, and isn’t remembered until it’s done', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', accessories: ['db-row'], startWeight: 40 }], DAY)
    await expect(planDay(lead, 'd1', db, 2 * DAY)).rejects.toThrow('already done')

    const planId = await planDay(lead, 'd2', db, 2 * DAY)
    await addAccessory(planId, 'db-row', { forFollowers: false }, db)
    const planned = (await db.entries.get(planId))!.accessories[0]!
    await updateAccessory(planId, planned.id, { sets: 5, reps: [5, 6] }, db)
    expect((await rememberedPick(lead, 'db-row', db))?.sets).not.toBe(5)
  })

  it('shares nothing with other people’s plans', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const partner = await addFollower(db, 'Partner', lead, lifts(150, 200, 90, 250))
    const theirs = await planDay(partner, 'd1', db, DAY)
    const mine = await planDay(lead, 'd1', db, DAY)
    await addAccessory(mine, 'db-row', { forFollowers: true }, db)
    expect((await db.entries.get(theirs))!.accessories).toEqual([])
  })

  it('goes back to being a plan if the workout is cancelled', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const planId = await planDay(lead, 'd1', db, DAY)
    await addAccessory(planId, 'db-row', { forFollowers: false }, db)
    const sessionId = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, DAY)
    await discardSession(sessionId, db)
    expect(await db.entries.get(planId)).toMatchObject({ status: 'planned', sessionId: '', accessories: [{ exerciseId: 'db-row' }] })

    // A workout that wasn't planned leaves nothing behind.
    const other = await startSession([{ profileId: lead, dayId: 'd2' }], 'home', db, DAY)
    await discardSession(other, db)
    expect(await db.entries.count()).toBe(1)
  })

  it('can be thrown away, and only a plan can', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    const planId = await planDay(lead, 'd1', db, DAY)
    await discardPlan(planId, db)
    expect(await db.entries.get(planId)).toBeUndefined()

    const sessionId = await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, DAY)
    const entry = (await db.entries.where('sessionId').equals(sessionId).first())!
    await discardPlan(entry.id, db)
    expect(await db.entries.get(entry.id)).toBeDefined()
  })

  it('goes when the week does: Start Week and Restart drop plans', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 3 }], DAY)
    await planDay(lead, 'd2', db, DAY)
    await endWeek((await currentWeek(lead, db))!.id, db, 2 * DAY)
    await startWeeks([{ profileId: lead, type: 'normal', tms: [] }], db, 3 * DAY)
    expect(await db.entries.filter((e) => e.status === 'planned').count()).toBe(0)

    await planDay(lead, 'd3', db, 4 * DAY)
    await restartWeek((await currentWeek(lead, db))!.id, db, 5 * DAY)
    expect(await db.entries.filter((e) => e.status === 'planned').count()).toBe(0)
  })
})

describe('planning a 5/3/1 deload day', () => {
  async function toDeload(db: WigwamDb) {
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300), 1, '531-bbb-4day')
    await doWorkout(db, [{ profileId: lead, dayId: 'd3', accessories: ['db-row'], startWeight: 40 }], DAY)
    await endWeek((await currentWeek(lead, db))!.id, db, 2 * DAY)
    await startWeeks([{ profileId: lead, type: 'deload', tms: [], deload: { style: 'forever', days: 4 } }], db, 3 * DAY)
    return lead
  }

  it('starts from the preset, and doesn’t lock the style; changing it drops the plan', async () => {
    const db = freshDb()
    const lead = await toDeload(db)
    const planId = await planDay(lead, 'd3', db, 4 * DAY)
    expect((await db.entries.get(planId))!.accessories.length).toBeGreaterThan(0) // Forever's band work
    const week = (await currentWeek(lead, db))!
    expect(await canChangeDeload(week, db)).toBe(true)
    await setDeloadChoice(week.id, { style: 'classic', days: 3 }, db)
    expect(await db.entries.get(planId)).toBeUndefined()
  })
})
