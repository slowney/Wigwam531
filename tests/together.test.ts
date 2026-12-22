import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setCustomExercises } from '../src/data/exercises.ts'
import { addAccessory, addToSuperset, applyAccessoryGroup, removeAccessory } from '../src/db/accessories.ts'
import { exportBackup } from '../src/db/backup.ts'
import type { EntryRow, SessionRow } from '../src/db/db.ts'
import { acceptInvitation, createGroup, endGroup, invite, leaveGroup, removeFromGroup } from '../src/db/group.ts'
import { addCustomExercise, setRating } from '../src/db/library.ts'
import { deleteSets, logSet, setFromPlan, setRest } from '../src/db/logging.ts'
import { planDay } from '../src/db/plans.ts'
import { addRestriction } from '../src/db/restrictions.ts'
import { activeSession, discardSession, finishSession, reopenSession, skipEntry, startSession } from '../src/db/sessions.ts'
import { answerOffer, joinWorkout, loadTogether, trainTogether } from '../src/db/together.ts'
import { progressOf, STALE_MS, trainingWith, whoseTurn, workoutToJoin, type NowTraining } from '../src/engine/together.ts'
import { Garage, type GaragePhone } from './garage.ts'
import { lifts, planFor } from './helpers.ts'

const person = (name: string, more: Partial<NowTraining> = {}): NowTraining => ({
  version: 1,
  profileId: name,
  name,
  color: '#fff',
  workout: name,
  startedAt: 0,
  dayId: 'd1',
  day: 'Day 1',
  picks: [],
  supersets: [],
  exercises: [],
  ...more,
})
const names = (people: ReadonlyArray<{ name: string }>) => people.map((p) => p.name).sort()

describe('who is in the same workout', () => {
  it('is everyone linked by a join, whichever way round', () => {
    const [a, b, c, d] = [person('a'), person('b', { joined: 'a' }), person('c', { joined: 'a' }), person('d')]
    expect(names(trainingWith(a, [b, c, d]))).toEqual(['b', 'c'])
    expect(names(trainingWith(b, [a, c, d]))).toEqual(['a', 'c'])
    expect(trainingWith(d, [a, b, c])).toEqual([])
  })

  it('still holds after whoever started it has left', () => {
    const [b, c] = [person('b', { joined: 'a' }), person('c', { joined: 'a' })]
    expect(names(trainingWith(b, [c]))).toEqual(['c'])
  })

  it('joins what they joined, so the one in between can leave', () => {
    const b = person('b', { joined: 'a' })
    expect(workoutToJoin(b)).toBe('a')
    expect(workoutToJoin(person('a'))).toBe('a')
  })

  it('is one workout when two people join each other at the same moment', () => {
    const [a, b] = [person('a', { joined: 'b' }), person('b', { joined: 'a' })]
    expect(names(trainingWith(a, [b]))).toEqual(['b'])
    const c = person('c', { joined: workoutToJoin(a) })
    expect(names(trainingWith(c, [a, b]))).toEqual(['a', 'b'])
  })
})

describe('whose turn it is', () => {
  const lifting = (name: string, startedAt: number, more: Partial<NowTraining> = {}) =>
    person(name, {
      startedAt,
      lifts: [
        { slotId: 'main', exerciseId: 'squat', role: 'main', sets: [{ reps: 5 }] },
        { slotId: 'acc', exerciseId: 'plank', role: 'accessory', sets: [{ reps: 5 }] },
      ],
      next: { slotId: 'main', index: 0 },
      ...more,
    })

  it('goes round in the order they started', () => {
    const [a, b, c] = [lifting('a', 1), lifting('b', 2), lifting('c', 3)]
    expect(whoseTurn([c, b, a])?.name).toBe('a')
    expect(whoseTurn([{ ...a, barAt: 10 }, b, c])?.name).toBe('b')
    expect(whoseTurn([{ ...a, barAt: 10 }, b, { ...c, barAt: 20 }])?.name).toBe('a')
  })

  it('passes over anyone who has moved on to accessories or finished', () => {
    const a = lifting('a', 1, { barAt: 10 })
    const b = lifting('b', 2, { next: { slotId: 'acc', index: 0 }, lastAt: 50 })
    const c = lifting('c', 3)
    expect(whoseTurn([a, b, c])?.name).toBe('c')
    expect(whoseTurn([a, { ...lifting('b', 2), finishedAt: 5 }, c])?.name).toBe('c')
  })

  it('is nobody when only one is left on the bar', () => {
    expect(whoseTurn([lifting('a', 1), lifting('b', 2, { next: { slotId: 'acc', index: 0 } })])).toBeUndefined()
    expect(whoseTurn([lifting('a', 1)])).toBeUndefined()
  })

  it('counts what is done, not what is skipped', () => {
    const sets = [{ reps: 5, done: { weight: 1, reps: 5 } }, { reps: 5, skipped: true as const }, { reps: 5 }]
    expect(progressOf({ lifts: [{ slotId: 'a', exerciseId: 'squat', role: 'main', sets }] })).toEqual({ done: 1, total: 2 })
    expect(progressOf({})).toEqual({ done: 0, total: 0 })
  })
})

const NOW = 1_800_000_000_000
let garage: Garage
let ann: GaragePhone
let bo: GaragePhone
let cy: GaragePhone
let id: string
let clock: number

const together = (p: GaragePhone) => loadTogether(p.db, clock)
const sessionOf = async (p: GaragePhone): Promise<SessionRow> => (await activeSession(p.db))!
const entryOf = async (p: GaragePhone): Promise<EntryRow> => (await p.db.entries.where('sessionId').equals((await sessionOf(p)).id).first())!
const picksOf = async (p: GaragePhone) => (await entryOf(p)).accessories.filter((a) => !a.pinned).map((a) => a.exerciseId)
const meet = (...phones: GaragePhone[]) => garage.meet(++clock, ...(phones.length ? phones : [ann, bo, cy]))
const start = (p: GaragePhone, dayId = 'd1') => startSession([{ profileId: p.me, dayId }], 'home', p.db, ++clock)
/** Joins whatever's on Home. */
const join = async (p: GaragePhone, samePicks = true, dayId = 'd1') =>
  joinWorkout({ profileId: p.me, dayId }, (await together(p)).joinable[0]!, samePicks, p.db, ++clock)
async function log(p: GaragePhone, slot = 0, index = 0, reps?: number) {
  const entry = await entryOf(p)
  const planned = (await planFor(p.db, p.me, entry.id)).slots[slot]!
  const set = planned.sets[index]!
  return logSet(setFromPlan(entry, planned, index, set, { weight: set.weight ?? 45, reps: reps ?? set.reps }), 180, p.db, ++clock)
}
const pick = async (p: GaragePhone, exerciseId: string, share = true) =>
  addAccessory((await entryOf(p)).id, exerciseId, { forFollowers: share }, p.db)

beforeEach(async () => {
  clock = NOW
  garage = new Garage()
  ann = await garage.person('Ann')
  bo = await garage.person('Bo', lifts(150, 200, 90, 250))
  cy = await garage.person('Cy', lifts(100, 150, 60, 200))
  id = await createGroup('Garage', ann.db)
  await invite(id, { name: 'Bo', email: 'bo@example.com' }, ann.db)
  await invite(id, { name: 'Cy', email: 'cy@example.com' }, ann.db)
  await meet()
  for (const p of [bo, cy]) await acceptInvitation(id, p.db)
  await meet()
  garage.refused = 0
})
afterEach(() => {
  setCustomExercises([])
  expect(garage.refused).toBe(0)
})

describe('training together', () => {
  it('shows the others that someone started, without their sets', async () => {
    await start(ann)
    await log(ann)
    await meet()
    const [people] = (await together(bo)).joinable
    expect(people).toMatchObject([{ name: 'Ann', dayId: 'd1' }])
    expect(people![0]!.lifts).toBeUndefined()
    expect(people![0]!.lastAt).toBeUndefined()
    expect((await together(ann)).joinable).toEqual([])
  })

  it('sends nothing with each set while nobody trains along', async () => {
    await start(ann)
    await meet()
    const before = garage.rows('nowTraining')[0]!['at']
    await log(ann)
    await setRest((await entryOf(ann)).id, clock + 5_000, 5, ann.db)
    await meet()
    expect(garage.rows('nowTraining')[0]!['at']).toBe(before)
  })

  it('shows everyone each other’s sets once they join, each with their own weights', async () => {
    await start(ann)
    await log(ann)
    await meet()
    await join(bo)
    await meet()
    const [seen] = (await together(bo)).others
    expect(seen).toMatchObject({ name: 'Ann', next: { index: 1 }, rest: { seconds: 180 } })
    expect(seen!.lifts![0]!.sets[0]!.done).toBeDefined()
    expect(progressOf(seen!).done).toBe(1)

    await log(bo, 0, 0, 4)
    await meet()
    const [back] = (await together(ann)).others
    expect(back!.lifts![0]!.sets[0]!.done!.reps).toBe(4)
    expect(back!.lifts![0]!.sets[0]!.weight).toBeLessThan(seen!.lifts![0]!.sets[0]!.weight!)
  })

  it('shows a set that was taken back as not done', async () => {
    await start(ann)
    await meet()
    await join(bo)
    const set = await log(bo)
    await meet()
    expect(progressOf((await together(ann)).others[0]!).done).toBe(1)
    await deleteSets([set!], bo.db)
    await meet()
    expect(progressOf((await together(ann)).others[0]!).done).toBe(0)
  })

  it('never shares anything but what is on the screen', async () => {
    await start(ann)
    await ann.db.entries.toCollection().modify({ notes: 'secret note' })
    await meet()
    await join(bo)
    await log(ann)
    await ann.db.sets.toCollection().modify({ note: 'secret set', rpe: 9.5 })
    await meet()
    const sent = JSON.stringify(garage.rows('nowTraining'))
    for (const word of ['secret', '9.5', 'rpe', 'tm', 'bodyweight', 'createdAt']) expect(sent).not.toContain(word)
  })

  it('works for two people who each started by themselves', async () => {
    await start(ann)
    await start(bo, 'd2')
    await meet()
    await trainTogether((await sessionOf(bo)).id, bo.me, (await together(bo)).joinable[0]!, false, bo.db)
    await meet()
    expect(names((await together(ann)).others)).toEqual(['Bo'])
    expect(names((await together(bo)).others)).toEqual(['Ann'])
    expect((await entryOf(bo)).dayId).toBe('d2')
  })

  it('offers people already training together as one workout', async () => {
    await start(ann)
    await meet()
    await join(bo)
    await meet()
    const { joinable } = await together(cy)
    expect(joinable.map(names)).toEqual([['Ann', 'Bo']])
    await join(cy)
    await meet()
    expect(names((await together(ann)).others)).toEqual(['Bo', 'Cy'])
    expect(names((await together(bo)).others)).toEqual(['Ann', 'Cy'])
  })

  it('goes on for the others when whoever started it is done', async () => {
    await start(ann)
    await meet()
    await join(bo)
    await meet()
    await join(cy)
    await log(ann)
    await meet()
    await finishSession((await sessionOf(ann)).id, ann.db, ++clock)
    await meet()
    expect(names((await together(bo)).others)).toEqual(['Ann', 'Cy'])
    expect((await together(bo)).others.find((p) => p.name === 'Ann')!.finishedAt).toBeDefined()
    expect((await activeSession(bo.db))!.status).toBe('active')

    // Everything goes once the last one is done.
    for (const p of [bo, cy]) {
      await log(p)
      await finishSession((await sessionOf(p)).id, p.db, ++clock)
      await meet()
    }
    await meet()
    expect(garage.rows('nowTraining')).toEqual([])
    for (const p of [ann, bo, cy]) expect(await p.db.sets.count()).toBe(1)
  })

  it('takes it down when a workout is cancelled or skipped, and puts it back when one is reopened', async () => {
    const session = await start(ann)
    await meet()
    expect(garage.rows('nowTraining')).toHaveLength(1)
    await discardSession(session, ann.db)
    await meet()
    expect(garage.rows('nowTraining')).toEqual([])

    await start(ann)
    await meet()
    await skipEntry((await entryOf(ann)).id, ann.db, ++clock)
    await meet()
    expect(garage.rows('nowTraining')).toEqual([])

    const again = await start(ann, 'd2')
    await log(ann)
    await finishSession(again, ann.db, ++clock)
    await meet()
    await reopenSession(again, ann.db, ++clock)
    await meet()
    expect((await together(bo)).joinable.map(names)).toEqual([['Ann']])
  })

  it('loses nothing without a connection, and catches up after', async () => {
    await start(ann)
    await meet()
    await join(bo)
    await meet()
    await log(bo, 0, 0)
    await log(bo, 0, 1)
    await bo.settle(++clock)
    await finishSession((await sessionOf(bo)).id, bo.db, ++clock)
    await bo.settle(++clock)
    // Ann's phone still has what it last heard, and carries on.
    await log(ann)
    expect(progressOf((await together(ann)).others[0]!).done).toBe(0)
    await meet()
    expect((await together(ann)).others[0]).toMatchObject({ name: 'Bo', finishedAt: expect.any(Number) as number })
    expect(await bo.db.sets.count()).toBe(2)
  })

  it('forgets someone who never finished', async () => {
    await start(ann)
    await meet()
    expect((await together(bo)).joinable).toHaveLength(1)
    expect((await loadTogether(bo.db, clock + STALE_MS)).joinable).toEqual([])
  })

  it('says so when someone has a newer app, instead of guessing', async () => {
    await start(ann)
    await meet()
    await bo.db.nowTraining.toCollection().modify({ version: 99 })
    expect(await together(bo)).toMatchObject({ joinable: [], newer: ['Ann'] })
  })

  it('stops with the group, and keeps the training', async () => {
    await start(ann)
    await meet()
    await join(bo)
    await meet()
    await join(cy)
    await log(bo)
    await log(cy)
    await meet()
    await leaveGroup(id, bo.db)
    await meet()
    expect(names((await together(ann)).others)).toEqual(['Cy'])
    expect(await together(bo)).toMatchObject({ shows: false, others: [], joinable: [] })
    await removeFromGroup(id, { account: cy.account }, ann.db)
    await meet()
    expect((await together(ann)).others).toEqual([])
    await endGroup(id, ann.db)
    await meet()
    expect(garage.rows('nowTraining')).toEqual([])
    for (const p of [bo, cy]) expect(await p.db.sets.count()).toBe(1)
  })

  it('waits for the leader’s phone to let in people invited before this existed', async () => {
    for (const m of garage.rows('members')) if (m['permissions']) m['permissions'] = { add: ['cards'] }
    await garage.sync(bo)
    await start(bo)
    await meet(bo)
    expect(garage.rows('nowTraining')).toEqual([])
    expect(await together(bo)).toMatchObject({ shows: false })
    await meet()
    expect(garage.rows('nowTraining')).toMatchObject([{ name: 'Bo' }])
  })

  it('stays out of backups', async () => {
    await start(ann)
    await meet()
    expect(Object.keys((await exportBackup(bo.db)).tables)).not.toContain('nowTraining')
  })
})

describe('accessories for everyone', () => {
  beforeEach(async () => {
    await start(ann)
    await meet()
  })

  it('come along when joining, if you want them', async () => {
    await pick(ann, 'hammer-curl', false)
    await pick(ann, 'plank', false)
    await meet()
    await join(bo)
    await join(cy, false)
    expect(await picksOf(bo)).toEqual(['hammer-curl', 'plank'])
    expect(await picksOf(cy)).toEqual([])
    // And only once: what was there when they joined isn't news.
    await meet()
    expect(await picksOf(cy)).toEqual([])
  })

  it('go to everyone as they are picked, unless they are only for yourself', async () => {
    await join(bo)
    await meet()
    await join(cy)
    await meet()
    await pick(bo, 'plank')
    await pick(bo, 'hammer-curl', false)
    await meet()
    expect(await picksOf(ann)).toEqual(['plank'])
    expect(await picksOf(cy)).toEqual(['plank'])
    // Nobody sends them round again.
    for (const p of [ann, cy]) expect((await entryOf(p)).offered).toBeUndefined()
  })

  it('are one pick when two people pick the same thing, and both when they pick different ones', async () => {
    await join(bo)
    await meet()
    await pick(ann, 'plank')
    await pick(bo, 'plank')
    await pick(ann, 'hammer-curl')
    await pick(bo, 'face-pull')
    await meet()
    expect((await picksOf(ann)).sort()).toEqual(['face-pull', 'hammer-curl', 'plank'])
    expect((await picksOf(bo)).sort()).toEqual(['face-pull', 'hammer-curl', 'plank'])
  })

  it('stay gone once taken out', async () => {
    await join(bo)
    await meet()
    await pick(ann, 'plank')
    await meet()
    const entry = await entryOf(bo)
    await removeAccessory(entry.id, entry.accessories.find((a) => a.exerciseId === 'plank')!.id, bo.db)
    await meet()
    expect(await picksOf(bo)).toEqual([])
    expect(await picksOf(ann)).toEqual(['plank'])
  })

  it('keep the pairs they came in', async () => {
    await join(bo)
    await meet()
    const group = { id: 'g', name: 'Arms', items: [{ exerciseId: 'hammer-curl', sets: 2, reps: [8, 10] }, { exerciseId: 'plank', sets: 4, reps: [20, 30] }], supersets: [[0, 1]] }
    await applyAccessoryGroup((await entryOf(ann)).id, group as Parameters<typeof applyAccessoryGroup>[1], { forFollowers: true }, ann.db)
    await meet()
    const entry = await entryOf(bo)
    expect(entry.accessories).toMatchObject([{ sets: 2, reps: [8, 10] }, { sets: 4, reps: [20, 30] }])
    expect(entry.supersets).toEqual([entry.accessories.map((a) => a.id)])
  })

  it('do not undo a pair someone made themselves', async () => {
    await join(bo)
    await meet()
    await pick(ann, 'plank')
    await pick(ann, 'hammer-curl')
    await meet()
    await pick(bo, 'face-pull', false)
    const mine = await entryOf(bo)
    const at = (e: string) => mine.accessories.find((a) => a.exerciseId === e)!.id
    await addToSuperset(mine.id, at('plank'), at('face-pull'), bo.db)
    const hers = await entryOf(ann)
    await addToSuperset(hers.id, hers.accessories[0]!.id, hers.accessories[1]!.id, ann.db)
    await meet()
    expect((await entryOf(bo)).supersets).toEqual([[at('plank'), at('face-pull')]])
  })

  it('are only offered when they are hidden or restricted, and the picker never hears why', async () => {
    await setRating(bo.me, 'plank', { hidden: true }, bo.db)
    await addRestriction(bo.me, { name: 'Elbow', tags: [], patterns: [], muscles: ['biceps'], lowerBack: false }, undefined, bo.db)
    await join(bo)
    await meet()
    await pick(ann, 'plank')
    await pick(ann, 'hammer-curl')
    await meet()
    expect(await picksOf(bo)).toEqual([])
    const { offers } = await together(bo)
    expect(offers.map((o) => [o.pick.exerciseId, o.from, o.why])).toEqual([
      ['plank', 'Ann', 'hidden'],
      ['hammer-curl', 'Ann', 'restricted'],
    ])
    const [first, second] = offers
    await answerOffer(first!, true, bo.db)
    await answerOffer(second!, false, bo.db)
    await meet()
    expect(await picksOf(bo)).toEqual(['plank'])
    expect((await together(bo)).offers).toEqual([])
    expect(JSON.stringify(garage.rows('nowTraining'))).not.toMatch(/hidden|Elbow|restrict/)
  })

  it('bring an exercise someone made themselves', async () => {
    await join(bo)
    await meet()
    const { id: exerciseId } = await addCustomExercise(
      { name: 'Rope hammer', primary: ['biceps'], secondary: [], pattern: 'isolation', load: 'dumbbell', extraEquipment: [], sets: 3, reps: [10, 12], tags: [], lowerBack: false, seconds: false },
      ann.db,
    )
    await pick(ann, exerciseId)
    await ann.show(++clock)
    // The other phone has never heard of it.
    setCustomExercises([])
    await garage.sync(ann)
    ann.open = false
    await meet(bo)
    expect(await picksOf(bo)).toContain(exerciseId)
    expect((await bo.db.exercises.toArray()).map((e) => e.name)).toEqual(['Rope hammer'])
  })

  it('stay with an extra day', async () => {
    await joinWorkout({ profileId: bo.me, extra: {} }, (await together(bo)).joinable[0]!, true, bo.db, ++clock)
    await meet()
    await pick(ann, 'plank')
    await pick(bo, 'face-pull')
    await meet()
    expect(await picksOf(bo)).toEqual(['face-pull'])
    expect(await picksOf(ann)).toEqual(['plank'])
    expect((await together(ann)).others).toHaveLength(1)
  })

  it('go on top of a day planned ahead', async () => {
    const plan = await planDay(bo.me, 'd1', bo.db, ++clock)
    await addAccessory(plan, 'face-pull', { forFollowers: false }, bo.db)
    await pick(ann, 'plank')
    await meet()
    await join(bo)
    expect(await picksOf(bo)).toEqual(['face-pull', 'plank'])
  })
})
