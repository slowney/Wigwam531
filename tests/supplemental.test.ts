import { afterEach, describe, expect, it } from 'vitest'
import { exerciseName, findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import { FIVE_THREE_ONE_BBB, FIVE_THREE_ONE_BBS, NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme, setCustomSchemes } from '../src/data/schemes.ts'
import { logSet, setFromPlan } from '../src/db/logging.ts'
import { loadProgram } from '../src/db/profiles.ts'
import { editProgram } from '../src/db/programs.ts'
import { startSession } from '../src/db/sessions.ts'
import { weekProgram } from '../src/engine/deload.ts'
import { resolveProgram, type Program } from '../src/engine/program.ts'
import { programChanges } from '../src/engine/programDiff.ts'
import {
  addMainSlot,
  moveSupplemental,
  permanentSwap,
  removeDay,
  removeMainSlot,
  setOverride,
  supplementalWork,
  updateMainSlot,
} from '../src/engine/programEdit.ts'
import { planEntry } from '../src/engine/session.ts'
import { changeText } from '../src/ui/format.ts'
import { addLeader, freshDb, lifts, planFor } from './helpers.ts'

// Made-up TMs.
const TMS = { 'bench-press': 225, squat: 275, 'overhead-press': 135, deadlift: 315 }

const move = (p: Program, to: 'same' | 'other') => moveSupplemental(p, to, findExercise, findScheme)
const where = (p: Program) => supplementalWork(p, findExercise, findScheme)?.day
/** Each day's lifts, main sets first. */
const shape = (p: Program) => p.days.map((d) => d.mains.map((m) => m.exerciseId))
const plan = (program: Program, dayId: string) =>
  planEntry({
    program,
    dayId,
    swaps: {},
    accessories: [],
    weekType: 'normal',
    tms: TMS,
    history: [],
    sessionId: 'today',
    gym: HOME_GYM,
    lookup: findExercise,
    schemes: findScheme,
  })!.slots

afterEach(() => setCustomSchemes([]))

describe("a 5/3/1 lift's 5 × 10 or 10 × 5", () => {
  it('goes to the other upper or lower day, and back to exactly what it was', () => {
    for (const program of [FIVE_THREE_ONE_BBB, FIVE_THREE_ONE_BBS]) {
      expect(where(program)).toBe('same')
      const moved = move(program, 'other')
      expect(where(moved)).toBe('other')
      expect(shape(moved)).toEqual([
        ['bench-press', 'overhead-press'],
        ['squat', 'deadlift'],
        ['overhead-press', 'bench-press'],
        ['deadlift', 'squat'],
      ])
      expect(move(moved, 'same')).toEqual(program)
      expect(move(moved, 'other')).toEqual(moved)
    }
  })

  it("takes its slot along, so its history and a follower's version of it stay with it", () => {
    const moved = move(FIVE_THREE_ONE_BBB, 'other')
    const bench = (p: Program) => p.days.flatMap((d) => d.mains).find((m) => m.id === 'd3-t2')
    expect(bench(moved)).toEqual(bench(FIVE_THREE_ONE_BBB))
    expect(moved.days.find((d) => d.id === 'd1')!.mains[1]!.id).toBe('d3-t2')
    const mine = setOverride(undefined, 'd3-t2', { exerciseId: 'db-bench-press', schemeId: 'range-5x10-10' })
    expect(resolveProgram(moved, mine).days.find((d) => d.id === 'd1')!.mains[1]).toMatchObject({ exerciseId: 'db-bench-press' })
  })

  it('warms up when it is heavy and its main sets were another day', () => {
    const warmups = (p: Program) => plan(p, 'd1')[1]!.warmups.map((s) => s.weight)
    expect(warmups(FIVE_THREE_ONE_BBS)).toEqual([])
    // Bench's 10 × 5 at 65% of 225, on OHP day.
    expect(warmups(move(FIVE_THREE_ONE_BBS, 'other'))).toEqual([45, 90, 115, 135])
    // 5 × 10 at 50% is light enough to be its own warm-up.
    expect(warmups(move(FIVE_THREE_ONE_BBB, 'other'))).toEqual([])
    expect(plan(move(FIVE_THREE_ONE_BBB, 'other'), 'd1')[1]!.sets.map((s) => [s.weight, s.reps])).toEqual(Array(5).fill([115, 10]))
  })

  it('comes along when it has been changed for good, to dumbbells or other sets', () => {
    const swapped = permanentSwap(FIVE_THREE_ONE_BBB, 'd1-t2', 'db-overhead-press', (id) => id in TMS, findExercise, findScheme)
    const { id: _id, ...fields } = swapped
    expect(fields.schemeId).toBe('range-5x10-10')
    const dumbbells = updateMainSlot(FIVE_THREE_ONE_BBB, 'd1-t2', fields)
    expect(shape(move(dumbbells, 'other'))[0]).toEqual(['bench-press', 'db-overhead-press'])

    setCustomSchemes([{ kind: 'percent', id: 'mine', name: 'Mine', sets: Array.from({ length: 5 }, () => ({ pct: 55, reps: 8 })) }])
    const own = updateMainSlot(FIVE_THREE_ONE_BBB, 'd3-t2', { schemeId: 'mine' })
    expect(move(own, 'other').days.find((d) => d.id === 'd1')!.mains[1]).toMatchObject({ id: 'd3-t2', schemeId: 'mine' })
  })

  it('leaves everything else where it is', () => {
    const row = { exerciseId: 'barbell-row', tier: 'T3' as const, schemeId: 'range-4x6-8', warmups: false }
    const withRow = addMainSlot(FIVE_THREE_ONE_BBB, 'd3', row, () => 'row')
    expect(shape(move(withRow, 'other'))[0]).toEqual(['bench-press', 'overhead-press', 'barbell-row'])
    // Not a 5/3/1 program, or no other day of its kind to go to.
    expect(where(NSUNS_4DAY)).toBeUndefined()
    expect(move(NSUNS_4DAY, 'other')).toEqual(NSUNS_4DAY)
    const noOhp = removeDay(FIVE_THREE_ONE_BBB, 'd1')
    expect(shape(move(noOhp, 'other'))).toEqual([['bench-press', 'bench-press'], ['squat', 'deadlift'], ['deadlift', 'squat']])
    // One of a pair can move without the other.
    const benchOnly = removeMainSlot(FIVE_THREE_ONE_BBB, 'd1-t2')
    expect(shape(move(benchOnly, 'other'))).toEqual([['bench-press'], ['squat', 'deadlift'], ['overhead-press', 'bench-press'], ['deadlift', 'squat']])
  })

  it("says so when some are moved and some aren't, and won't fill a day past three lifts", () => {
    const half = updateMainSlot(move(FIVE_THREE_ONE_BBB, 'other'), 'd3-t2', { exerciseId: 'overhead-press' })
    expect(where(half)).toBe('mixed')
    let ids = 0
    const row = { exerciseId: 'barbell-row', tier: 'T3' as const, schemeId: 'range-4x6-8', warmups: false }
    const full = ['a', 'b'].reduce((p) => addMainSlot(p, 'd1', row, () => `row${++ids}`), removeMainSlot(FIVE_THREE_ONE_BBB, 'd1-t2'))
    expect(() => move(full, 'other')).toThrow('Day 3 would have more than 3 main lifts')
  })

  it('still sits out a deload and a TM test', () => {
    const moved = move(FIVE_THREE_ONE_BBB, 'other')
    for (const week of [{ type: 'tmTest' as const, days: {} }, { type: 'deload' as const, days: {}, deload: { style: 'forever' as const, days: 4 } }]) {
      expect(shape(weekProgram(moved, week, findScheme))).toEqual([['bench-press'], ['squat'], ['overhead-press'], ['deadlift']])
    }
  })

  it("reaches a follower as a move, not as lifts that came and went", () => {
    const changes = programChanges(FIVE_THREE_ONE_BBB, move(FIVE_THREE_ONE_BBB, 'other'))
    expect(changes.map((c) => c.kind)).toEqual(Array(4).fill('liftMoved'))
    expect(changes.map((c) => changeText(c, exerciseName, findScheme))).toEqual([
      'Overhead press 5 × 10 is on Day 1 now, not Day 3',
      'Deadlift 5 × 10 is on Day 2 now, not Day 4',
      'Bench press 5 × 10 is on Day 3 now, not Day 1',
      'Squat 5 × 10 is on Day 4 now, not Day 2',
    ])
  })

  it("can't be taken out from under sets logged on it today", async () => {
    const db = freshDb()
    const id = await addLeader(db, 'Lead', lifts(225, 275, 135, 315), 1, '531-bbb-4day')
    const benchDay = (await loadProgram(id, db))!.days[0]!
    const session = await startSession([{ profileId: id, dayId: benchDay.id }], 'home', db, 1_000)
    const entry = (await db.entries.where('sessionId').equals(session).first())!
    const extra = (await planFor(db, id, entry.id)).slots[1]!
    const other = () => editProgram(id, (p) => move(p, 'other'), db)
    await logSet(setFromPlan(entry, extra, 0, extra.sets[0]!, { weight: 115, reps: 10 }), undefined, db, 1_001)
    await expect(other()).rejects.toThrow('already logged sets for that lift today')
    await db.sets.clear()
    await other()
    // The workout goes on with what the day has now.
    expect((await planFor(db, id, entry.id)).slots.map((s) => s.exerciseId)).toEqual(['bench-press', 'overhead-press'])
  })
})
