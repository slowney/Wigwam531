import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import type { PlannedSet } from '../src/engine/plan.ts'
import { addAccessory, addToSuperset } from '../src/db/accessories.ts'
import { logSet, setFromPlan } from '../src/db/logging.ts'
import { setCollapsed } from '../src/db/screen.ts'
import { startSession } from '../src/db/sessions.ts'
import { startWeeks } from '../src/db/weeks.ts'
import { loadPast, loadWorkout } from '../src/db/workout.ts'
import type { WeekType } from '../src/engine/plan.ts'
import { isReordered, leadOver, scrollFor } from '../src/ui/workout/keepInPlace.ts'
import { plannedLineOf, plannedSummary, platesText, quickAmounts, restLeft, shiftRest } from '../src/ui/workout/text.ts'
import { aheadOf, hintsFor, openRuns, personOf, setsOf, undoSpot, viewOf, type UndoSpot } from '../src/ui/workout/view.ts'
import { addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

describe('keeping the next set in place', () => {
  // What the screen would show after scrolling: where the set's top ends up.
  const placed = (scrollTop: number, top: number, bottom: number, offset = 320, height = 750) => {
    const to = scrollFor({ scrollTop, height }, { top, bottom }, offset)
    return { to, top: top - (to - scrollTop), bottom: bottom - (to - scrollTop) }
  }

  it('puts it at the same height wherever it was', () => {
    expect(placed(0, 500, 660).top).toBe(320)
    expect(placed(900, 1_400, 1_560).top).toBe(320) // further down the page
    expect(placed(900, 40, 200).top).toBe(320) // scrolled past it
  })

  it('leaves the top of the page alone', () => {
    expect(placed(0, 260, 420)).toMatchObject({ to: 0, top: 260 })
  })

  it('goes higher rather than cut off the buttons', () => {
    expect(placed(0, 500, 960).bottom).toBeLessThan(750)
  })

  it('goes lower for an Undo above it, unless that would cut off the buttons', () => {
    const header = 170
    const undo = 200 // how far above the set it starts
    const offset = header + leadOver(17, undo)
    expect(placed(0, 1_000, 1_160, offset).top - undo).toBeGreaterThan(header)
    expect(placed(0, 1_000, 1_160, offset, 500).bottom).toBeLessThan(500)
    // One that fits in the usual room moves nothing.
    expect(leadOver(17, 120)).toBe(leadOver(17))
  })

  it('follows an accessory that was moved, not one that was added, swapped or taken out', () => {
    expect(isReordered(['a', 'b', 'c'], ['c', 'a', 'b'])).toBe(true)
    expect(isReordered(['a', 'b'], ['a', 'b'])).toBe(false)
    expect(isReordered(['a', 'b'], ['a', 'b', 'c'])).toBe(false)
    expect(isReordered(['a', 'b'], ['b'])).toBe(false)
    // One out and another in, or somebody else's workout.
    expect(isReordered(['a', 'b'], ['b', 'c'])).toBe(false)
  })
})

/** An extra day with these exercises, as its screen sees it. */
async function extraDay(...exercises: string[]) {
  const db = freshDb()
  const me = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
  const session = await startSession([{ profileId: me, extra: {} }], 'home', db, 1_000)
  const entryId = (await db.entries.where('sessionId').equals(session).first())!.id
  const add = async (exerciseId: string) => {
    await addAccessory(entryId, exerciseId, { forFollowers: false }, db)
    return (await db.entries.get(entryId))!.accessories.at(-1)!.id
  }
  const ids: string[] = []
  for (const id of exercises) ids.push(await add(id))
  const view = async () => {
    const { people, gym } = await loadWorkout(undefined, db)
    return viewOf(personOf(people[0]!, await loadPast(session, db)), gym, 1_000)
  }
  let clock = 1_000
  /** Logs the next sets of these, one for each time they're named, and says where Undo for the last one is. */
  const log = async (...slotIds: string[]): Promise<UndoSpot> => {
    let moved = false
    for (const slotId of slotIds) {
      const now = await view()
      const slot = now.slots.find((s) => s.slotId === slotId)!
      const index = setsOf(now, slotId).length
      moved = now.next?.slotId === slotId && now.next.index === index
      await logSet(setFromPlan(now.person.entry, slot, index, slot.sets[index]!, { weight: 40, reps: 10 }), 0, db, ++clock)
    }
    return undoSpot(await view(), { kind: 'logged', profileId: me, slotId: slotIds.at(-1)!, moved })
  }
  return { db, me, entryId, ids: ids as [string, string, string], add, view, log }
}

describe('where Undo goes', () => {
  it('on the set itself, until its lift folds: then above what is up next', async () => {
    const { ids: [row, curl], log } = await extraDay('db-row', 'hammer-curl')
    expect(await log(row, row)).toEqual({ place: 'set' })
    expect(await log(row)).toEqual({ place: 'above', slotId: curl })
    expect(await log(curl)).toEqual({ place: 'set' })
  })

  it('above the partner that is up, inside a superset', async () => {
    const { db, entryId, ids: [row, curl], log } = await extraDay('db-row', 'hammer-curl', 'face-pull')
    await addToSuperset(entryId, row, curl, db)
    expect(await log(row, curl, row, curl, row)).toEqual({ place: 'above', slotId: curl })
  })

  it('on the set of a finished lift that was opened by hand', async () => {
    const { db, entryId, ids: [row], log } = await extraDay('db-row', 'hammer-curl')
    await setCollapsed(entryId, row, false, db)
    expect(await log(row, row, row)).toEqual({ place: 'set' })
  })

  it('under its own lift when the screen has not moved on', async () => {
    const { me, ids: [row, curl], log, view } = await extraDay('db-row', 'hammer-curl')
    // Out of order, while the row is still up.
    expect(await log(curl, curl, curl)).toEqual({ place: 'under', slotId: curl })
    expect(undoSpot(await view(), { kind: 'deleted', profileId: me, slotId: row })).toEqual({ place: 'under', slotId: row })
  })

  it('at the end when nothing is left, until something is added', async () => {
    const { me, ids: [row], log, add, view } = await extraDay('db-row')
    expect(await log(row, row, row)).toEqual({ place: 'end' })
    const curl = await add('hammer-curl')
    expect(undoSpot(await view(), { kind: 'logged', profileId: me, slotId: row, moved: true })).toEqual({ place: 'above', slotId: curl })
  })

  it('with the screen, when that goes on to another lifter', async () => {
    const { ids: [row], view } = await extraDay('db-row')
    expect(undoSpot(await view(), { kind: 'logged', profileId: 'someone', slotId: 'theirs', moved: true })).toEqual({ place: 'above', slotId: row })
  })
})

describe('doing an accessory next', () => {
  const names = (slots?: Array<{ exerciseId: string }>) => slots?.map((s) => s.exerciseId)

  it('puts it before the others, and has nothing to do for the one that is up', async () => {
    const { ids: [row, curl, face], view } = await extraDay('db-row', 'hammer-curl', 'face-pull')
    const now = await view()
    expect(aheadOf(now, face)).toEqual({ before: row })
    expect(aheadOf(now, curl)).toEqual({ before: row })
    expect(aheadOf(now, row)).toBeUndefined()
  })

  it('finishes one that is halfway first, a whole superset if it is one', async () => {
    const { db, entryId, ids: [row, curl, face], add, log, view } = await extraDay('db-row', 'hammer-curl', 'face-pull')
    await log(row)
    expect(aheadOf(await view(), face)).toMatchObject({ before: curl })
    expect(aheadOf(await view(), curl)).toBeUndefined()
    await addToSuperset(entryId, row, curl, db)
    const crunch = await add('cable-crunch')
    const ahead = aheadOf(await view(), crunch)
    expect(ahead?.before).toBe(face)
    expect(names(ahead?.after)).toEqual(['db-row', 'hammer-curl'])
  })

  it('leaves the ones that are done out of it', async () => {
    const { ids: [row, curl, face], log, view } = await extraDay('db-row', 'hammer-curl', 'face-pull')
    await log(row, row, row)
    const now = await view()
    expect(openRuns(now).flatMap((run) => names(run.slots))).toEqual(['hammer-curl', 'face-pull'])
    expect(aheadOf(now, face)).toEqual({ before: curl })
    expect(aheadOf(now, row)).toBeUndefined()
  })
})

describe('what to put on the bar', () => {
  const text = (id: string, weight: number | undefined) => platesText(weight, findExercise(id), HOME_GYM)

  it('reads one side at a time', () => {
    expect(text('bench-press', 190)).toBe('45 + 25 + 2.5 a side')
    expect(text('bench-press', 45)).toBe('Just the bar')
  })

  it('says nothing for dumbbells, bodyweight, no weight, or one the plates cannot make', () => {
    expect(text('db-row', 50)).toBeUndefined()
    expect(text('pull-up', 0)).toBeUndefined()
    expect(text('bench-press', undefined)).toBeUndefined()
    expect(text('bench-press', 30)).toBeUndefined()
    expect(text('bench-press', 400)).toBeUndefined()
  })
})

describe('the sets still to come, in a line', () => {
  const set = (reps: number, more: Partial<PlannedSet> = {}): PlannedSet => ({
    reps,
    amrap: false,
    progression: false,
    tmTest: false,
    ...more,
  })

  it('lists each, and counts repeats', () => {
    expect(
      plannedLineOf([
        { planned: set(5), weight: 90 },
        { planned: set(5), weight: 85 },
        { planned: set(5), weight: 85 },
        { planned: set(5, { amrap: true }), weight: 80 },
      ]),
    ).toBe('90×5 · 85×5 (×2) · 80×5+')
  })

  it('goes by reps alone when the weight is still to be picked', () => {
    expect(plannedLineOf([{ planned: set(8, { repsMax: 12 }) }, { planned: set(8, { repsMax: 12 }) }])).toBe('8–12 (×2)')
  })

  it('says so for a whole lift with no weight yet, no TM, or nothing left of it', () => {
    const range = [set(6, { repsMax: 8 }), set(6, { repsMax: 8 })]
    const text = (sets: PlannedSet[], missingTm = false) => plannedSummary({ sets, missingTm })
    expect(text(range)).toBe('2 × 6–8, weight picked on the day')
    expect(text(range.map((s) => ({ ...s, weight: 95 })))).toBe('95×6–8 (×2)')
    expect(text([set(5)], true)).toBe('No TM entered yet')
    expect(text(range.map((s) => ({ ...s, skipped: true })))).toBe('Left out today')
  })
})

describe('what one tap can log', () => {
  const quick = (id: string, reps: number, repsMax?: number) => quickAmounts({ reps, repsMax }, findExercise(id))

  it('is every rep count of a range, up to ten of them', () => {
    expect(quick('db-row', 8, 12)).toEqual([8, 9, 10, 11, 12])
    expect(quick('db-row', 8, 17)).toHaveLength(10)
    expect(quick('db-row', 8, 20)).toBeUndefined()
    expect(quick('db-row', 5)).toBeUndefined()
  })

  it('is a hold in fives, not its longest time', () => {
    expect(quick('plank', 30, 60)).toEqual([30, 35, 40, 45, 50, 55, 60])
    expect(quick('plank', 20, 32)).toEqual([20, 25, 30, 32])
    expect(quick('plank', 30, 120)).toBeUndefined()
  })
})

describe('a rest made longer', () => {
  const rest = { restEndsAt: 100_000, restSeconds: 90 }

  it('keeps counting down from the new time', () => {
    const longer = shiftRest(rest, 30, 10_000)
    expect(longer).toEqual({ endsAt: 130_000, seconds: 120 })
    const left = (now: number) => restLeft({ restEndsAt: longer.endsAt, restSeconds: longer.seconds }, now)
    expect([10_000, 11_000, 40_000].map(left)).toEqual([120, 119, 90])
  })

  it('keeps its length when there was time to spare, or when it is made shorter', () => {
    expect(shiftRest(rest, 30, 70_000)).toEqual({ endsAt: 130_000, seconds: 90 })
    expect(shiftRest(rest, -30, 10_000)).toEqual({ endsAt: 70_000, seconds: 90 })
  })
})

describe('what to know before a set', () => {
  /** Every set of the T1, with what's said before it, after a first week with 3 reps on the 1+ set. */
  async function hints({ type = 'normal', presetId = 'nsuns-4day', maxOut }: { type?: WeekType; presetId?: string; maxOut?: true } = {}) {
    const db = freshDb()
    const id = await addLeader(db, 'Lead', lifts(225, 275, 135, 315), 1, presetId)
    const dayId = 'd1'
    await doWorkout(db, [{ profileId: id, dayId, star: 3, top: 6 }], 1_000)
    await startWeeks([{ profileId: id, type, tms: [] }], db, 2_000)
    const session = await startSession([{ profileId: id, dayId }], 'home', db, 3_000)
    if (maxOut) await db.entries.where('sessionId').equals(session).modify({ maxOut: { [`${dayId}-t1`]: {} } })
    const { people, gym } = await loadWorkout(undefined, db)
    const view = viewOf(personOf(people[0]!, await loadPast(session, db)), gym, 3_000)
    const slot = view.slots[0]!
    return slot.sets.map((set, i) => ({ plus: set.amrap, says: hintsFor(view, slot, i, set.weight) }))
  }
  const STOP = 'Stop with a rep or two left'

  it('says to stop short of failure first, before the reps that would be a PR', async () => {
    for (const presetId of ['nsuns-4day', '531-bbb-4day']) {
      const sets = await hints({ presetId })
      expect(sets.filter((s) => s.plus).length, presetId).toBeGreaterThan(0)
      for (const { plus, says } of sets) expect(says.indexOf(STOP), presetId).toBe(plus ? 0 : -1)
    }
    const star = (await hints()).find((s) => s.plus)!
    expect(star.says[1]).toMatch(/^4 reps beats your best/)
  })

  it('leaves out what is meant to go all the way, and what is light on purpose', async () => {
    for (const how of [{ type: 'tmTest' }, { type: 'deload' }, { maxOut: true }] as const) {
      const sets = await hints(how)
      expect(sets.length).toBeGreaterThan(0)
      expect(sets.flatMap((s) => s.says)).not.toContain(STOP)
    }
  })
})
