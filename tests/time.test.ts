import { describe, expect, it } from 'vitest'
import { findExercise } from '../src/data/exercises.ts'
import { findScheme } from '../src/data/schemes.ts'
import { DEFAULT_REST } from '../src/engine/defaults.ts'
import type { PlannedSet, PlannedSlot } from '../src/engine/plan.ts'
import { cuttable, fitInto, fullPace, paceFrom, timeLeft, trimLine } from '../src/engine/time.ts'

const set = (extra: Partial<PlannedSet> = {}): PlannedSet => ({ weight: 100, reps: 5, pct: 70, amrap: false, progression: false, tmTest: false, ...extra })
const slot = (slotId: string, exerciseId: string, schemeId: string, sets: PlannedSet[], role: 'main' | 'accessory' = 'main'): PlannedSlot => ({
  slotId,
  exerciseId,
  role,
  schemeId,
  kind: role === 'main' ? 'percent' : 'range',
  missingTm: false,
  warmups: [],
  sets,
})
const T1 = slot('t1', 'bench-press', 'nsuns-t1-bench', [
  set({ pct: 75 }),
  set({ pct: 85, reps: 3 }),
  set({ pct: 95, reps: 1, amrap: true, progression: true }),
  ...Array.from({ length: 6 }, () => set()),
])
const T2 = slot('t2', 'overhead-press', 'nsuns-t2-ohp', [set(), set(), set()])
const acc = (id: string, exerciseId: string, sets = 3) => slot(id, exerciseId, `range-${sets}x8-12`, Array.from({ length: sets }, () => set({ pct: undefined })), 'accessory')
const curl = acc('a1', 'db-curl')
const pushdown = acc('a2', 'triceps-pushdown')
const curl2 = acc('a3', 'hammer-curl', 4)

const PACE = { heavy: 200, main: 150, accessory: 120, change: 400 }

describe('pace', () => {
  const at = (slotId: string, seconds: number, extra: object = {}) => ({ sessionId: 's', slotId, role: 'main' as const, warmup: false, reps: 5, pct: 70, at: seconds * 1000, ...extra })

  it('is the middle gap between sets, so one long break does not count', () => {
    const sets = [0, 150, 300, 440, 1200, 1360, 1500].map((s) => at('t1', s))
    expect(paceFrom(sets).main).toBe(150)
  })

  it('keeps rests after heavy sets, accessories and changes of lift apart', () => {
    const heavy = Array.from({ length: 6 }, (_, i) => at('t1', i * 210, { reps: 3, pct: 90 }))
    const accessory = Array.from({ length: 6 }, (_, i) => at('a1', 5000 + i * 100, { role: 'accessory', pct: undefined }))
    const pace = paceFrom([...heavy, ...accessory])
    expect(pace).toEqual({ heavy: 210, accessory: 100 })
  })

  it('counts the rest before a heavy + set with the long ones', () => {
    // 5s week: 65 and 75% × 5, then 85% × 5+. Six cycles' worth of the gap before it.
    const sets = Array.from({ length: 6 }, (_, i) => [
      at(`m${i}`, i * 1000),
      at(`m${i}`, i * 1000 + 200, { pct: 85, amrap: true }),
    ]).flat()
    expect(paceFrom(sets)).toMatchObject({ heavy: 200 })
    expect(paceFrom(sets).main).toBeUndefined()
  })

  it('ignores sets logged together and long breaks, and needs a few to go by', () => {
    expect(paceFrom([at('t1', 0), at('t1', 1), at('t1', 2), at('t1', 3), at('t1', 4), at('t1', 5), at('t1', 6)])).toEqual({})
    expect(paceFrom([at('t1', 0), at('t1', 150)])).toEqual({})
  })

  it('falls back on the usual rests', () => {
    expect(fullPace({ main: 100 }, DEFAULT_REST)).toEqual({ heavy: 220, main: 100, accessory: 130, change: 360 })
  })
})

describe('timeLeft', () => {
  it('adds a change of lift and the rest after each set', () => {
    // Change, 3 × main rests between 4... sets 1–3 of T2: change + 2 rests.
    expect(timeLeft({ slots: [T2], logged: [], pace: PACE })).toBe(400 + 2 * 150)
  })

  it('allows for the long rest before a heavy + set', () => {
    const fives = slot('m', 'squat', '531-main', [set({ pct: 65 }), set({ pct: 75 }), set({ pct: 85, amrap: true })])
    expect(timeLeft({ slots: [fives], logged: [], pace: PACE })).toBe(400 + 150 + 200)
  })

  it('leaves out what is done or skipped', () => {
    const skipped = { ...T2, sets: [set(), set(), set({ skipped: true })] }
    expect(timeLeft({ slots: [skipped], logged: [{ slotId: 't2', index: 0, warmup: false }], pace: PACE })).toBe(150)
    expect(timeLeft({ slots: [T2], logged: [0, 1, 2].map((index) => ({ slotId: 't2', index, warmup: false })), pace: PACE })).toBe(0)
  })

  it('goes straight on to a superset partner', () => {
    const apart = timeLeft({ slots: [curl, pushdown], logged: [], pace: PACE })
    const together = timeLeft({ slots: [curl, pushdown], logged: [], supersets: [['a1', 'a2']], pace: PACE })
    // Three rests become three straight-ons.
    expect(apart - together).toBe(3 * (120 - 60))
  })
})

describe('what can go', () => {
  it('keeps everything up to the 1+ set', () => {
    expect(cuttable(T1, findScheme)).toEqual([3, 4, 5, 6, 7, 8])
    expect(cuttable(T2, findScheme)).toEqual([0, 1, 2])
  })

  it('keeps all of a 5/3/1 main lift, a deload and a 1RM day', () => {
    expect(cuttable(slot('m', 'squat', '531-main', [set(), set(), set({ amrap: true })]), findScheme)).toEqual([])
    expect(cuttable(slot('m', 'squat', 'nsuns-t1-squat', [set(), set(), set()]), findScheme)).toEqual([])
    expect(cuttable({ ...T1, maxOut: { target: 300 } }, findScheme)).toEqual([])
  })
})

describe('fitInto', () => {
  const doing = { slots: [T1, T2, curl, pushdown, curl2], logged: [], pace: PACE }
  const total = timeLeft(doing)
  const fit = (seconds: number, extra: object = {}, pinned?: Set<string>) => fitInto({ ...doing, ...extra }, seconds, findExercise, findScheme, pinned)

  it('changes nothing when it fits already', () => {
    expect(fit(total)).toEqual({ trim: { skips: {}, supersets: [] }, seconds: total, fits: true })
  })

  it('supersets first, pairing different muscles', () => {
    const { trim, fits } = fit(total - 100)
    expect(trim).toEqual({ skips: {}, supersets: [['a1', 'a2']] })
    expect(fits).toBe(true)
  })

  it('then takes accessories to two sets, the longest first, then drops them from the end', () => {
    const some = fit(total - 400)
    expect(some.trim.skips['a3']).toEqual([2, 3])
    expect(some.trim.skips['t2']).toBeUndefined()
    const more = fit(total - 1100)
    expect(more.trim.skips['a3']).toEqual([0, 1, 2, 3])
    expect(more.trim.skips['t1']).toBeUndefined()
  })

  it('drops a pinned accessory after the others', () => {
    // Enough to lose one whole accessory, but not two.
    const without = (pinned?: Set<string>) => {
      const { skips } = fit(total - 700, {}, pinned).trim
      return ['a1', 'a2', 'a3'].filter((id) => skips[id]?.length === doing.slots.find((s) => s.slotId === id)!.sets.length)
    }
    expect(without()).toEqual(['a3'])
    expect(without(new Set(['a3']))).toEqual(['a2'])
  })

  it('cuts volume last, never the sets up to the 1+', () => {
    const { trim, fits } = fit(60)
    expect(fits).toBe(false)
    expect(trim.skips).toEqual({
      t1: [3, 4, 5, 6, 7, 8],
      t2: [0, 1, 2],
      a1: [0, 1, 2],
      a2: [0, 1, 2],
      a3: [0, 1, 2, 3],
    })
    // Nothing's left to pair up.
    expect(trim.supersets).toEqual([])
  })

  it('leaves what is logged alone', () => {
    const logged = [{ slotId: 'a3', index: 0, warmup: false }]
    const { trim } = fit(60, { logged })
    expect(trim.skips['a3']).toEqual([1, 2, 3])
  })

  it('is as long as it says once done', () => {
    const { trim, seconds } = fit(total - 700)
    const slots = doing.slots.map((s) => ({ ...s, sets: s.sets.map((x, i) => (trim.skips[s.slotId]?.includes(i) ? { ...x, skipped: true } : x)) }))
    expect(timeLeft({ ...doing, slots, supersets: trim.supersets })).toBe(seconds)
    expect(seconds).toBeLessThanOrEqual(total - 700)
  })

  it('describes each cut', () => {
    expect(trimLine(T1, [3, 4, 5, 6, 7, 8], findScheme)).toEqual({ left: 3, was: 9, star: true })
    expect(trimLine(T2, [2], findScheme)).toEqual({ left: 2, was: 3, star: false })
  })
})
