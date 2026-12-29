import { describe, expect, it } from 'vitest'
import { FIVE_THREE_ONE_BBB, NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme } from '../src/data/schemes.ts'
import { loadTms } from '../src/db/profiles.ts'
import { startSession } from '../src/db/sessions.ts'
import {
  currentWeek,
  endWeek,
  expectedWave,
  loadWeekOverview,
  loadWeekReview,
  loadWeeks,
  restartWeek,
  setDayStatus,
  setPlace,
  startWeeks,
} from '../src/db/weeks.ts'
import { cycleWeeks, waveIndex } from '../src/engine/plan.ts'
import type { WigwamDb } from '../src/db/db.ts'
import { addLeader, doWorkout, freshDb, lifts, THEN } from './helpers.ts'

const DAY = 86_400_000

describe('a place in the 5/3/1 cycle', () => {
  const week = (number: number, type: 'normal' | 'deload' = 'normal', wave?: number) => ({
    number,
    type,
    ...(wave !== undefined ? { wave } : {}),
  })

  it('counts on from a week set by hand', () => {
    expect(waveIndex([week(1), week(2), week(3)], 3)).toBe(2)
    expect(waveIndex([week(1), week(2, 'normal', 0), week(3)], 3)).toBe(1)
    expect(waveIndex([week(1), week(2, 'normal', 2)], 2)).toBe(2)
    // A deload still starts the count again.
    expect(waveIndex([week(1, 'normal', 1), week(2, 'deload'), week(3)], 3)).toBe(0)
  })

  it('is named by the program’s wave', () => {
    expect(cycleWeeks(FIVE_THREE_ONE_BBB, findScheme)).toEqual(['5s week', '3s week', '5/3/1 week'])
    expect(cycleWeeks(NSUNS_4DAY, findScheme)).toEqual([])
  })
})

async function intoWeekTwo(db: WigwamDb, preset = 'nsuns-4day-row') {
  const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300), 1, preset)
  const first = preset === 'nsuns-4day-row' ? 'd1' : 'd3'
  await doWorkout(db, [{ profileId: lead, dayId: first, star: 4 }], DAY)
  await endWeek((await currentWeek(lead, db))!.id, db, 2 * DAY)
  await startWeeks(
    [{ profileId: lead, type: 'normal', tms: [{ exerciseId: 'bench-press', lb: 205, reason: 'progression' }] }],
    db,
    3 * DAY,
  )
  return { lead, first }
}

describe('restarting a week', () => {
  it('undoes Start Week: the week is set aside, its TM changes taken back, the week before current again', async () => {
    const db = freshDb()
    const { lead, first } = await intoWeekTwo(db)
    expect((await loadTms(lead, db))['bench-press']).toBe(205)
    await doWorkout(db, [{ profileId: lead, dayId: first, star: 0 }], 4 * DAY)
    const two = (await currentWeek(lead, db))!
    expect(two.number).toBe(2)

    expect(await restartWeek(two.id, db, 5 * DAY)).toBe('startWeek')
    expect((await loadTms(lead, db))['bench-press']).toBe(200)
    expect((await currentWeek(lead, db))?.number).toBe(1)
    expect((await loadWeekOverview(lead, db)).complete).toBe(true)
    // Its workout stays in history...
    expect(await db.sets.where('weekId').equals(two.id).count()).toBeGreaterThan(0)
    // ...but Start Week reviews Week 1 as it was: 4 on the 1+ set, not the restarted week's 0.
    const review = (await loadWeekReview(lead, db, THEN))!
    expect(review.proposals.find((p) => p.exerciseId === 'bench-press')).toMatchObject({ current: 200, proposed: 205 })

    await startWeeks([{ profileId: lead, type: 'deload', tms: [] }], db, 6 * DAY)
    const again = (await currentWeek(lead, db))!
    expect(again).toMatchObject({ number: 2, type: 'deload' })
    expect((await loadWeeks(lead, db)).map((w) => w.number)).toEqual([1, 2])
  })

  it('starts Week 1 over, with nothing before it', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 4 }], DAY)
    const one = (await currentWeek(lead, db))!
    expect(await restartWeek(one.id, db, 2 * DAY)).toBe('fresh')
    const fresh = (await currentWeek(lead, db))!
    expect(fresh.id).not.toBe(one.id)
    expect(fresh).toMatchObject({ number: 1, days: {} })
  })

  it('waits for the workout to end, and only takes the current week', async () => {
    const db = freshDb()
    const { lead, first } = await intoWeekTwo(db)
    const one = (await loadWeeks(lead, db))[0]!
    await expect(restartWeek(one.id, db)).rejects.toThrow('current week')
    await startSession([{ profileId: lead, dayId: first }], 'home', db, 4 * DAY)
    await expect(restartWeek((await currentWeek(lead, db))!.id, db)).rejects.toThrow('workout')
  })
})

describe('lining up with a partner', () => {
  it('skips to the next day: earlier days not done get skipped, done ones stay', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 4 }], DAY)
    const week = (await currentWeek(lead, db))!
    await setDayStatus(week.id, 'd4', 'skipped', db)
    await setPlace(week.id, { nextDayId: 'd4' }, db)
    expect((await currentWeek(lead, db))?.days).toEqual({ d1: 'skipped', d2: 'done', d3: 'skipped' })
    expect((await loadWeekOverview(lead, db)).pending.map((d) => d.id)).toEqual(['d4'])
    await expect(setPlace(week.id, { nextDayId: 'd2' }, db)).rejects.toThrow('already done')
  })

  it('puts a 5/3/1 week on a cycle week, and the next week counts on from it', async () => {
    const db = freshDb()
    const { lead } = await intoWeekTwo(db, '531-bbb-4day')
    const two = (await currentWeek(lead, db))!
    expect(waveIndex(await loadWeeks(lead, db), 2)).toBe(1)
    await setPlace(two.id, { wave: 2 }, db)
    expect(waveIndex(await loadWeeks(lead, db), 2)).toBe(2)
    expect(expectedWave(await loadWeeks(lead, db), FIVE_THREE_ONE_BBB)).toBe(0) // after 5/3/1 week, 5s again
    await expect(setPlace(two.id, { wave: 3 }, db)).rejects.toThrow('cycle')

    const nsuns = freshDb()
    const other = await intoWeekTwo(nsuns)
    await expect(setPlace((await currentWeek(other.lead, nsuns))!.id, { wave: 1 }, nsuns)).rejects.toThrow('cycle')
  })

  it('can pick the cycle week at Start Week, stored only when it differs', async () => {
    const db = freshDb()
    const { lead } = await intoWeekTwo(db, '531-bbb-4day')
    await endWeek((await currentWeek(lead, db))!.id, db, 4 * DAY)
    expect(expectedWave(await loadWeeks(lead, db), FIVE_THREE_ONE_BBB)).toBe(2)
    await startWeeks([{ profileId: lead, type: 'normal', tms: [], wave: 2 }], db, 5 * DAY)
    expect((await currentWeek(lead, db))?.wave).toBeUndefined()
    await endWeek((await currentWeek(lead, db))!.id, db, 6 * DAY)
    await startWeeks([{ profileId: lead, type: 'normal', tms: [], wave: 1 }], db, 7 * DAY)
    expect((await currentWeek(lead, db))?.wave).toBe(1)
  })
})
