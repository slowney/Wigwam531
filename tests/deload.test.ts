import { describe, expect, it } from 'vitest'
import { FOREVER_ACCESSORIES } from '../src/data/deload.ts'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import { FIVE_THREE_ONE_BBB, NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme } from '../src/data/schemes.ts'
import { rememberedPick } from '../src/db/accessories.ts'
import { planDay } from '../src/db/plans.ts'
import { editProgram, saveAccessoryGroup } from '../src/db/programs.ts'
import { discardSession, reopenSession, startSession } from '../src/db/sessions.ts'
import {
  canChangeDeload,
  currentWeek,
  endWeek,
  loadWeekOverview,
  setDayStatus,
  setDeloadChoice,
  startWeeks,
} from '../src/db/weeks.ts'
import {
  deloadDayOptions,
  deloadGroups,
  findDay,
  foreverPicks,
  lighterPicks,
  weekProgram,
  type DeloadChoice,
} from '../src/engine/deload.ts'
import { e1rmSeries, outsideWeeks, weeklyVolume } from '../src/engine/metrics.ts'
import { planSlot, type PlanContext } from '../src/engine/plan.ts'
import { addDay, moveDay, removeDay } from '../src/engine/programEdit.ts'
import { planEntry, prChecks, type HistorySet } from '../src/engine/session.ts'
import { lighterLoad } from '../src/engine/weights.ts'
import type { WigwamDb } from '../src/db/db.ts'
import { addLeader, doWorkout, freshDb, lifts, planFor } from './helpers.ts'

const deload = (style: DeloadChoice['style'], days = 4) => ({ type: 'deload' as const, deload: { style, days } })
const ids = (p: { days: Array<{ id: string }> }) => p.days.map((d) => d.id)
const lifted = (p: { days: Array<{ mains: Array<{ exerciseId: string; tier: string }> }> }) =>
  p.days.map((d) => d.mains.map((m) => `${m.exerciseId}:${m.tier}`).join(' '))

describe('a 5/3/1 deload week’s days', () => {
  it('drop the 5 × 10, keeping only the wave lift', () => {
    const p = weekProgram(FIVE_THREE_ONE_BBB, deload('classic'), findScheme)
    expect(ids(p)).toEqual(['d3', 'd4', 'd1', 'd2'])
    expect(lifted(p)).toEqual(['bench-press:T1', 'squat:T1', 'overhead-press:T1', 'deadlift:T1'])
  })

  it('fold into three days (bench + squat, OHP, deadlift) or two (bench + squat, OHP + deadlift)', () => {
    const three = weekProgram(FIVE_THREE_ONE_BBB, deload('classic', 3), findScheme)
    expect(ids(three)).toEqual(['d3+d4', 'd1', 'd2'])
    expect(three.days.map((d) => d.name)).toEqual(['Day 1', 'Day 2', 'Day 3'])
    expect(lifted(three)).toEqual(['bench-press:T1 squat:T1', 'overhead-press:T1', 'deadlift:T1'])
    const two = weekProgram(FIVE_THREE_ONE_BBB, deload('classic', 2), findScheme)
    expect(ids(two)).toEqual(['d3+d4', 'd1+d2'])
    expect(two.days[0]!.focus).toBe('full')
    expect(deloadDayOptions(FIVE_THREE_ONE_BBB)).toEqual([2, 3, 4])
    expect(deloadGroups([1, 2, 3, 4, 5], 2)).toEqual([[1, 2, 3], [4, 5]])
  })

  it('swap the accessory slots for band and stability work on a Forever deload', () => {
    const forever = weekProgram(FIVE_THREE_ONE_BBB, deload('forever'), findScheme)
    expect(forever.days.every((d) => d.accessories.length === 0)).toBe(true)
  })

  it('drop the 5 × 10 on a TM test too, and leave nSuns alone', () => {
    expect(lifted(weekProgram(FIVE_THREE_ONE_BBB, { type: 'tmTest' }, findScheme))[0]).toBe('bench-press:T1')
    expect(weekProgram(FIVE_THREE_ONE_BBB, { type: 'normal' }, findScheme)).toBe(FIVE_THREE_ONE_BBB)
    expect(weekProgram(NSUNS_4DAY, deload('forever', 2), findScheme)).toBe(NSUNS_4DAY)
  })

  it('can still be found by a folded id once the week is over', () => {
    const day = findDay(FIVE_THREE_ONE_BBB, 'd1+d2')
    expect(day?.mains.map((m) => m.exerciseId)).toEqual(['overhead-press', 'overhead-press', 'deadlift', 'deadlift'])
    expect(findDay(FIVE_THREE_ONE_BBB, 'd1+gone')).toBeUndefined()
  })
})

describe('a 5/3/1 deload’s main lift', () => {
  const bench = FIVE_THREE_ONE_BBB.days[0]!.mains[0]!
  const ctx = (deloadStyle?: DeloadChoice['style']): PlanContext => ({
    weekType: 'deload',
    tms: { 'bench-press': 200 },
    schemes: findScheme,
    ...(deloadStyle ? { deloadStyle } : {}),
  })
  const sets = (style?: DeloadChoice['style']) =>
    planSlot(bench, ctx(style)).sets.map((s) => `${s.weight}×${s.reps}${s.repsMax ? `-${s.repsMax}` : ''}`)

  it('is Forever’s 70/80/90/100, the classic 40/50/60, or 3 × 10 at 50%', () => {
    expect(sets('forever')).toEqual(['140×5', '160×3-5', '180×1', '200×1'])
    expect(sets('classic')).toEqual(['80×5', '100×5', '120×5'])
    expect(sets('tens')).toEqual(['100×10', '100×10', '100×10'])
    expect(sets(undefined)).toEqual(sets('classic'))
  })
})

describe('Forever’s accessories', () => {
  const region = (id: string) => findExercise(id)?.region
  const day = (dayIds: string) => findDay(weekProgram(FIVE_THREE_ONE_BBB, deload('forever'), findScheme), dayIds)!

  it('are the lift’s list at two sets, merged without repeats on a folded day', () => {
    const bench = foreverPicks(day('d3'), FOREVER_ACCESSORIES, region)
    expect(bench.map((p) => p.exerciseId)).toEqual(['band-pull-apart', 'band-face-pull', 'dead-bug', 'scap-push-up'])
    expect(bench.every((p) => p.sets === 2)).toBe(true)
    const ohpDead = foreverPicks(day('d1+d2'), FOREVER_ACCESSORIES, region).map((p) => p.exerciseId)
    expect(ohpDead).toHaveLength(5)
    expect(new Set(ohpDead).size).toBe(5)
    for (const p of Object.values(FOREVER_ACCESSORIES).flat()) expect(findExercise(p.exerciseId)).toBeDefined()
  })

  it('borrow by region for a lift without a list', () => {
    const front = { ...day('d4'), mains: [{ ...day('d4').mains[0]!, exerciseId: 'front-squat' }] }
    expect(foreverPicks(front, FOREVER_ACCESSORIES, region)[0]?.exerciseId).toBe('bird-dog')
  })
})

describe('lighter accessories', () => {
  it('copy last time’s picks once each, two sets at most', () => {
    const pick = (exerciseId: string, sets: number) => ({ id: exerciseId, exerciseId, sets, reps: [8, 12] as [number, number] })
    expect(lighterPicks([[pick('db-row', 3), pick('db-curl', 1)], [pick('db-row', 4)]])).toEqual([
      { exerciseId: 'db-row', sets: 2, reps: [8, 12] },
      { exerciseId: 'db-curl', sets: 1, reps: [8, 12] },
    ])
  })

  it('come down to about 70%, in steps the gym has', () => {
    expect(lighterLoad(50, 0.7, 'dumbbell', HOME_GYM)).toBe(35)
    expect(lighterLoad(135, 0.7, 'barbell', HOME_GYM)).toBe(90)
    expect(lighterLoad(10, 0.7, 'dumbbell', HOME_GYM)).toBe(5)
    expect(lighterLoad(0, 0.7, 'bodyweight', HOME_GYM)).toBe(0)
  })
})

describe('planning around a deload', () => {
  const set = (id: string, weekId: string, at: number, weight: number, reps: number): HistorySet => ({
    id,
    sessionId: weekId,
    weekId,
    at,
    exerciseId: 'db-row',
    weight,
    reps,
    warmup: false,
  })
  const history = [set('1', 'w1', 1, 50, 12), set('2', 'w1', 2, 50, 12), set('3', 'dl', 10, 35, 15)]
  const plan = (weekType: 'normal' | 'deload', deloadStyle?: 'classic') =>
    planEntry({
      program: weekProgram(FIVE_THREE_ONE_BBB, weekType === 'deload' ? deload('classic') : undefined, findScheme),
      dayId: 'd3',
      swaps: {},
      accessories: [{ id: 'a', exerciseId: 'db-row', sets: 2, reps: [8, 12] }],
      weekType,
      ...(deloadStyle ? { deloadStyle } : {}),
      deloadWeeks: new Set(['dl']),
      tms: lifts(200, 250, 120, 300),
      history,
      sessionId: 'today',
      gym: HOME_GYM,
      lookup: findExercise,
      schemes: findScheme,
    })!.slots.find((s) => s.slotId === 'a')!

  it('takes accessories to about 70% of last time, with nothing said about progress', () => {
    const row = plan('deload', 'classic')
    expect(row.sets.map((s) => s.weight)).toEqual([35, 35])
    expect(row.carried).toBeUndefined()
  })

  it('carries the next week on from before the deload, not from its light sets', () => {
    // Both sets topped the range at 50 before the deload, so it moves up to 55.
    expect(plan('normal').sets[0]?.weight).toBe(55)
  })

  it('never calls a deload set a PR', () => {
    const later = [set('1', 'w1', 1, 50, 8), { ...set('4', 'dl', 10, 50, 12), prescribedReps: 8, prescribedRepsMax: 12 }]
    expect(prChecks(later).get('4')?.repPr).toBe(false) // only did what it was told
    const beat = [set('1', 'w1', 1, 50, 8), { ...set('4', 'dl', 10, 50, 14), prescribedReps: 8, prescribedRepsMax: 12 }]
    expect(prChecks(beat).get('4')?.repPr).toBe(true)
    expect(prChecks(beat, new Set(['dl'])).get('4')?.repPr).toBe(false)
  })
})

describe('deload weeks in the log', () => {
  const DAY = 86_400_000
  async function toDeload(db: WigwamDb, choice?: DeloadChoice, preset = '531-bbb-4day') {
    const lead = await addLeader(db, 'Lead', lifts(200, 250, 120, 300), 1, preset)
    const firstDay = preset === '531-bbb-4day' ? 'd3' : 'd1'
    await doWorkout(db, [{ profileId: lead, dayId: firstDay, accessories: ['db-row', 'db-curl'], startWeight: 40 }], DAY)
    const week = (await currentWeek(lead, db))!
    await endWeek(week.id, db, 2 * DAY)
    await startWeeks([{ profileId: lead, type: 'deload', tms: [], ...(choice ? { deload: choice } : {}) }], db, 3 * DAY)
    return lead
  }

  it('store the style and days picked at Start Week, for 5/3/1 only', async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'tens', days: 3 })
    expect((await currentWeek(lead, db))?.deload).toEqual({ style: 'tens', days: 3 })
    const overview = await loadWeekOverview(lead, db)
    expect(overview.pending.map((d) => d.id)).toEqual(['d3+d4', 'd1', 'd2'])

    const nsuns = freshDb()
    const other = await toDeload(nsuns, { style: 'tens', days: 3 }, 'nsuns-4day')
    expect((await currentWeek(other, nsuns))?.deload).toBeUndefined()
  })

  it('finish once every folded day is done or skipped', async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'classic', days: 2 })
    const week = (await currentWeek(lead, db))!
    await setDayStatus(week.id, 'd3+d4', 'skipped', db)
    expect((await loadWeekOverview(lead, db)).complete).toBe(false)
    await setDayStatus(week.id, 'd1+d2', 'skipped', db)
    expect((await loadWeekOverview(lead, db)).complete).toBe(true)
  })

  it('start Forever days with band and stability work, two sets each', async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'forever', days: 3 })
    const sessionId = await startSession([{ profileId: lead, dayId: 'd3+d4' }], 'home', db, 4 * DAY)
    const entry = (await db.entries.where('sessionId').equals(sessionId).first())!
    expect(entry.accessories.map((a) => a.exerciseId)).toEqual([
      'band-pull-apart',
      'band-face-pull',
      'dead-bug',
      'scap-push-up',
      'bird-dog',
    ])
    expect(entry.accessories.every((a) => a.sets === 2)).toBe(true)
    const plan = await planFor(db, lead, entry.id)
    expect(plan.slots.filter((s) => s.role === 'main').map((s) => `${s.exerciseId} ${s.sets.length}`)).toEqual([
      'bench-press 4',
      'squat 4',
    ])
    // Band and bodyweight work starts at bodyweight, nothing to pick.
    expect(plan.slots.find((s) => s.exerciseId === 'band-pull-apart')?.sets[0]?.weight).toBe(0)
  })

  it('start 40/50/60 days from the last normal week’s accessories, lighter', async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'classic', days: 4 })
    const sessionId = await startSession([{ profileId: lead, dayId: 'd3' }], 'home', db, 4 * DAY)
    const entry = (await db.entries.where('sessionId').equals(sessionId).first())!
    expect(entry.accessories.map((a) => [a.exerciseId, a.sets])).toEqual([
      ['db-row', 2],
      ['db-curl', 2],
    ])
    const row = (await planFor(db, lead, entry.id)).slots.find((s) => s.exerciseId === 'db-row')!
    expect(row.sets.map((s) => s.weight)).toEqual([25, 25]) // 70% of 40 is 28, so the 25s
    // Two easy sets this week aren't what's remembered for next time.
    expect((await rememberedPick(lead, 'db-row', db))?.sets).toBe(3)
  })

  it('keep the days that are done as they were when the program changes, and fold the rest again', async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'classic', days: 2 })
    const days = async () => {
      const { week, program, pending } = await loadWeekOverview(lead, db)
      return { all: ids(program!), left: pending.map((d) => d.id), done: week!.days }
    }
    const session = await doWorkout(db, [{ profileId: lead, dayId: 'd3+d4' }], 4 * DAY)
    await planDay(lead, 'd1+d2', db, 5 * DAY)
    let n = 0
    await editProgram(lead, (p) => addDay(p, () => `new${++n}`), db)
    const added = (await db.programs.get(lead))!.program!.days.at(-1)!.id
    expect(await days()).toEqual({ all: ['d3+d4', `d1+d2+${added}`], left: [`d1+d2+${added}`], done: { 'd3+d4': 'done' } })
    // The plan was for a day that's gone.
    expect((await db.entries.toArray()).filter((e) => e.status === 'planned')).toEqual([])
    // Reopened, the days would be put together some other way, without this one.
    await expect(reopenSession(session, db)).rejects.toThrow("isn't in Lead's program")
    // Moved past each other, and with one of them gone, what was done stays done.
    await editProgram(lead, (p) => moveDay(p, 'd4', -1), db)
    expect(await days()).toMatchObject({ all: ['d3+d4', `d1+d2+${added}`], left: [`d1+d2+${added}`] })
    await editProgram(lead, (p) => removeDay(p, 'd4'), db)
    expect((await days()).left).toEqual([`d1+d2+${added}`])
  })

  it("won't let a program change pull a folded day out from under the workout", async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'classic', days: 2 })
    const session = await startSession([{ profileId: lead, dayId: 'd1+d2' }], 'home', db, 4 * DAY)
    let n = 0
    const add = () => editProgram(lead, (p) => addDay(p, () => `new${++n}`), db)
    await expect(add()).rejects.toThrow('partway through that day')
    await discardSession(session, db)
    await add()
    expect((await loadWeekOverview(lead, db)).pending).toHaveLength(2)
  })

  it('save accessories from a folded day as a group on one of its days', async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'classic', days: 2 })
    const group = { name: 'Easy arms', items: [{ exerciseId: 'db-curl', sets: 2, reps: [8, 12] as [number, number] }] }
    const id = await saveAccessoryGroup(lead, 'd3+d4', group, db)
    expect((await loadWeekOverview(lead, db)).program!.days[0]!.groups).toEqual([{ ...group, id }])
  })

  it('can change style and days until the week is under way', async () => {
    const db = freshDb()
    const lead = await toDeload(db, { style: 'forever', days: 4 })
    const week = (await currentWeek(lead, db))!
    expect(await canChangeDeload(week, db)).toBe(true)
    await setDeloadChoice(week.id, { style: 'classic', days: 2 }, db)
    expect((await currentWeek(lead, db))?.deload).toEqual({ style: 'classic', days: 2 })
    await setDeloadChoice(week.id, { style: 'classic', days: 9 }, db)
    expect((await currentWeek(lead, db))?.deload?.days).toBe(4) // not an option: the program's own
    // Skipped, then not after all, is where it started.
    await setDayStatus(week.id, 'd3', 'skipped', db)
    expect(await canChangeDeload((await currentWeek(lead, db))!, db)).toBe(false)
    await setDayStatus(week.id, 'd3', 'pending', db)
    expect(await canChangeDeload((await currentWeek(lead, db))!, db)).toBe(true)
    await startSession([{ profileId: lead, dayId: 'd3' }], 'home', db, 4 * DAY)
    await expect(setDeloadChoice(week.id, { style: 'tens', days: 4 }, db)).rejects.toThrow('under way')
  })
})

describe('deloads on the charts', () => {
  const s = (id: string, weekId: string, weight: number, reps: number) => ({
    id,
    exerciseId: 'bench-press',
    sessionId: weekId,
    weekId,
    weight,
    reps,
    warmup: false,
    at: Number(id),
  })
  const sets = [s('1', 'w1', 200, 5), s('2', 'dl', 120, 5), s('3', 'w3', 205, 5)]

  it('leave the e1RM line, so a light week isn’t a drop', () => {
    expect(e1rmSeries(outsideWeeks(sets, new Set(['dl'])), 'bench-press', 'week').map((p) => p.weight)).toEqual([200, 205])
    expect(outsideWeeks(sets, new Set())).toHaveLength(3)
  })

  it('stay in the volume bars, marked', () => {
    const weeks = [
      { id: 'w1', number: 1, type: 'normal' },
      { id: 'dl', number: 2, type: 'deload' },
    ]
    expect(weeklyVolume(sets, weeks, findExercise).map((w) => w.deload)).toEqual([false, true])
  })
})
