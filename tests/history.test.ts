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
import { addFollower, addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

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
    expect((await loadPastWorkouts(lead, 5, db)).rows[0]!.people[0]).toMatchObject({ day: 'Day 2: Squat/Sumo', empty: false })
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
    expect((await loadPastWorkouts(lead, 5, db)).rows[0]!.people[0]!.day).toBe('Squat/Sumo')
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
    const review = (await loadWeekReview(lead, db))!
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
    const session = await doWorkout(db, [{ profileId: id, dayId: 'd4', top: 2 }], DAY)
    const [person] = (await loadPastWorkout(session, db)).people
    expect(person!.cycles.squat).toMatchObject({ last: false, made: false, missed: [{ week: '5s week', reps: 2, needed: 5 }] })
    expect(person!.load({ exerciseId: 'pull-up', weight: 0, at: DAY })).toBe(180)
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
