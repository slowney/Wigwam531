import { describe, expect, it } from 'vitest'
import { FIVE_THREE_ONE_BBB, NSUNS_4DAY } from '../src/data/presets.ts'
import { ensureSeeded } from '../src/db/seed.ts'
import { keepWorkoutNames, loadPastWorkout, loadPastWorkouts, setsByExercise } from '../src/db/history.ts'
import { deleteSets, updateSet } from '../src/db/logging.ts'
import { planDay, planExtraDay } from '../src/db/plans.ts'
import { addBodyweight, loadTms } from '../src/db/profiles.ts'
import { applyProgram, editProgram, followProfile } from '../src/db/programs.ts'
import { loadWeekReview, startWeeks } from '../src/db/weeks.ts'
import { moveDay, removeDay, renameDay } from '../src/engine/programEdit.ts'
import { addFollower, addLeader, doWorkout, freshDb, lifts, THEN } from './helpers.ts'

const DAY = 86_400_000
const TMS = lifts(200, 300, 120, 400)

describe('what a past workout is called', () => {
  it('keeps its name through a rename, a move and a new program', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    const id = await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 3 }], DAY)
    const name = async () => (await loadPastWorkout(id, db)).people[0]!.name
    expect(await name()).toBe('Day 2: Squat/Sumo')

    await editProgram(lead, (p) => renameDay(moveDay(p, 'd2', -1), 'd2', 'Leg day'), db)
    expect(await name()).toBe('Day 2: Squat/Sumo')
    await applyProgram(lead, FIVE_THREE_ONE_BBB, undefined, db)
    expect(await name()).toBe('Day 2: Squat/Sumo')
    expect((await loadPastWorkouts(lead, 5, db)).rows[0]).toMatchObject({ day: 'Day 2: Squat/Sumo', empty: false })
  })

  it('goes by the lifts done for one from before names were kept, once its day is gone', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    const id = await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 3 }], DAY)
    const entry = (await db.entries.toArray())[0]!
    await db.entries.update(entry.id, { label: undefined })
    expect((await loadPastWorkout(id, db)).people[0]!.name).toBe('Day 2: Squat/Sumo')
    await applyProgram(lead, NSUNS_4DAY, undefined, db)
    expect((await loadPastWorkout(id, db)).people[0]!.name).toBe('Squat/Sumo')
    expect((await loadPastWorkouts(lead, 5, db)).rows[0]!.day).toBe('Squat/Sumo')
  })

  it('is filled in on launch for older workouts, while their day is still there', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 3 }], DAY)
    const entry = (await db.entries.toArray())[0]!
    await db.entries.update(entry.id, { label: undefined })
    await ensureSeeded(db)
    expect((await db.entries.get(entry.id))!.label).toBe('Day 2: Squat/Sumo')
    // One it can't name any more is left alone, to go by its lifts.
    await db.entries.update(entry.id, { label: undefined, dayId: 'gone' })
    await keepWorkoutNames(db)
    expect((await db.entries.get(entry.id))!.label).toBeUndefined()
  })
})

describe('putting a past set right', () => {
  it('works after the next week has started, and leaves that week’s TMs alone', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    const id = await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 4 }], DAY)
    const review = (await loadWeekReview(lead, db, THEN))!
    const bench = review.proposals.find((p) => p.exerciseId === 'bench-press')!
    await startWeeks([{ profileId: lead, type: 'normal', tms: [{ exerciseId: 'bench-press', lb: bench.proposed, reason: 'progression' }] }], db, 2 * DAY)

    const star = (await db.sets.where('sessionId').equals(id).toArray()).find((s) => s.progression)!
    await updateSet(star.id, { weight: 185, reps: 2, rpe: 9, note: 'typo' }, db)
    const past = await loadPastWorkout(id, db)
    const fixed = past.people[0]!.history.find((s) => s.id === star.id)!
    expect(fixed).toMatchObject({ weight: 185, reps: 2, prescribedWeight: star.prescribedWeight, progression: true })
    expect((await loadTms(lead, db))['bench-press']).toBe(205)
    expect((await db.weeks.where('profileId').equals(lead).toArray()).map((w) => w.number).sort()).toEqual([1, 2])

    // Deleting them all leaves the day done; deleting the workout is what puts it back.
    await deleteSets(past.people[0]!.history.map((s) => s.id), db)
    expect((await loadPastWorkout(id, db)).people[0]!.entry.status).toBe('done')
  })

  it('lists sets lift by lift, a lift done twice in two lists', () => {
    const set = (slotId: string, exerciseId: string, index: number, at: number, warmup = false) =>
      ({ id: `${slotId}${index}${warmup}`, slotId, exerciseId, index, at, warmup }) as never
    const groups = setsByExercise([
      set('bbb', 'squat', 1, 5),
      set('main', 'squat', 0, 1, true),
      set('main', 'squat', 0, 2),
      set('bbb', 'squat', 0, 6), // done after set 2, by the clock
      set('acc', 'db-row', 0, 3),
    ])
    expect(groups.map((g) => [g.name, g.sets.map((s) => s.index)])).toEqual([
      ['Squat', [0]],
      ['One-arm DB row', [0]],
      ['Squat', [0, 1]],
    ])
  })
})

describe('a finished workout’s numbers', () => {
  it('say where a 5/3/1 lift’s cycle stands, and count bodyweight', async () => {
    const db = freshDb()
    const id = await addLeader(db, 'Wave', TMS, 1, '531-bbb-4day')
    await addBodyweight(id, 180, db, 1)
    const session = await doWorkout(db, [{ profileId: id, dayId: 'd4', top: 2, accessories: ['pull-up'] }], DAY)
    const [person] = (await loadPastWorkout(session, db)).people
    expect(person!.cycles.squat).toMatchObject({ last: false, made: false, missed: [{ week: '5s week', reps: 2, needed: 5 }] })
    const sets = (await db.sets.toArray()).filter((s) => !s.warmup)
    const [pulls, bar] = [sets.filter((s) => s.exerciseId === 'pull-up'), sets.filter((s) => s.exerciseId !== 'pull-up')]
    expect(pulls.length).toBeGreaterThan(0)
    expect(person!.stats.tonnage).toBe(
      bar.reduce((sum, s) => sum + s.weight * s.reps, 0) + pulls.reduce((sum, s) => sum + 180 * s.reps, 0),
    )
  })

  it('are held against the last normal week, and on a deload against nothing', async () => {
    const db = freshDb()
    const id = await addLeader(db, 'Lead', TMS)
    const day1 = (at: number) => doWorkout(db, [{ profileId: id, dayId: 'd1', star: 3, startWeight: 100 }], at)
    const next = (type: 'normal' | 'deload', at: number) => startWeeks([{ profileId: id, type, tms: [] }], db, at)
    const stats = async (session: string) => (await loadPastWorkout(session, db)).people[0]!.stats
    const recap = async () => (await loadWeekReview(id, db, THEN))!.recap

    const first = await stats(await day1(DAY))
    expect(first.lastTime).toBeUndefined()
    await next('deload', 2 * DAY)
    // Next to a normal week, a deload reads as a crash.
    const light = await stats(await day1(3 * DAY))
    expect(light.tonnage).toBeLessThan(first.tonnage)
    expect(light.lastTime).toBeUndefined()
    expect(light.lifts).toEqual([])
    expect(await recap()).toMatchObject({ lifts: [] })
    expect((await recap()).against).toBeUndefined()
    // And the week after one, held against it, as a miracle.
    await next('normal', 4 * DAY)
    const back = await stats(await day1(5 * DAY))
    expect(back.lastTime).toBe(first.tonnage)
    expect(back.lifts.find((l) => l.exerciseId === 'bench-press')!.before).toBe(first.lifts.find((l) => l.exerciseId === 'bench-press')!.e1rm)
    expect((await recap()).against).toEqual({ week: 1, tonnage: first.tonnage })
  })

  it('name the workout that finished the week, and only that one', async () => {
    const db = freshDb()
    const id = await addLeader(db, 'Lead', TMS)
    const days = []
    for (const [i, dayId] of ['d1', 'd2', 'd3', 'd4'].entries()) {
      days.push(await doWorkout(db, [{ profileId: id, dayId, star: 3, startWeight: 100 }], (i + 1) * DAY))
    }
    const finished = await Promise.all(days.map(async (s) => (await loadPastWorkout(s, db)).people[0]!.finishedWeek))
    expect(finished).toEqual([false, false, false, true])
  })
})

describe('plans when the program changes', () => {
  it('go with the days that are gone, for followers too, and extra days stay', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    const partner = await addFollower(db, 'Partner', lead, TMS)
    for (const who of [lead, partner]) for (const day of ['d2', 'd3']) await planDay(who, day, db, DAY)
    await planExtraDay(lead, db, DAY)
    const planned = async (who: string) =>
      (await db.entries.where('profileId').equals(who).toArray()).map((e) => (e.dayId.startsWith('extra:') ? 'extra' : e.dayId)).sort()

    await editProgram(lead, (p) => removeDay(p, 'd3'), db)
    expect(await planned(lead)).toEqual(['d2', 'extra'])
    expect(await planned(partner)).toEqual(['d2'])
    await applyProgram(lead, NSUNS_4DAY, undefined, db)
    expect(await planned(lead)).toEqual(['extra'])
    expect(await planned(partner)).toEqual([])
  })

  it('go when someone starts following', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', TMS)
    const other = await addLeader(db, 'Other', TMS, 2)
    await applyProgram(lead, NSUNS_4DAY, undefined, db)
    await planDay(other, 'd2', db, DAY)
    await followProfile(other, lead, db)
    expect(await db.entries.count()).toBe(0)
  })
})
