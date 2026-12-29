import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findExercise, setCustomExercises } from '../src/data/exercises.ts'
import { FIVE_THREE_ONE_BBB, NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme, setCustomSchemes } from '../src/data/schemes.ts'
import { addAccessory } from '../src/db/accessories.ts'
import { exportBackup, importBackup } from '../src/db/backup.ts'
import { loadConditioning } from '../src/db/conditioning.ts'
import { newId, type EntryRow, type WigwamDb } from '../src/db/db.ts'
import { loadFollowDay } from '../src/db/followDay.ts'
import { acceptInvitation, createGroup, invite } from '../src/db/group.ts'
import { loadPastWorkout } from '../src/db/history.ts'
import { addCustomExercise, setRating, toNewExercise } from '../src/db/library.ts'
import { logSet, setFromPlan, setMaxOut, swapExercise } from '../src/db/logging.ts'
import { loadStart, loadWeekPage } from '../src/db/overview.ts'
import { editProgram } from '../src/db/programs.ts'
import { addRestriction } from '../src/db/restrictions.ts'
import { activeSession, deleteSession, discardSession, finishSession, reopenSession, startSession } from '../src/db/sessions.ts'
import { joinWorkout, loadTogether } from '../src/db/together.ts'
import { canChangeDeload, currentWeek, ensureFirstWeek, loadWeekReview, startWeeks } from '../src/db/weeks.ts'
import { bestBetween } from '../src/engine/challenges.ts'
import { isApart, weekDay } from '../src/engine/extra.ts'
import { closestDay, followable, movedTms, numbersFor, sameLifts, type DayPlan } from '../src/engine/follow.ts'
import type { WeekType } from '../src/engine/plan.ts'
import { addMainSlot, addPinned, removeDay, updateMainSlot } from '../src/engine/programEdit.ts'
import type { NowTraining } from '../src/engine/together.ts'
import { Garage, type GaragePhone } from './garage.ts'
import { freshDb, lifts, planFor } from './helpers.ts'

const DAY = 86_400_000
const NOW = 1_800_000_000_000
const day = (program: typeof NSUNS_4DAY, id: string) => program.days.find((d) => d.id === id)!

describe('which day it is most like', () => {
  const closest = (id: string) => closestDay(FIVE_THREE_ONE_BBB.days, day(NSUNS_4DAY, id), findExercise)?.mains[0]!.exerciseId

  it('is the one with the same lifts, the first of them above all', () => {
    expect(closest('d1')).toBe('bench-press')
    expect(closest('d2')).toBe('squat')
    expect(closest('d3')).toBe('overhead-press')
    expect(closest('d4')).toBe('deadlift')
  })

  it('goes by the kind of lift when none are the same, and there is none without days', () => {
    const incline = { ...day(NSUNS_4DAY, 'd1'), mains: [{ id: 'x', exerciseId: 'trap-bar-deadlift', tier: 'T1' as const, schemeId: '531-main', warmups: true }] }
    expect(closestDay(FIVE_THREE_ONE_BBB.days, incline, findExercise)?.mains[0]!.exerciseId).toBe('deadlift')
    expect(closestDay([], incline, findExercise)).toBeUndefined()
  })

  it('knows when the lifts are the very same', () => {
    expect(sameLifts(day(NSUNS_4DAY, 'd1'), day(NSUNS_4DAY, 'd1'))).toBe(true)
    expect(sameLifts(day(NSUNS_4DAY, 'd1'), day(FIVE_THREE_ONE_BBB, 'd3'))).toBe(false)
  })
})

describe('what the weights go by', () => {
  const set = (exerciseId: string, weight: number, reps: number, at: number, weekId = 'w') => ({ exerciseId, weight, reps, at, weekId, warmup: false })
  const numbers = (over: Partial<Parameters<typeof numbersFor>[0]> = {}) =>
    numbersFor({
      day: day(NSUNS_4DAY, 'd3'),
      schemes: findScheme,
      program: FIVE_THREE_ONE_BBB,
      known: findScheme,
      tms: { 'overhead-press': 120, 'bench-press': 200 },
      tmAt: {},
      history: [set('overhead-press', 100, 5, NOW - DAY), set('bench-press', 100, 5, NOW - DAY)],
      now: NOW,
      ...over,
    })
  const only = (tm: string) => ({ ...FIVE_THREE_ONE_BBB, days: FIVE_THREE_ONE_BBB.days.filter((d) => d.mains[0]!.exerciseId === tm) })

  it('is the TM, also the one another lift borrows', () => {
    expect(numbers()).toEqual([
      { exerciseId: 'overhead-press', lifts: ['overhead-press'], lb: 120 },
      { exerciseId: 'bench-press', lifts: ['incline-bench-press'], lb: 200 },
    ])
  })

  it('is 90% of the best recent e1RM for a TM their program does not use, deloads left out', () => {
    const [, bench] = numbers({
      program: only('overhead-press'),
      history: [set('bench-press', 150, 6, NOW - 9 * DAY), set('bench-press', 155, 1, NOW - DAY), set('bench-press', 300, 1, NOW - DAY, 'deload')],
      deloadWeeks: new Set(['deload']),
    })
    // 150 × 6 is 180, and 90% of that 162.
    expect(bench).toMatchObject({ lb: 160, from: { weight: 150, reps: 6 } })
    expect(bench!.lighter).toBeUndefined()
  })

  it('is nothing for a lift never done', () => {
    expect(numbers({ program: only('overhead-press'), history: [] })[1]).toEqual({ exerciseId: 'bench-press', lifts: ['incline-bench-press'] })
  })

  it('is less after weeks away from the lift, once', () => {
    const old = [set('overhead-press', 100, 5, NOW - 50 * DAY)]
    expect(numbers({ history: old })[0]).toMatchObject({ lb: 110, lighter: { weeks: 7, pct: 10 } })
    // Changed by hand, or gone through at Start Week, since.
    expect(numbers({ history: old, tmAt: { 'overhead-press': NOW - DAY } })[0]!.lb).toBe(120)
    expect(numbers({ history: old, weekStartedAt: NOW - DAY })[0]!.lb).toBe(120)
    expect(numbers({ program: only('bench-press'), history: [set('overhead-press', 150, 6, NOW - 50 * DAY)] })[0]!.lb).toBe(145)
  })

  it('only moves a TM that both programs move the same way, at the TM itself', () => {
    const moved = (theirs: typeof NSUNS_4DAY, mine: typeof NSUNS_4DAY, bench = 200, ownWeek: WeekType = 'normal', theirWeek: WeekType = 'normal') =>
      movedTms({
        day: theirs.days.find((d) => d.mains[0]!.exerciseId === 'bench-press')!,
        schemes: findScheme,
        program: mine,
        known: findScheme,
        tms: { 'bench-press': 200, 'overhead-press': 120 },
        numbers: { 'bench-press': bench, 'overhead-press': 120 },
        ownWeek,
        theirWeek,
      })
    expect(moved(NSUNS_4DAY, NSUNS_4DAY)).toEqual(['bench-press'])
    expect(moved(FIVE_THREE_ONE_BBB, FIVE_THREE_ONE_BBB)).toEqual(['bench-press'])
    expect(moved(NSUNS_4DAY, FIVE_THREE_ONE_BBB)).toEqual([])
    expect(moved(FIVE_THREE_ONE_BBB, NSUNS_4DAY)).toEqual([])
    expect(moved(NSUNS_4DAY, NSUNS_4DAY, 205)).toEqual([])
    expect(moved(NSUNS_4DAY, FIVE_THREE_ONE_BBB, 200, 'tmTest')).toEqual(['bench-press'])
    // Their test, in a normal week of your own.
    expect(moved(NSUNS_4DAY, NSUNS_4DAY, 200, 'normal', 'tmTest')).toEqual([])
  })
})

describe('whether a day can be done here', () => {
  const plan: DayPlan = { of: { profileId: 'a', name: 'Ann' }, day: day(NSUNS_4DAY, 'd1'), schemes: ['nsuns-t1-bench', 'nsuns-t2-ohp'].map((id) => findScheme(id)!), weekType: 'normal', waveIndex: 0, weeksRun: {} }
  it('says which phone needs the update', () => {
    expect(followable({ plan, exercises: [] }, findExercise)).toBe('yes')
    expect(followable({ exercises: [] }, findExercise)).toBe('theirs')
    expect(followable({ extra: true, exercises: [] }, findExercise)).toBe('nothing')
    expect(followable({ plan, exercises: [] }, (id) => (id === 'bench-press' ? undefined : findExercise(id)))).toBe('mine')
    expect(followable({ plan: { ...plan, schemes: [] }, exercises: [] }, findExercise)).toBe('mine')
  })
})

let garage: Garage
let ann: GaragePhone // nSuns
let bo: GaragePhone // 5/3/1
let cy: GaragePhone // nSuns
let clock: number

beforeEach(async () => {
  clock = NOW
  garage = new Garage()
  ann = await garage.person('Ann', undefined, 'nsuns-4day')
  bo = await garage.person('Bo', lifts(150, 200, 90, 250), '531-bbb-4day')
  cy = await garage.person('Cy', lifts(100, 150, 60, 200))
  const id = await createGroup('Garage', ann.db)
  for (const p of [bo, cy]) await invite(id, { name: 'X', email: p.account }, ann.db)
  await meet()
  for (const p of [bo, cy]) await acceptInvitation(id, p.db)
  await meet()
  // Set up long ago, but in the middle of training.
  for (const p of [ann, bo, cy]) await ensureFirstWeek(p.me, p.db, clock)
  garage.refused = 0
})
afterEach(() => {
  setCustomExercises([])
  setCustomSchemes([])
  expect(garage.refused).toBe(0)
})

const meet = () => garage.meet(++clock, ann, bo, cy)
const start = async (p: GaragePhone, dayId = 'd1') => {
  const id = await startSession([{ profileId: p.me, dayId }], 'home', p.db, ++clock)
  await meet()
  return id
}
const entryOf = async (p: GaragePhone): Promise<EntryRow> => (await p.db.entries.where('sessionId').equals((await activeSession(p.db))!.id).first())!
const seen = async (p: GaragePhone, name = 'Ann'): Promise<NowTraining> => (await loadTogether(p.db, clock)).joinable.flat().find((x) => x.name === name)!
const preview = async (p: GaragePhone, name?: string) => (await loadFollowDay(p.me, await seen(p, name), p.db, clock))!
/** Joins and does their day. */
async function follow(p: GaragePhone, countsAs?: string, typed: Record<string, number> = {}, name?: string): Promise<string> {
  const people = (await loadTogether(p.db, clock)).joinable[0]!
  const person = await seen(p, name)
  const { numbers } = await preview(p, name)
  const lb = { ...Object.fromEntries(numbers.flatMap((n) => (n.lb === undefined ? [] : [[n.exerciseId, n.lb] as const]))), ...typed }
  const choice = { plan: person.plan!, numbers: lb, exercises: person.exercises, ...(countsAs ? { countsAs } : {}) }
  const id = await joinWorkout({ profileId: p.me, follow: choice }, people, true, p.db, ++clock)
  await meet()
  return id
}
const slotsOf = async (p: GaragePhone) => (await planFor(p.db, p.me, (await entryOf(p)).id)).slots
const weights = async (p: GaragePhone, slot = 0) => (await slotsOf(p))[slot]!.sets.map((s) => s.weight)
/** Every set as planned, with this many reps on the + sets. */
async function doAll(p: GaragePhone, plus = 5) {
  const entry = await entryOf(p)
  for (const slot of await slotsOf(p)) {
    for (const [i, s] of slot.sets.entries()) {
      await logSet(setFromPlan(entry, slot, i, s, { weight: s.weight ?? 45, reps: s.amrap ? plus : (s.repsMax ?? s.reps) }), undefined, p.db, ++clock)
    }
  }
}
const finish = async (p: GaragePhone, id: string) => finishSession(id, p.db, ++clock)
const days = async (p: GaragePhone) => (await currentWeek(p.me, p.db))!.days
const proposals = async (p: GaragePhone) =>
  Object.fromEntries((await loadWeekReview(p.me, p.db, clock))!.proposals.map((x) => [x.exerciseId, `${x.reason} ${x.proposed - x.current}`]))
const nextWeek = async (p: GaragePhone, type: WeekType) =>
  startWeeks([{ profileId: p.me, type, tms: [], ...(type === 'deload' ? { deload: { style: 'classic' as const, days: 4 } } : {}) }], p.db, ++clock)
const everything = async (db: WigwamDb) => JSON.stringify([await db.entries.toArray(), await db.weeks.toArray()])

describe('doing someone else’s day', () => {
  it('is their sets and percentages at your own weights, and one of your days once it is done', async () => {
    await start(ann)
    expect((await preview(bo)).closest).toBe('d3')
    const id = await follow(bo, 'd3')
    // nSuns bench off Bo's 150.
    expect(await weights(bo)).toEqual([115, 130, 145, 135, 130, 120, 115, 105, 100])
    expect((await slotsOf(bo)).map((s) => s.exerciseId)).toEqual(['bench-press', 'overhead-press'])
    expect(await days(bo)).toEqual({})
    expect((await loadWeekPage(bo.me, bo.db))!.training).toBe('d3')
    await doAll(bo)
    await finish(bo, id)
    expect(await days(bo)).toEqual({ d3: 'done' })
    expect((await loadPastWorkout(id, bo.db)).people[0]!.name).toBe("Ann's Day 1: Bench/OHP")
    expect((await loadWeekPage(bo.me, bo.db))!).toMatchObject({ doneIn: { d3: id }, extras: [] })
    expect((await loadConditioning(bo.me, bo.db, clock))!.week.dayDoneAt['d3']).toBeDefined()
  })

  it('leaves the week alone on top of it, and never writes an extra day into it', async () => {
    await start(ann)
    const id = await follow(bo)
    await doAll(bo)
    await finish(bo, id)
    expect(await days(bo)).toEqual({})
    expect((await loadWeekPage(bo.me, bo.db))!.extras).toHaveLength(1)
    expect((await loadStart(bo.me, bo.db)).overview.pending).toHaveLength(4)
  })

  it('holds the TM when the programs move it differently, both ways round', async () => {
    await start(ann)
    let id = await follow(bo, 'd3')
    await doAll(bo, 10)
    await finish(bo, id)
    expect(await proposals(bo)).toMatchObject({ 'bench-press': 'midCycle 0', 'overhead-press': 'midCycle 0' })
    await discardSession((await activeSession(ann.db))!.id, ann.db)
    await meet()
    await start(bo, 'd1')
    id = await joinDay(ann, 'Bo', 'd3')
    await doAll(ann, 10)
    await finish(ann, id)
    expect(await proposals(ann)).toMatchObject({ 'overhead-press': 'skipped 0' })
  })
  const joinDay = (p: GaragePhone, name: string, countsAs?: string) => follow(p, countsAs, {}, name)

  it('moves the TM with the same kind of 1+ set, unless the number was changed', async () => {
    await start(ann, 'd2')
    const id = await follow(cy, 'd2')
    await doAll(cy, 6)
    await finish(cy, id)
    expect(await proposals(cy)).toMatchObject({ squat: 'progression 15', deadlift: 'skipped 0' })
    await deleteSession(id, cy.db, ++clock)
    expect(await days(cy)).toEqual({})
    await meet()
    const again = await follow(cy, 'd2', { squat: 140 })
    await doAll(cy, 6)
    await finish(cy, again)
    expect(await proposals(cy)).toMatchObject({ squat: 'skipped 0' })
  })

  it('keeps a T2 you raised yourself when a number was only for today', async () => {
    const own = async () => {
      await start(cy)
      const at = (await weights(cy, 1))[0]!
      const id = (await activeSession(cy.db))!.id
      await doAll(cy)
      await finish(cy, id)
      await nextWeek(cy, 'normal')
      return at
    }
    const first = await own()
    const second = await own()
    expect(second).toBeGreaterThan(first)
    await start(ann)
    const id = await follow(cy, undefined, { 'overhead-press': 45 })
    expect((await weights(cy, 1))[0]).toBeLessThan(second)
    await doAll(cy)
    await finish(cy, id)
    await start(cy)
    expect((await weights(cy, 1))[0]).toBeGreaterThan(second)
  })

  it('does not take their TM test for one of yours', async () => {
    await nextWeek(ann, 'tmTest')
    await start(ann)
    const id = await follow(cy, 'd1')
    await doAll(cy, 2)
    await finish(cy, id)
    const tests = (await cy.db.sets.toArray()).filter((s) => s.tmTest)
    expect(tests.length).toBeGreaterThan(0)
    expect(tests.every((s) => s.holdsTm)).toBe(true)
  })

  it('keeps your deload as it is once someone else’s day is under way, on top or not', async () => {
    await nextWeek(bo, 'deload')
    await start(ann)
    expect(await canChangeDeload((await currentWeek(bo.me, bo.db))!, bo.db)).toBe(true)
    await follow(bo)
    expect(await canChangeDeload((await currentWeek(bo.me, bo.db))!, bo.db)).toBe(false)
  })

  it('goes by where the other one is in their cycle', async () => {
    await nextWeek(bo, 'normal')
    await start(bo, 'd3')
    await follow(cy, undefined, {}, 'Bo')
    // The 3s week, off Cy's 100.
    expect(await weights(cy)).toEqual([70, 80, 90])
    expect((await slotsOf(cy))[0]!.wave).toBe('3s week')
  })

  it('stays easy in your own deload, and is light in theirs without your accessories following', async () => {
    await nextWeek(bo, 'deload')
    await start(ann)
    await follow(bo, 'd3')
    expect(await weights(bo)).toEqual([60, 75, 90])
    await discardSession((await activeSession(bo.db))!.id, bo.db)
    await discardSession((await activeSession(ann.db))!.id, ann.db)
    await nextWeek(ann, 'deload')
    await editProgram(ann.me, (p) => addPinned(p, 'd1', 'db-lateral-raise', newId), ann.db)
    await start(ann)
    await follow(cy)
    expect(await weights(cy)).toEqual([45, 50, 60])
    const raise = (await slotsOf(cy)).find((s) => s.exerciseId === 'db-lateral-raise')!
    expect(raise.sets).toHaveLength(findExercise('db-lateral-raise')!.sets)
  })

  it('leaves the 5 × 10 out on an easy week of your own, as your program would', async () => {
    await nextWeek(cy, 'tmTest')
    await start(bo, 'd3')
    const id = await follow(cy, 'd1', {}, 'Bo')
    expect(await slotsOf(cy)).toHaveLength(1)
    expect(await weights(cy)).toEqual([70, 80, 90, 100])
    await doAll(cy)
    await finish(cy, id)
    expect(await proposals(cy)).toMatchObject({ 'bench-press': 'tmTestPassed 0' })
  })

  it('needs something to go by for every lift', async () => {
    await editProgram(ann.me, (p) => addMainSlot(p, 'd1', { exerciseId: 'front-squat', tier: 'T3', schemeId: '531-bbb', warmups: false }, newId), ann.db)
    await start(ann)
    expect((await preview(bo)).numbers.at(-1)).toEqual({ exerciseId: 'front-squat', lifts: ['front-squat'] })
    await expect(follow(bo, 'd3')).rejects.toThrow('weight to go by')
    expect(await activeSession(bo.db)).toBeUndefined()
    await follow(bo, 'd3', { 'front-squat': 100 })
    expect(await weights(bo, 2)).toEqual([50, 50, 50, 50, 50])
  })

  it('is refused once the day it would count as is done', async () => {
    const own = await start(bo, 'd3')
    await doAll(bo)
    await finish(bo, own)
    await start(ann)
    expect((await preview(bo)).closest).not.toBe('d3')
    await expect(follow(bo, 'd3')).rejects.toThrow('already done')
    expect(await activeSession(bo.db)).toBeUndefined()
  })

  it('changes nothing when the other one changes their program or leaves', async () => {
    const theirs = await start(ann)
    await follow(bo, 'd3')
    const before = await weights(bo)
    await editProgram(ann.me, (p) => updateMainSlot(p, 'd1-t1', { schemeId: '531-bbb' }), ann.db)
    await meet()
    await discardSession(theirs, ann.db)
    await meet()
    expect(await weights(bo)).toEqual(before)
  })

  it('keeps its numbers as sets are logged, and through a backup', async () => {
    await start(ann)
    await follow(bo, 'd3')
    const before = await weights(bo)
    await doAll(bo, 10)
    expect(await weights(bo)).toEqual(before)
    const file = await exportBackup(bo.db)
    const other = freshDb()
    await importBackup(file, other)
    expect((await other.entries.toArray())[0]!.follow).toEqual((await entryOf(bo)).follow)
  })

  it('goes back to to-do when it is deleted, and opens again', async () => {
    await start(ann)
    const id = await follow(bo, 'd3')
    await doAll(bo)
    await finish(bo, id)
    await reopenSession(id, bo.db, ++clock)
    expect(await days(bo)).toEqual({})
    await finish(bo, id)
    expect(await days(bo)).toEqual({ d3: 'done' })
    await deleteSession(id, bo.db, ++clock)
    expect(await days(bo)).toEqual({})
  })

  it('leaves no trace when it is cancelled', async () => {
    await start(ann)
    const before = await everything(bo.db)
    const id = await follow(bo, 'd3')
    await discardSession(id, bo.db)
    expect(JSON.parse(await everything(bo.db))[0]).toEqual(JSON.parse(before)[0])
    expect(await days(bo)).toEqual({})
  })

  it('lets your own program change meanwhile, all but the day it counts as', async () => {
    await start(ann)
    await follow(bo, 'd3')
    await doAll(bo)
    await editProgram(bo.me, (p) => updateMainSlot(p, 'd3-t2', { schemeId: '531-bbs' }), bo.db)
    await editProgram(bo.me, (p) => removeDay(p, 'd2'), bo.db)
    await expect(editProgram(bo.me, (p) => removeDay(p, 'd3'), bo.db)).rejects.toThrow('partway through')
  })

  it('can be joined in turn, as the same day', async () => {
    await start(ann)
    await follow(bo, 'd3')
    const passed = await seen(cy, 'Bo')
    expect(passed.extra).toBeUndefined()
    expect(passed.plan).toMatchObject({ of: { name: 'Ann' } })
    await follow(cy, undefined, {}, 'Bo')
    expect(await weights(cy)).toHaveLength(9)
  })

  it('shares accessories like any day they do together', async () => {
    await start(ann)
    await addAccessory((await entryOf(ann)).id, 'db-curl', { forFollowers: true }, ann.db)
    await meet()
    await follow(bo, 'd3')
    await addAccessory((await entryOf(ann)).id, 'db-lateral-raise', { forFollowers: true }, ann.db)
    await meet()
    expect((await entryOf(bo)).accessories.map((a) => a.exerciseId)).toEqual(['db-curl', 'db-lateral-raise'])
    await addAccessory((await entryOf(bo)).id, 'hanging-leg-raise', { forFollowers: true }, bo.db)
    await meet()
    expect((await entryOf(ann)).accessories.map((a) => a.exerciseId)).toContain('hanging-leg-raise')
  })

  it('leaves out what comes with the day if it does not suit you, and points out the lifts', async () => {
    for (const id of ['db-lateral-raise', 'db-curl']) await editProgram(ann.me, (p) => addPinned(p, 'd1', id, newId), ann.db)
    await setRating(bo.me, 'db-lateral-raise', { hidden: true }, bo.db)
    await addRestriction(bo.me, { name: 'Shoulder', muscles: [], patterns: ['verticalPush'], tags: [], lowerBack: false }, undefined, bo.db)
    await start(ann)
    expect((await preview(bo)).against).toEqual(['overhead-press'])
    await follow(bo, 'd3')
    expect((await entryOf(bo)).accessories.map((a) => a.exerciseId)).toEqual(['db-curl'])
  })

  it('brings along exercises and schemes the other one made', async () => {
    const made = await addCustomExercise({ ...toNewExercise(findExercise('front-squat')!), name: 'Belt squat' }, ann.db)
    const scheme = { kind: 'percent' as const, id: 'custom-x', name: 'Two hard sets', sets: [{ pct: 80, reps: 3 }, { pct: 90, reps: 3 }] }
    setCustomSchemes([scheme])
    await editProgram(ann.me, (p) => addMainSlot(p, 'd1', { exerciseId: made.id, tier: 'T3', schemeId: scheme.id, warmups: false }, newId), ann.db)
    await start(ann)
    // Bo's phone has never heard of either.
    ann.open = false
    setCustomSchemes([])
    setCustomExercises([])
    await follow(bo, 'd3', { [made.id]: 200 })
    expect(await weights(bo, 2)).toEqual([160, 180])
    expect(await bo.db.exercises.count()).toBe(1)
  })

  it('can be swapped like any lift, but not made a 1RM day', async () => {
    await start(ann)
    await follow(bo, 'd3')
    const entry = await entryOf(bo)
    const slot = (await slotsOf(bo))[1]!
    await swapExercise(entry.id, slot.slotId, 'squat', bo.db)
    expect((await slotsOf(bo))[1]).toMatchObject({ exerciseId: 'squat', tm: 200 })
    await expect(setMaxOut(entry.id, (await slotsOf(bo))[0]!.slotId, {}, bo.db)).rejects.toThrow()
  })

  it('tells the others whose TM the percentages are of, and never what it is', async () => {
    await start(ann, 'd2')
    const { plan } = await seen(bo)
    expect(plan!.day.mains[1]!.tmExerciseId).toBe('deadlift')
    expect(plan!.schemes[0]!.id).toBe('nsuns-t1-squat')
    // Ann's TMs, which are also on her card.
    expect(JSON.stringify(plan)).not.toMatch(/\b(200|250|120|300)\b/)
    expect(JSON.stringify(plan)).not.toContain('"tm"')
  })

  it('counts in a challenge when it stands in for one of your days', async () => {
    await start(ann)
    const counted = await follow(bo, 'd3')
    await doAll(bo)
    await finish(bo, counted)
    const best = async () => bestBetween(await bo.db.sets.toArray(), 'bench-press', NOW, clock, new Set())
    expect(await best()).toBeDefined()
    await deleteSession(counted, bo.db, ++clock)
    await meet()
    await finish(bo, await follow(bo).then(async (id) => (await doAll(bo), id)))
    expect(await best()).toBeUndefined()
  })
})

it('knows which day of the week a workout does', () => {
  expect(weekDay({ dayId: 'd1' })).toBe('d1')
  expect(weekDay({ dayId: 'extra:1' })).toBeUndefined()
  expect(weekDay({ dayId: 'extra:1', follow: { countsAs: 'd2' } })).toBe('d2')
  expect([isApart({ dayId: 'extra:1' }), isApart({ dayId: 'extra:1', follow: {} }), isApart({ dayId: 'd1' })]).toEqual([true, false, false])
})
