import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import { NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme } from '../src/data/schemes.ts'
import { exportBackup, importBackup } from '../src/db/backup.ts'
import { loadDefaults, resetDefaults, saveRestTimes, saveWarmups } from '../src/db/defaults.ts'
import { loadGym, resetGym, setEquipment, setPlates, updateGym } from '../src/db/gyms.ts'
import { ensureSeeded } from '../src/db/seed.ts'
import { startSession } from '../src/db/sessions.ts'
import { loadWorkout } from '../src/db/workout.ts'
import { DEFAULT_REST, DEFAULT_WARMUPS, restTimes, warmupPlan } from '../src/engine/defaults.ts'
import { openSlots } from '../src/engine/deload.ts'
import { warmupSets } from '../src/engine/plan.ts'
import { planFor } from '../src/engine/planner.ts'
import { dayFocus, hardOnBack } from '../src/engine/program.ts'
import { addDay } from '../src/engine/programEdit.ts'
import { restSeconds } from '../src/engine/session.ts'
import { FIVE_THREE_ONE_BBB } from '../src/data/presets.ts'
import { canLoad, nextLoad } from '../src/engine/weights.ts'
import { addLeader, freshDb, lifts } from './helpers.ts'

describe('rest times and warm-ups', () => {
  it('are the app’s own until changed, and survive a backup', async () => {
    const db = freshDb()
    expect(await loadDefaults(db)).toEqual({ rest: DEFAULT_REST, warmups: DEFAULT_WARMUPS })
    await Promise.all([saveRestTimes({ heavy: 240 }, db), saveRestTimes({ accessory: 0 }, db)])
    await saveWarmups((w) => ({ barReps: 0, steps: [...w.steps, { pct: 30, reps: 8 }] }), db)

    const other = freshDb()
    await importBackup(await exportBackup(db), other)
    const { rest, warmups } = await loadDefaults(other)
    expect(rest).toEqual({ heavy: 240, main: 120, accessory: 0 })
    expect(warmups.barReps).toBe(0)
    expect(warmups.steps.map((s) => s.pct)).toEqual([30, 40, 50, 60]) // climbing, however they were added

    await resetDefaults('warmups', other)
    expect((await loadDefaults(other)).warmups).toEqual(DEFAULT_WARMUPS)
    expect((await loadDefaults(other)).rest.heavy).toBe(240)
  })

  it('stay usable whatever is stored', () => {
    expect(restTimes('junk')).toEqual(DEFAULT_REST)
    expect(restTimes({ heavy: -5, main: 9_999, accessory: 'x' })).toEqual({ heavy: 0, main: 600, accessory: 90 })
    expect(warmupPlan({ steps: [null, { pct: 500, reps: 0 }] }).steps).toEqual([{ pct: 50, reps: 5 }, { pct: 90, reps: 1 }])
    expect(warmupPlan({ steps: [] }).steps).toEqual([]) // none is a choice
  })

  it('are what a set rests and a lift warms up by', () => {
    const rest = { heavy: 200, main: 100, accessory: 50 }
    expect([restSeconds({ reps: 1, pct: 95 }, 'main', rest), restSeconds({ reps: 5, pct: 75 }, 'main', rest)]).toEqual([200, 100])
    expect(restSeconds({ reps: 12 }, 'accessory', rest)).toBe(50)
    const plan = { barReps: 0, steps: [{ pct: 50, reps: 3 }] }
    expect(warmupSets(200, 150, 45, undefined, plan).map((s) => [s.weight, s.reps])).toEqual([[100, 3]])
  })

  it('reach the workout screen’s plan', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 300, 120, 400))
    await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, 10)
    await saveWarmups(() => ({ barReps: 5, steps: [] }), db)
    const { people, gym, defaults } = await loadWorkout(undefined, db)
    const person = people[0]!
    const source = { ...person, program: person.program!, history: [], gym, lookup: findExercise, schemes: findScheme }
    const warmups = (w?: typeof defaults.warmups) =>
      planFor({ ...source, warmups: w }, 'd1')!.slots[0]!.warmups.map((s) => [s.weight, s.reps])
    expect(warmups(defaults.warmups)).toEqual([[45, 5]])
    expect(warmups()).toEqual([[45, 10], [80, 5], [100, 5], [120, 3]])
  })
})

describe('garage equipment', () => {
  it('changes plates, dumbbells and what can be loaded', async () => {
    const db = freshDb()
    await ensureSeeded(db)
    await setPlates(45, 3, db)
    await setPlates(2.5, 0, db)
    await updateGym(() => ({ dumbbells: [60, 20, 40, 40, -5] }), db)
    const gym = await loadGym(undefined, db)
    expect(gym.plates.map((p) => [p.weight, p.pairs])).toEqual([[45, 3], [35, 1], [25, 1], [15, 1], [10, 1], [5, 1]])
    expect(canLoad(500, 45, gym.plates)).toBe(false)
    expect(canLoad(495, 45, gym.plates)).toBe(true)
    expect(gym.dumbbells).toEqual([20, 40, 60])
    expect(nextLoad(20, 'dumbbell', gym)).toBe(40)
    await expect(updateGym(() => ({ cableStep: 0 }), db)).rejects.toThrow('step')
  })

  it('keeps a cable step of 10 that was picked by hand', async () => {
    const db = freshDb()
    await db.gyms.add({ ...HOME_GYM, cableStep: 10 })
    await ensureSeeded(db)
    expect((await loadGym(undefined, db)).cableStep).toBe(5) // the old default
    await updateGym(() => ({ cableStep: 10 }), db)
    await ensureSeeded(db)
    expect((await loadGym(undefined, db)).cableStep).toBe(10)
  })

  it('adds and takes away kit, and goes back to the start', async () => {
    const db = freshDb()
    await ensureSeeded(db)
    await setEquipment('landmine', false, db)
    await setEquipment('landmine', false, db)
    expect((await loadGym(undefined, db)).equipment).not.toContain('landmine')
    await setEquipment('landmine', true, db)
    expect((await loadGym(undefined, db)).equipment.filter((e) => e === 'landmine')).toHaveLength(1)
    await resetGym(db)
    expect(await loadGym(undefined, db)).toMatchObject(HOME_GYM)
  })
})

describe('days', () => {
  it('leave two accessory slots open on a deload', () => {
    const day = NSUNS_4DAY.days[0]!
    expect([openSlots(day, 'normal'), openSlots(day, 'deload'), openSlots(day, 'tmTest')]).toEqual([3, 2, 3])
    expect(openSlots({ accessories: [{ id: 'a', kind: 'flex' }] }, 'deload')).toBe(1)
  })

  it('are hard on the lower back when they squat or pull off the floor, 5/3/1 days too', () => {
    const hard = (program: typeof NSUNS_4DAY) => program.days.map((d) => hardOnBack(d, findExercise))
    expect(hard(NSUNS_4DAY)).toEqual([false, true, false, true])
    expect(hard(FIVE_THREE_ONE_BBB)).toEqual([false, true, false, true])
  })

  it('keep a focus set by hand when duplicated', () => {
    let n = 0
    const focused = { ...NSUNS_4DAY, days: NSUNS_4DAY.days.map((d, i) => (i === 0 ? { ...d, focus: 'posterior' as const } : d)) }
    const copy = addDay(focused, () => `new${++n}`, 'd1').days.at(-1)!
    expect(dayFocus(copy, findExercise)).toBe('posterior')
    expect(copy).toMatchObject({ name: 'Day 5' })
    expect(copy.id).not.toBe('d1')
    expect(copy.mains.map((m) => m.id)).not.toContain('d1-t1')
  })
})
