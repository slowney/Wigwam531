import { describe, expect, it } from 'vitest'
import { EXERCISES } from '../src/data/exercises.ts'
import { PRESETS } from '../src/data/presets.ts'
import { addAccessory } from '../src/db/accessories.ts'
import { GROUP_TABLES, TABLES, type WigwamDb } from '../src/db/db.ts'
import { setConditioningPrefs } from '../src/db/conditioning.ts'
import { loadDefaults, saveRestTimes } from '../src/db/defaults.ts'
import { setGoal } from '../src/db/goals.ts'
import { loadGym, setPlates } from '../src/db/gyms.ts'
import { planDay } from '../src/db/plans.ts'
import { deleteSets, logSet, setFromPlan, setLighter, setSlotWeight, skipSet, swapExercise, undoSet } from '../src/db/logging.ts'
import { addBodyweight, loadTms, setMuscleTarget } from '../src/db/profiles.ts'
import { setCycleStep } from '../src/db/programs.ts'
import { setActiveProfile, setCollapsed, setRotate } from '../src/db/screen.ts'
import { ensureSeeded } from '../src/db/seed.ts'
import { finishSession, startSession } from '../src/db/sessions.ts'
import { currentWeek, loadWeeks, restartWeek, skipDay, startWeeks } from '../src/db/weeks.ts'
import { weekId } from '../src/engine/week.ts'
import { addLeader, doWorkout, freshDb, lifts, planFor } from './helpers.ts'
import { Phone, Server } from './phones.ts'

const DAY = 86_400_000

/** One person on two phones, both up to date. */
async function onePerson() {
  const [a, b, server] = [new Phone(), new Phone(), new Server()]
  const me = await addLeader(a.db, 'Lead', lifts(200, 250, 120, 300))
  await skipDay(me, 'd4', a.db, 1)
  await server.sync(a)
  await server.sync(b)
  return { a, b, server, me, week: async (p: Phone) => (await currentWeek(me, p.db))! }
}

/** Each phone sends, then each hears what the other sent. */
async function meet(server: Server, first: Phone, second: Phone): Promise<void> {
  for (const phone of [first, second, first]) await server.sync(phone)
  expect(await first.contents()).toEqual(await second.contents())
}

describe('two phones, apart and then back together', () => {
  it.each(['a', 'b'])('keeps both days, whoever is heard first (%s)', async (first) => {
    const { a, b, server, me, week } = await onePerson()
    await doWorkout(a.db, [{ profileId: me, dayId: 'd1', star: 4 }], DAY)
    await skipDay(me, 'd2', b.db, DAY)
    await (first === 'a' ? meet(server, a, b) : meet(server, b, a))
    expect((await week(a)).days).toEqual({ d1: 'done', d2: 'skipped', d4: 'skipped' })
  })

  it.each(['a', 'b'])('starts the next week once, with one raise (%s first)', async (first) => {
    const { a, b, server, me, week } = await onePerson()
    const raise = (lb: number) => [{ profileId: me, type: 'normal' as const, tms: [{ exerciseId: 'squat', lb, reason: 'progression' as const }] }]
    await startWeeks(raise(255), a.db, DAY)
    await startWeeks(raise(260), b.db, 2 * DAY)
    // Sets logged since on the phone that isn't listened to still have a week to be in.
    await doWorkout(a.db, [{ profileId: me, dayId: 'd1', star: 1 }], 3 * DAY)
    await doWorkout(b.db, [{ profileId: me, dayId: 'd2', star: 1 }], 3 * DAY)
    await (first === 'a' ? meet(server, a, b) : meet(server, b, a))

    expect(server.refused).toBe(1)
    expect((await loadWeeks(me, a.db)).map((w) => w.number)).toEqual([1, 2])
    expect((await loadTms(me, a.db)).squat).toBe(first === 'a' ? 255 : 260)
    expect(await a.db.trainingMaxes.where('[profileId+exerciseId]').equals([me, 'squat']).count()).toBe(2)
    const two = await week(a)
    expect(two.days).toEqual({ d1: 'done', d2: 'done' })
    expect(new Set((await a.db.sets.toArray()).map((s) => s.weekId))).toEqual(new Set([two.id]))
  })

  it("keeps a first ever workout, when their other phone had started Week 1 already", async () => {
    const [a, b, server] = [new Phone(), new Phone(), new Server()]
    const me = await addLeader(a.db, 'Lead', lifts(200, 250, 120, 300))
    await server.sync(a)
    await server.sync(b)
    await planDay(me, 'd2', a.db, 1)
    await server.sync(a)
    // The phone in the garage hasn't heard.
    await doWorkout(b.db, [{ profileId: me, dayId: 'd1', star: 2 }], DAY)
    const sets = await b.db.sets.count()
    await meet(server, a, b)
    expect(server.refused).toBe(1) // the second Week 1, and nothing else
    expect(await b.db.sets.count()).toBe(sets)
    expect(await b.db.sessions.count()).toBe(1)
    expect((await loadWeeks(me, b.db)).map((w) => w.number)).toEqual([1])
    expect((await b.db.entries.toArray()).map((e) => [e.dayId, e.status]).sort()).toEqual([['d1', 'done'], ['d2', 'planned']])
  })

  it('merges the garage and the conditioning set on each', async () => {
    const { a, b, server, me } = await onePerson()
    await ensureSeeded(a.db)
    await saveRestTimes({ heavy: 200 }, a.db)
    await meet(server, a, b)
    await saveRestTimes({ accessory: 60 }, b.db)
    await setConditioningPrefs(me, { easy: 3 }, b.db)
    await setPlates(35, 3, a.db)
    await saveRestTimes({ main: 150 }, a.db)
    await setConditioningPrefs(me, { hard: 2 }, a.db)
    await meet(server, b, a)
    expect((await loadDefaults(b.db)).rest).toEqual({ heavy: 200, main: 150, accessory: 60 })
    expect((await loadGym(undefined, b.db)).plates.find((p) => p.weight === 35)?.pairs).toBe(3)
    expect((await b.db.profiles.get(me))!.conditioning).toMatchObject({ easy: 3, hard: 2 })
  })

  it('never drops a set or half of a change, in any order', async () => {
    // Made-up but repeatable.
    let seed = 531
    const rand = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
    for (let round = 0; round < 12; round++) {
      const { a, b, server, me } = await onePerson()
      const sessionId = await startSession([{ profileId: me, dayId: 'd1' }], 'home', a.db, DAY)
      const entry = (await a.db.entries.where('sessionId').equals(sessionId).first())!
      await meet(server, a, b)
      const plan = await planFor(a.db, me, entry.id)
      const kept = new Set<string>()
      const lightened = { a: 0, b: 0 }

      for (let step = 0; step < 25; step++) {
        const [phone, name] = rand(2) ? [a, 'a' as const] : [b, 'b' as const]
        // Each phone sticks to its own lift, targets and goals, so nothing of
        // either's may be missing at the end.
        const slot = plan.slots[name === 'a' ? 0 : 1]!
        const muscle = name === 'a' ? 'chest' : 'quads'
        const now = DAY + step * 1_000
        const index = rand(slot.sets.length)
        const change = rand(8)
        if (change < 3) {
          const id = await logSet(setFromPlan(entry, slot, index, slot.sets[index]!, { weight: 100, reps: step }), 90, phone.db, now)
          if (id) kept.add(id)
        } else if (change === 3) {
          const mine = (await phone.db.sets.where('entryId').equals(entry.id).toArray()).filter((s) => s.slotId === slot.slotId)
          if (mine[0]) {
            kept.delete(mine[0].id)
            await (rand(2) ? undoSet(mine[0], phone.db) : deleteSets([mine[0].id], phone.db))
          }
        } else if (change === 4) {
          lightened[name] = 1
          await setLighter(entry.id, slot.slotId, { from: 2, pct: 90 }, phone.db)
        } else if (change === 5) await setMuscleTarget(me, muscle, 5 + rand(3), phone.db)
        else if (change === 6) await setGoal(me, name === 'a' ? 'bench-press' : 'squat', 300 + step, phone.db)
        else await server.sync(phone)
        if (rand(6) === 0) await addBodyweight(me, 150 + step, phone.db, now)
      }
      const before = { a: await a.db.profiles.get(me), b: await b.db.profiles.get(me) }
      await (rand(2) ? meet(server, a, b) : meet(server, b, a))

      expect(new Set((await a.db.sets.toArray()).map((s) => s.id))).toEqual(kept)
      const profile = (await a.db.profiles.get(me))!
      expect(profile.goals?.['bench-press']).toBe(before.a?.goals?.['bench-press'])
      expect(profile.goals?.squat).toBe(before.b?.goals?.squat)
      expect(profile.muscleTargets?.chest).toBe(before.a?.muscleTargets?.chest)
      expect(profile.muscleTargets?.quads).toBe(before.b?.muscleTargets?.quads)
      expect(Object.keys((await a.db.entries.get(entry.id))?.lighter ?? {})).toHaveLength(lightened.a + lightened.b)
      expect(server.refused).toBe(0)
    }
  })

  it('merges changes to different lifts of one workout', async () => {
    const { a, b, server, me } = await onePerson()
    const sessionId = await startSession([{ profileId: me, dayId: 'd1' }], 'home', a.db, DAY)
    const { id } = (await a.db.entries.where('sessionId').equals(sessionId).first())!
    await meet(server, a, b)
    await skipSet(id, 'd1-t1', 3, true, a.db)
    await skipSet(id, 'd1-t2', 5, true, b.db)
    await setSlotWeight(id, 'x', 40, a.db)
    await setSlotWeight(id, 'y', 50, b.db)
    await swapExercise(id, 'd1-t1', 'db-bench-press', a.db)
    await swapExercise(id, 'd1-t2', 'overhead-press', b.db)
    await setCycleStep(me, 'squat', 15, a.db)
    await setCycleStep(me, 'bench-press', 2.5, b.db)
    await meet(server, b, a)
    expect(await a.db.entries.get(id)).toMatchObject({
      skips: { 'd1-t1': [3], 'd1-t2': [5] },
      weights: { x: 40, y: 50 },
      swaps: { 'd1-t1': 'db-bench-press', 'd1-t2': 'overhead-press' },
    })
    expect((await a.db.profiles.get(me))?.cycleSteps).toEqual({ squat: 15, 'bench-press': 2.5 })
  })
})

describe('what gets sent', () => {
  it("keeps what this phone is showing on this phone", async () => {
    const { a, me } = await onePerson()
    const sessionId = await startSession([{ profileId: me, dayId: 'd1' }], 'home', a.db, DAY)
    const entry = (await a.db.entries.where('sessionId').equals(sessionId).first())!
    a.saves = []
    await setCollapsed(entry.id, 'd1-t1', true, a.db)
    await setActiveProfile(sessionId, me, a.db)
    await setRotate(sessionId, true, a.db)
    expect(a.saves).toEqual([])
  })

  // The free plan counts them, and slows down after 25 in five minutes.
  it('is one save for each tap in a workout', async () => {
    const { a, me } = await onePerson()
    const sessionId = await startSession([{ profileId: me, dayId: 'd1' }], 'home', a.db, DAY)
    const entry = (await a.db.entries.where('sessionId').equals(sessionId).first())!
    const slot = (await planFor(a.db, me, entry.id)).slots[0]!
    const taps: Array<[string, () => Promise<unknown>]> = [
      ['a nudge', () => setSlotWeight(entry.id, slot.slotId, 95, a.db)],
      ['a set', () => logSet(setFromPlan(entry, slot, 0, slot.sets[0]!, { weight: 95, reps: 5 }), 90, a.db, DAY)],
      ['its undo', async () => undoSet((await a.db.sets.toCollection().first())!, a.db)],
      ['an accessory', () => addAccessory(entry.id, 'face-pull', { forFollowers: true }, a.db)],
      ['the end', () => finishSession(sessionId, a.db, 2 * DAY)],
      ['Start Week', () => startWeeks([{ profileId: me, type: 'normal', tms: [{ exerciseId: 'squat', lb: 255, reason: 'progression' }] }], a.db, 3 * DAY)],
    ]
    for (const [name, tap] of taps) {
      a.saves = []
      await tap()
      expect(a.saves, name).toHaveLength(1)
    }
  })
})

describe('worked-out week ids', () => {
  it('are new after a restart, and leave older weeks alone', async () => {
    const db: WigwamDb = freshDb()
    const me = await addLeader(db, 'Lead', lifts(200, 250, 120, 300))
    // From before ids were worked out.
    await db.weeks.add({ id: 'random', profileId: me, number: 1, type: 'normal', startedAt: 1, days: {} })
    const start = (at: number) => startWeeks([{ profileId: me, type: 'normal', tms: [{ exerciseId: 'squat', lb: 255, reason: 'progression' }] }], db, at)
    await start(2)
    expect((await currentWeek(me, db))?.id).toBe(weekId(me, 2, 0))
    await restartWeek(weekId(me, 2, 0), db, 3)
    await start(4)
    await restartWeek(weekId(me, 2, 1), db, 5)
    await start(6)
    expect((await currentWeek(me, db))?.id).toBe(weekId(me, 2, 2))
    expect((await loadWeeks(me, db)).map((w) => w.id)).toEqual(['random', weekId(me, 2, 2)])
    expect(await db.trainingMaxes.where('[profileId+exerciseId]').equals([me, 'squat']).count()).toBe(2)
  })
})

it('no built-in id has a dot, which would split it when one item of a map changes', () => {
  const ids = [
    ...EXERCISES.map((e) => e.id),
    ...PRESETS.flatMap((p) => p.days.flatMap((d) => [d.id, ...d.mains.map((m) => m.id)])),
  ]
  expect(ids.filter((id) => id.includes('.'))).toEqual([])
})

it("lists every table the app has", () => {
  expect(freshDb().tables.map((t) => t.name).sort()).toEqual([...TABLES, ...GROUP_TABLES].sort())
})
