import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { HOME_GYM } from '../src/data/gym.ts'
import type { PlannedSet } from '../src/engine/plan.ts'
import { scrollFor } from '../src/ui/workout/keepInPlace.ts'
import { plannedLineOf, platesText } from '../src/ui/workout/text.ts'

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
})
