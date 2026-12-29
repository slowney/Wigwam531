import { describe, expect, it } from 'vitest'
import { saveConditioning } from '../src/db/conditioning.ts'
import { loadHome, loadWeekToStart } from '../src/db/overview.ts'
import { loadTms, setTm } from '../src/db/profiles.ts'
import { currentWeek, endWeek, loadWeekReview, restartWeek, startWeeks } from '../src/db/weeks.ts'
import type { WigwamDb } from '../src/db/db.ts'
import { proposeTmChanges, UPPER_TABLE, type ProposalInput } from '../src/engine/progression.ts'
import { lastBeforeTimeOff, longestTimeOff, timeOff } from '../src/engine/timeOff.ts'
import { addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

const DAY = 86_400_000
const WEEK = 7 * DAY
const START = Date.UTC(2026, 0, 5)

describe('coming back after time off', () => {
  it('is nothing for three weeks, then lighter the longer it was', () => {
    const pct = (weeks: number) => timeOff(START, START + weeks * WEEK)?.pct
    expect([0, 1, 2.9].map(pct)).toEqual([undefined, undefined, undefined])
    expect([3, 5.9].map(pct)).toEqual([5, 5])
    expect([6, 11.9].map(pct)).toEqual([10, 10])
    expect([12, 25.9].map(pct)).toEqual([15, 15])
    expect([26, 200].map(pct)).toEqual([20, 20])
    expect(timeOff(START, START + 5.9 * WEEK)).toEqual({ weeks: 5, pct: 5 })
  })

  it('is found among the sets that were logged', () => {
    const at = (...weeks: number[]) => weeks.map((w) => START + w * WEEK)
    const [since, now] = at(0, 9) as [number, number]
    expect(longestTimeOff(since, [], now)).toEqual({ weeks: 9, pct: 10 })
    expect(longestTimeOff(since, at(8, 8.5), now)).toEqual({ weeks: 8, pct: 10 })
    expect(longestTimeOff(since, at(2, 4, 6, 8), now)).toBeUndefined()
    expect(lastBeforeTimeOff(at(12, 0, 1, 7, 8))).toBe(at(8)[0])
    expect(lastBeforeTimeOff(at(0, 1, 2))).toBeUndefined()
    expect(lastBeforeTimeOff([])).toBeUndefined()
  })

  const proposal = (input: Partial<ProposalInput>, weeks: number) =>
    proposeTmChanges({
      weekType: 'normal',
      tms: { 'bench-press': 200 },
      results: {},
      previous: {},
      tables: () => UPPER_TABLE,
      ...(weeks >= 3 ? { timeOff: () => timeOff(START, START + weeks * WEEK)!.pct } : {}),
      ...input,
    })[0]!

  it('takes the place of what the last week earned', () => {
    expect(proposal({ results: { 'bench-press': 6 } }, 2)).toMatchObject({ proposed: 210, reason: 'progression' })
    expect(proposal({ results: { 'bench-press': 6 } }, 4)).toEqual({ exerciseId: 'bench-press', current: 200, proposed: 190, reason: 'timeOff' })
    expect(proposal({}, 8)).toMatchObject({ proposed: 180, reason: 'timeOff' })
    expect(proposal({ weekType: 'deload' }, 30)).toMatchObject({ proposed: 160, reason: 'timeOff' })
  })

  it('leaves a test that came out lower still', () => {
    // 90% of a 195 single, and a TM test that failed.
    expect(proposal({ maxes: { 'bench-press': 195 } }, 4)).toMatchObject({ proposed: 175, reason: 'maxTestLowered' })
    expect(proposal({ weekType: 'tmTest', results: { 'bench-press': 2 } }, 4)).toMatchObject({ proposed: 180, reason: 'tmTestFailed' })
    expect(proposal({ weekType: 'tmTest', results: { 'bench-press': 2 } }, 14)).toMatchObject({ proposed: 170, reason: 'timeOff' })
  })

  it('takes nothing off a TM too light for it', () => {
    expect(proposal({ tms: { 'bench-press': 50 } }, 4)).toMatchObject({ proposed: 50, reason: 'timeOff' })
  })
})

/** Two days of a week done, the last of them two days in. */
async function lifter(db: WigwamDb, presetId = 'nsuns-4day', now = START): Promise<string> {
  const id = await addLeader(db, 'Lead', lifts(200, 300, 150, 400), START - 1, presetId)
  await doWorkout(db, [{ profileId: id, dayId: 'd1', star: 5, top: 6 }], now)
  await doWorkout(db, [{ profileId: id, dayId: 'd2', star: 5, top: 6 }], now + 2 * DAY)
  return id
}
const proposed = async (db: WigwamDb, id: string, now: number) =>
  Object.fromEntries((await loadWeekReview(id, db, now))!.proposals.map((p) => [p.exerciseId, p.proposed]))
const startAsProposed = async (db: WigwamDb, id: string, now: number) => {
  const { proposals } = (await loadWeekReview(id, db, now))!
  await startWeeks([{ profileId: id, type: 'normal', tms: proposals.map((p) => ({ exerciseId: p.exerciseId, lb: p.proposed, reason: 'reset' })) }], db, now)
}

describe('Start Week after time off', () => {
  it('offers every TM lighter, counted from the last set', async () => {
    const db = freshDb()
    const id = await lifter(db)
    const last = START + 2 * DAY
    // A day short of three weeks since the last set, though more than that since the first.
    expect(await proposed(db, id, last + 20 * DAY)).toEqual({ 'bench-press': 205, squat: 310, 'overhead-press': 150, deadlift: 400 })
    expect((await loadWeekReview(id, db, last + 20 * DAY))!.timeOff).toBeUndefined()
    expect(await proposed(db, id, last + 22 * DAY)).toEqual({ 'bench-press': 190, squat: 285, 'overhead-press': 145, deadlift: 380 })
    expect((await loadWeekReview(id, db, last + 50 * DAY))!.timeOff).toEqual({ weeks: 7, pct: 10 })
  })

  it("doesn't take the same weeks off twice, but does count on from there", async () => {
    const db = freshDb()
    const id = await lifter(db)
    const back = START + 5 * WEEK
    await startAsProposed(db, id, back)
    expect((await loadTms(id, db))['bench-press']).toBe(190)
    // Two days later, still without a set.
    expect((await loadWeekReview(id, db, back + 2 * DAY))!.timeOff).toBeUndefined()
    expect((await proposed(db, id, back + 2 * DAY))['bench-press']).toBe(190)
    // And another month without one.
    expect((await loadWeekReview(id, db, back + 4 * WEEK))!.timeOff).toEqual({ weeks: 4, pct: 5 })
  })

  it('counts from the last workout when the next week was started right after it', async () => {
    const db = freshDb()
    const id = await lifter(db)
    await startAsProposed(db, id, START + 3 * DAY)
    expect((await loadTms(id, db))['bench-press']).toBe(205)
    expect((await proposed(db, id, START + 5 * WEEK))['bench-press']).toBe(195)
  })

  it('offers it again when the first week back is restarted', async () => {
    const db = freshDb()
    const id = await lifter(db)
    const back = START + 9 * WEEK
    const lighter = { 'bench-press': 180, squat: 270, 'overhead-press': 135, deadlift: 360 }
    expect(await proposed(db, id, back)).toEqual(lighter)
    await startAsProposed(db, id, back)
    await doWorkout(db, [{ profileId: id, dayId: 'd1', star: 5 }], back + DAY)
    await restartWeek((await currentWeek(id, db))!.id, db, back + 2 * DAY)
    // The restart put 200 back, and the workout doesn't make it any fresher.
    expect((await loadTms(id, db))['bench-press']).toBe(200)
    expect(await proposed(db, id, back + 2 * DAY)).toEqual(lighter)
  })

  it("doesn't take a long week that was restarted for time off", async () => {
    const db = freshDb()
    const id = await lifter(db)
    await startAsProposed(db, id, START + 3 * DAY)
    for (const n of [1, 2, 3, 4]) await doWorkout(db, [{ profileId: id, dayId: `d${n}`, star: 3 }], START + n * WEEK)
    const now = START + 4 * WEEK + DAY
    await restartWeek((await currentWeek(id, db))!.id, db, now)
    expect((await loadWeekReview(id, db, now))!.timeOff).toBeUndefined()
    expect((await proposed(db, id, now))['bench-press']).toBe(205)
  })

  it('leaves a TM alone that was changed by hand since', async () => {
    const db = freshDb()
    const id = await lifter(db)
    const back = START + 10 * WEEK
    // Changed right after the last workout, the squat's is as old as the rest.
    await setTm(id, 'squat', 280, 'manual', db, START + 3 * DAY)
    await setTm(id, 'bench-press', 170, 'manual', db, back - DAY)
    expect(await proposed(db, id, back)).toEqual({ 'bench-press': 170, squat: 250, 'overhead-press': 135, deadlift: 360 })
  })

  it('counts as a deload: nothing before it asks for another, or makes a stall', async () => {
    const db = freshDb()
    const id = await lifter(db)
    let now = START + 3 * DAY
    const week = async (star: number) => {
      await startAsProposed(db, id, now)
      await doWorkout(db, [{ profileId: id, dayId: 'd1', star }], now + DAY)
      now += WEEK
    }
    for (const star of [3, 3, 3, 3, 3, 1]) await week(star)
    expect((await loadWeekReview(id, db, now))!.suggestion?.type).toBe('deload')
    now += 8 * WEEK
    expect((await loadWeekReview(id, db, now))!.suggestion).toBeUndefined()
    await week(1)
    const review = (await loadWeekReview(id, db, now))!
    expect(review.suggestion).toBeUndefined()
    expect(review.proposals.find((p) => p.exerciseId === 'bench-press')!.reason).toBe('progression')
    for (let n = 2; n <= 6; n++) await week(3)
    expect((await loadWeekReview(id, db, now))!.suggestion).toEqual({ type: 'tmTest', reason: '6 normal weeks since your time off.' })
  })

  it('starts a 5/3/1 cycle again', async () => {
    const db = freshDb()
    const id = await lifter(db, '531-bbb-4day')
    expect((await loadWeekToStart(id, db, START + WEEK))!.wave).toBe(1)
    expect((await loadWeekToStart(id, db, START + 5 * WEEK))!.wave).toBe(0)
    const other = freshDb()
    expect('wave' in (await loadWeekToStart(await lifter(other), other, START + 5 * WEEK))!).toBe(false)
  })
})

describe('Home after time off', () => {
  it('says so in a week that was left unfinished, and stops once there is a set', async () => {
    const db = freshDb()
    const id = await lifter(db)
    const back = START + 5 * WEEK
    expect((await loadHome(id, db, START + 2 * WEEK)).timeOff).toBeUndefined()
    expect((await loadHome(id, db, back)).timeOff).toEqual({ weeks: 4, pct: 5 })
    // Conditioning isn't lifting.
    await saveConditioning(id, { id: 'c1', activity: 'walk', effort: 'easy', minutes: 30, at: back - DAY }, db)
    expect((await loadHome(id, db, back)).timeOff).toBeDefined()
    await doWorkout(db, [{ profileId: id, dayId: 'd3', star: 3 }], back)
    expect((await loadHome(id, db, back + DAY)).timeOff).toBeUndefined()
  })

  it('stops once every TM has been changed by hand', async () => {
    const db = freshDb()
    const id = await lifter(db)
    const back = START + 5 * WEEK
    for (const [lift, lb] of [['bench-press', 180], ['squat', 270], ['overhead-press', 135]] as const) await setTm(id, lift, lb, 'manual', db, back)
    expect((await loadHome(id, db, back + DAY)).timeOff).toBeDefined()
    await setTm(id, 'deadlift', 360, 'manual', db, back)
    expect((await loadHome(id, db, back + DAY)).timeOff).toBeUndefined()
  })

  it('leaves it to Start Week once the week is over, and to nobody before the first one', async () => {
    const db = freshDb()
    const id = await lifter(db)
    await endWeek((await currentWeek(id, db))!.id, db, START + 3 * DAY)
    expect((await loadHome(id, db, START + 5 * WEEK)).timeOff).toBeUndefined()
    const fresh = await addLeader(db, 'New', lifts(200, 300, 150, 400), START)
    expect((await loadHome(fresh, db, START + 20 * WEEK)).timeOff).toBeUndefined()
  })
})
