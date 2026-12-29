import { describe, expect, it } from 'vitest'
import { ACTIVITIES, CONDITIONING_KINDS } from '../src/data/conditioning.ts'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import { PRESETS } from '../src/data/presets.ts'
import { RESTRICTION_PRESETS } from '../src/data/restrictionPresets.ts'
import { exportBackup, importBackup, parseBackup } from '../src/db/backup.ts'
import { deleteConditioning, loadConditioning, saveConditioning, setConditioningPrefs } from '../src/db/conditioning.ts'
import { addRestriction } from '../src/db/restrictions.ts'
import { startSession } from '../src/db/sessions.ts'
import { currentWeek, loadWeekOverview, loadWeekReview, restartWeek, setDayStatus, skipDay, startWeeks } from '../src/db/weeks.ts'
import {
  activitiesFor,
  conditioningTime,
  DEFAULT_CONDITIONING,
  matchConditioning,
  nextConditioning,
  planConditioning,
  withSuggestions,
  type Effort,
  type WeekSoFar,
} from '../src/engine/conditioning.ts'
import type { DayStatus } from '../src/engine/week.ts'
import { addLeader, doWorkout, freshDb, lifts, THEN } from './helpers.ts'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const nsuns = PRESETS.find((p) => p.id === 'nsuns-4day')!
const bbb = PRESETS.find((p) => p.id === '531-bbb-4day')!
const plan = (days = nsuns.days, type: 'normal' | 'deload' | 'tmTest' = 'normal', prefs = {}) =>
  planConditioning(days, type, { ...DEFAULT_CONDITIONING, ...prefs }, findExercise).map((s) => `${s.effort} ${s.after}`)

describe("where a week's conditioning goes", () => {
  it('puts the hard one after squats, with an upper day next, and easy ones after upper days', () => {
    // Bench/OHP, squat/sumo, OHP/incline, deadlift/front squat.
    expect(plan()).toEqual(['easy d1', 'hard d2', 'easy d3'])
  })

  it('uses the other leg day for a second hard one', () => {
    expect(plan(undefined, 'normal', { hard: 2, easy: 1 })).toEqual(['easy d1', 'hard d2', 'hard d4'])
  })

  it('spreads out before doubling up', () => {
    expect(plan(undefined, 'normal', { hard: 1, easy: 4 })).toEqual(['easy d1', 'easy d1', 'hard d2', 'easy d3', 'easy d4'])
  })

  it('never puts a hard one after an upper day while a leg day is free', () => {
    for (const { days } of PRESETS) {
      const legs = days.filter((d) => findExercise(d.mains[0]!.exerciseId)!.region === 'lower').map((d) => `hard ${d.id}`)
      expect(legs).toContain(plan(days).find((s) => s.startsWith('hard')))
    }
  })

  it('is easy only on deload and TM-test weeks', () => {
    expect(plan(bbb.days, 'deload').every((s) => s.startsWith('easy'))).toBe(true)
    expect(plan(bbb.days, 'tmTest')).toHaveLength(2)
  })

  it('plans nothing when nothing is picked, and copes with a program that has no days', () => {
    expect(plan(undefined, 'normal', { kinds: [] })).toEqual([])
    expect(plan([])).toEqual(['hard undefined', 'easy undefined', 'easy undefined'])
  })
})

describe('what counts for what', () => {
  const planned = planConditioning(nsuns.days, 'normal', DEFAULT_CONDITIONING, findExercise)
  const row = (id: string, effort: Effort, at: number) => ({ id, effort, at, activity: 'walk', minutes: 30 })

  it('matches effort to effort, and the rest is on top', () => {
    const { slots, extra } = matchConditioning(planned, [row('a', 'easy', 1), row('b', 'hard', 2), row('c', 'easy', 3), row('d', 'easy', 4)], {})
    expect(slots.map((s) => s.done?.id)).toEqual(['a', 'b', 'c'])
    expect(extra.map((r) => r.id)).toEqual(['d'])
  })

  it('goes to the session whose lifting day it followed', () => {
    // The one after day 1 was missed; this came after day 3.
    const { slots } = matchConditioning(planned, [row('a', 'easy', 50)], { d1: 10, d2: 20, d3: 40 })
    expect(slots.map((s) => s.done?.id)).toEqual([undefined, undefined, 'a'])
  })
})

describe('when it fits', () => {
  const planned = planConditioning(nsuns.days, 'normal', DEFAULT_CONDITIONING, findExercise)
  const [easy, hard] = planned
  const week = (statuses: Record<string, DayStatus>, dayDoneAt: Record<string, number>, now: number): WeekSoFar => ({
    days: nsuns.days,
    statuses,
    dayDoneAt,
    now,
    lookup: findExercise,
  })

  it('starts with the easy one after day 1', () => {
    const fresh = week({}, {}, 0)
    expect(nextConditioning(planned, fresh)).toBe(easy)
    expect(conditioningTime(easy!, fresh)).toMatchObject({ when: 'later', after: { id: 'd1' }, next: { id: 'd2' } })
  })

  it('puts the hard one first right after squats, over an easy one left behind', () => {
    const squatsDone = week({ d1: 'done', d2: 'done' }, { d1: 0, d2: 2 * DAY }, 2 * DAY + HOUR)
    expect(nextConditioning(planned, squatsDone)).toBe(hard)
    expect(conditioningTime(hard!, squatsDone)).toEqual({ when: 'today' })
  })

  it('asks for a day off before more squats or deadlifts', () => {
    const later = week({ d1: 'done', d2: 'done', d3: 'done' }, { d2: 0 }, 3 * DAY)
    expect(conditioningTime(hard!, later)).toMatchObject({ when: 'between', next: { id: 'd4' }, legsNext: true })
    expect(conditioningTime(hard!, week({ d1: 'done', d2: 'done' }, { d2: 0 }, DAY))).toMatchObject({ next: { id: 'd3' }, legsNext: false })
  })

  it('still fits after a skipped day, and has all week once the lifting is done', () => {
    const allOver = week({ d1: 'done', d2: 'skipped', d3: 'done', d4: 'done' }, {}, 9 * DAY)
    expect(conditioningTime(hard!, allOver)).toEqual({ when: 'between', legsNext: false })
  })
})

describe('what to do', () => {
  const input = { kinds: DEFAULT_CONDITIONING.kinds, equipment: new Set(HOME_GYM.equipment), restrictions: [], lastDone: new Map<string, number>() }

  it('has something easy and something hard for every kind on its own', () => {
    for (const { id } of CONDITIONING_KINDS) {
      for (const effort of ['easy', 'hard'] as const) {
        expect(activitiesFor(effort, ACTIVITIES, { ...input, kinds: [id] }), `${id} ${effort}`).not.toEqual([])
      }
    }
    expect(new Set(ACTIVITIES.map((a) => a.id)).size).toBe(ACTIVITIES.length)
  })

  it('takes turns, longest ago first', () => {
    const lastDone = new Map([['walk', 9], ['easy-bike', 5]])
    const names = activitiesFor('easy', ACTIVITIES, { ...input, lastDone }).map((a) => a.id)
    expect(names.slice(-2)).toEqual(['easy-bike', 'walk'])
  })

  it('leaves out what a restriction or the garage rules out', () => {
    const hard = (ruleId: string) => {
      const { rule } = RESTRICTION_PRESETS.find((p) => p.id === ruleId)!
      return activitiesFor('hard', ACTIVITIES, { ...input, restrictions: [{ ...rule, id: 'r' }] }).map((a) => a.id)
    }
    expect(hard('knees')).not.toContain('hill-sprints')
    expect(hard('knees')).toContain('bike-intervals')
    expect(hard('lower-back')).not.toContain('kb-swings')
    expect(hard('lower-back')).toContain('hill-sprints')
    expect(activitiesFor('hard', ACTIVITIES, { ...input, equipment: new Set() }).map((a) => a.id)).not.toContain('kb-swings')
  })

  it('gives each session its own, and stands aside when nothing fits', () => {
    const slots = planConditioning(nsuns.days, 'normal', DEFAULT_CONDITIONING, findExercise)
    const easy = activitiesFor('easy', ACTIVITIES, input)
    const suggested = withSuggestions(slots, { easy, hard: [] })
    expect(suggested.map((s) => s.suggestion?.id)).toEqual(['walk', undefined, 'easy-bike'])
  })
})

describe('logging it', () => {
  const TMS = lifts(200, 300, 120, 400)
  const walk = (id: string, at: number) => ({ id, activity: 'walk', effort: 'easy' as const, minutes: 40, at })

  it('is saved once however many times it is tapped, and can be changed or deleted', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    await Promise.all([saveConditioning(lead, walk('c1', 1_000), db), saveConditioning(lead, walk('c1', 1_000), db)])
    expect(await db.conditioning.count()).toBe(1)
    expect((await loadConditioning(lead, db, 2_000))!.today).toMatchObject({ activity: 'walk', minutes: 40 })
    await saveConditioning(lead, { ...walk('c1', 1_000), minutes: 20, note: ' With the dog ' }, db)
    expect(await db.conditioning.get('c1')).toMatchObject({ minutes: 20, note: 'With the dog' })
    await deleteConditioning('c1', db)
    expect((await loadConditioning(lead, db, 2_000))!.slots.some((s) => s.done)).toBe(false)
    await expect(saveConditioning(lead, { ...walk('c2', 1_000), minutes: 0 }, db)).rejects.toThrow('minutes')
  })

  it('never finishes a week, holds one up or moves a TM', async () => {
    const run = async (withCardio: boolean) => {
      const db = freshDb()
      const lead = await addLeader(db, 'Lead', TMS)
      for (const [i, dayId] of ['d1', 'd2', 'd3', 'd4'].entries()) {
        await doWorkout(db, [{ profileId: lead, dayId, star: 3 }], (i + 1) * DAY)
        if (withCardio && dayId !== 'd4') await saveConditioning(lead, walk(`c${i}`, (i + 1.5) * DAY), db)
        expect((await loadWeekOverview(lead, db)).complete).toBe(dayId === 'd4')
      }
      return (await loadWeekReview(lead, db, THEN))!.proposals
    }
    expect(await run(true)).toEqual(await run(false))
  })

  it('stays with its week: a new one starts from nothing, and a restarted one no longer counts', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    await saveConditioning(lead, walk('c1', DAY), db)
    for (const d of ['d1', 'd2', 'd3', 'd4']) await skipDay(lead, d, db, 2 * DAY)
    await startWeeks([{ profileId: lead, type: 'normal', tms: [] }], db, 3 * DAY)
    await saveConditioning(lead, walk('c2', 4 * DAY), db)
    const doneIds = async () => (await loadConditioning(lead, db, 9 * DAY))!.slots.flatMap((s) => (s.done ? [s.done.id] : []))
    expect(await doneIds()).toEqual(['c2'])
    await restartWeek((await currentWeek(lead, db))!.id, db, 5 * DAY)
    expect(await doneIds()).toEqual(['c1'])
    expect(await db.conditioning.count()).toBe(2)
    // Fixing an old one leaves it in the week it was done.
    const before = (await db.conditioning.get('c2'))!.weekId
    await saveConditioning(lead, { ...walk('c2', 4 * DAY), minutes: 10 }, db)
    expect((await db.conditioning.get('c2'))!.weekId).toBe(before)
  })

  it('says what is next as the week goes on', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 3 }], DAY)
    await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 3 }], 3 * DAY)
    const now = (await loadConditioning(lead, db, 3 * DAY + HOUR))!
    expect(now.next).toMatchObject({ effort: 'hard', after: 'd2', suggestion: { id: 'hill-sprints' } })
    // A workout under way isn't a day done.
    await startSession([{ profileId: lead, dayId: 'd3' }], 'home', db, 5 * DAY)
    expect((await loadConditioning(lead, db, 5 * DAY + HOUR))!.week.dayDoneAt).not.toHaveProperty('d3')
  })

  it('follows the preferences and restrictions', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    await setConditioningPrefs(lead, { kinds: ['running'], hard: 2 }, db)
    let data = (await loadConditioning(lead, db, 1))!
    expect(data.slots.map((s) => s.effort)).toEqual(['easy', 'hard', 'easy', 'hard'])
    expect(data.slots.every((s) => s.suggestion?.kind === 'running')).toBe(true)
    await addRestriction(lead, RESTRICTION_PRESETS.find((p) => p.id === 'knees')!.rule, undefined, db, 1)
    data = (await loadConditioning(lead, db, 2))!
    expect(data.slots).toHaveLength(4)
    expect(data.slots.every((s) => s.suggestion === undefined)).toBe(true)
    await setConditioningPrefs(lead, { kinds: [] }, db)
    expect((await loadConditioning(lead, db, 2))!.slots).toEqual([])
  })

  it('goes into a backup, and an older backup without any still restores', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    await saveConditioning(lead, walk('c1', 1_000), db)
    await setDayStatus((await currentWeek(lead, db))!.id, 'd1', 'done', db, 2_000)
    const file = await exportBackup(db)
    const restored = freshDb()
    await importBackup(parseBackup(JSON.stringify(file)), restored)
    expect(await restored.conditioning.toArray()).toEqual(await db.conditioning.toArray())
    const { conditioning: _, ...older } = file.tables
    await importBackup(parseBackup(JSON.stringify({ ...file, schemaVersion: 6, tables: older })), restored)
    expect((await loadConditioning(lead, restored, 3_000))!.slots).toHaveLength(3)
  })
})
