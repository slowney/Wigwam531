import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import type { PlannedSet } from '../src/engine/plan.ts'
import { startSession } from '../src/db/sessions.ts'
import { startWeeks } from '../src/db/weeks.ts'
import { loadPast, loadWorkout } from '../src/db/workout.ts'
import type { WeekType } from '../src/engine/plan.ts'
import { scrollFor } from '../src/ui/workout/keepInPlace.ts'
import { plannedLineOf, plannedSummary, platesText, quickAmounts, restLeft, shiftRest } from '../src/ui/workout/text.ts'
import { hintsFor, personOf, viewOf } from '../src/ui/workout/view.ts'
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
