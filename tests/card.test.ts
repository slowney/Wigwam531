import { describe, expect, it } from 'vitest'
import { PRESETS } from '../src/data/presets.ts'
import { makeCard } from '../src/engine/card.ts'
import { resolveProgram, type Program } from '../src/engine/program.ts'
import { programChanges } from '../src/engine/programDiff.ts'
import {
  addDay,
  addOwnGroup,
  addPinned,
  moveDay,
  moveMainSlot,
  overridesFrom,
  pruneOverrides,
  removeDay,
  removeMainSlot,
  removeOwnGroup,
  renameDay,
  setDayFocus,
  setFlexSlots,
  updateMainSlot,
} from '../src/engine/programEdit.ts'
import { same } from '../src/engine/same.ts'

const DAY = 86_400_000
const nsuns = PRESETS[0]!
const bench = nsuns.days[0]!.mains[0]!
const second = nsuns.days[0]!.mains[1]!
const day1 = nsuns.days[0]!.name

describe('a card', () => {
  const set = (id: string, weight: number, reps: number, at: number, extra: object = {}) => ({
    id, exerciseId: 'squat', weight, reps, at, warmup: false, prescribed: { weight, reps }, weekId: 'w1', sessionId: 's1', ...extra,
  })
  const input: Parameters<typeof makeCard>[0] = {
    profile: { id: 'p', name: 'Ann', color: '#fff' },
    program: 'nSuns',
    follows: false,
    lifts: ['squat', 'bench-press', 'deadlift'],
    tms: { 'bench-press': 150, squat: 225, 'overhead-press': 90 },
    sets: [set('a', 225, 5, DAY), set('b', 205, 5, 30 * DAY, { weekId: 'w2', sessionId: 's2' }), set('c', 95, 5, 60 * DAY, { weekId: 'light' }), set('d', 500, 0, 30 * DAY, { weekId: 'w2', sessionId: 's2' })],
    weeks: [{ endedAt: 5 }, { completedAt: 6 }, { endedAt: 7, restartedAt: 8 }, {}],
    deloads: new Set(['light']),
    nameOf: () => undefined,
  }

  it('has the lifts they have a TM for, in order, with the best set and how they are doing now', () => {
    const card = makeCard(input)
    expect(card.lifts.map((l) => l.exerciseId)).toEqual(['squat', 'bench-press'])
    const [squat, benchPress] = card.lifts
    // A deload's light sets and a missed one say nothing about how strong they are.
    expect(squat!.best).toMatchObject({ weight: 225, reps: 5, at: DAY })
    expect(squat!.e1rm).toBeLessThan(squat!.best!.e1rm)
    expect(squat!.e1rm).toBeGreaterThan(205)
    expect(benchPress).toEqual({ exerciseId: 'bench-press', tm: 150 })
  })

  it('counts finished weeks, not restarted ones, and leaves out what is not so', () => {
    const card = makeCard(input)
    expect(card.weeks).toBe(2)
    expect('follows' in card).toBe(false)
    expect(makeCard({ ...input, follows: true, program: undefined })).toMatchObject({ follows: true })
    expect('program' in makeCard({ ...input, program: undefined })).toBe(false)
  })
})

describe('what changed in a program', () => {
  const changes = (change: (p: Program) => Program) => programChanges(nsuns, change(nsuns))

  it('is nothing for the same program, or one only renamed', () => {
    expect(changes((p) => p)).toEqual([])
    expect(changes((p) => ({ ...p, name: 'Garage plan' }))).toEqual([])
  })

  it('names the lift and the day', () => {
    expect(changes((p) => updateMainSlot(p, bench.id, { exerciseId: 'floor-press' }))).toEqual([
      { kind: 'liftSwapped', day: day1, exerciseId: 'floor-press', from: 'bench-press' },
    ])
    expect(changes((p) => updateMainSlot(p, second.id, { schemeId: 'nsuns-t2-sumo' }))).toEqual([
      { kind: 'liftChanged', day: day1, exerciseId: second.exerciseId, schemeId: 'nsuns-t2-sumo' },
    ])
    expect(changes((p) => updateMainSlot(p, second.id, { tmExerciseId: 'squat' }))).toEqual([
      { kind: 'liftChanged', day: day1, exerciseId: second.exerciseId, schemeId: second.schemeId, tmFrom: 'squat' },
    ])
    expect(changes((p) => removeMainSlot(p, second.id))).toEqual([{ kind: 'liftRemoved', day: day1, exerciseId: second.exerciseId }])
    expect(changes((p) => moveMainSlot(p, second.id, -1))).toEqual([{ kind: 'order', day: day1 }])
    expect(changes((p) => addPinned(p, 'd1', 'face-pull', () => 'x'))).toEqual([{ kind: 'pinned', day: day1, exerciseId: 'face-pull' }])
    expect(changes((p) => setFlexSlots(p, 'd1', 1, () => 'x'))).toEqual([{ kind: 'accessories', day: day1 }])
    expect(changes((p) => setDayFocus(p, 'd1', 'lower'))).toEqual([{ kind: 'accessories', day: day1 }])
  })

  it('and days that come, go, move or get another name', () => {
    expect(changes((p) => renameDay(p, 'd1', 'Bench day'))).toEqual([{ kind: 'dayRenamed', day: 'Bench day', from: day1 }])
    expect(changes((p) => moveDay(p, 'd1', 1))).toContainEqual({ kind: 'daysMoved' })
    const without = changes((p) => removeDay(p, 'd2'))
    expect(without).toContainEqual({ kind: 'dayRemoved', day: nsuns.days[1]!.name })
    // The ones after it move up a number, which isn't news.
    expect(without.filter((c) => c.kind === 'dayRenamed')).toEqual([])
    expect(changes((p) => addDay(p, () => 'new')).map((c) => c.kind)).toEqual(['dayAdded'])
  })

  it('is one line for another program', () => {
    const other = { ...nsuns, name: 'BBB', days: nsuns.days.map((d) => ({ ...d, id: `x${d.id}` })) }
    expect(programChanges(nsuns, other)).toEqual([{ kind: 'program', name: 'BBB' }])
  })
})

describe('keeping your own version', () => {
  const group = { name: 'Arms', items: [{ exerciseId: 'face-pull', sets: 3, reps: [10, 12] as [number, number] }] }

  it('is worked out from the program they had, and gives the same program back', () => {
    const mine = updateMainSlot(nsuns, bench.id, { exerciseId: 'floor-press', tmExerciseId: 'bench-press' })
    const overrides = overridesFrom(nsuns, mine)
    expect(Object.keys(overrides.slots)).toEqual([bench.id])
    expect(same(resolveProgram(nsuns, overrides).days, mine.days)).toBe(true)
    expect(overridesFrom(nsuns, nsuns)).toEqual({ slots: {} })
  })

  it('keeps accessory groups of their own, a day at a time', () => {
    let ids = 0
    const two = addOwnGroup(addOwnGroup(undefined, 'd1', group, () => `g${++ids}`), 'd1', { ...group, name: 'Back' }, () => `g${++ids}`)
    expect(resolveProgram(nsuns, two).days[0]!.groups!.map((g) => g.name)).toEqual(['Arms', 'Back'])
    expect(resolveProgram(nsuns, two).days[1]).toEqual(nsuns.days[1])
    expect(removeOwnGroup(removeOwnGroup(two, 'g1'), 'g2')).toEqual({ slots: {} })
    expect(overridesFrom(nsuns, resolveProgram(nsuns, two)).groups!['d1']).toHaveLength(2)
  })

  it('goes when the lift or the day does', () => {
    const overrides = addOwnGroup({ slots: { [bench.id]: { warmups: false }, [second.id]: { warmups: true } } }, 'd2', group, () => 'g')
    expect(Object.keys(pruneOverrides(overrides, removeMainSlot(nsuns, bench.id)).slots)).toEqual([second.id])
    expect(pruneOverrides(overrides, removeDay(nsuns, 'd2'))).toEqual({ slots: overrides.slots })
    expect(pruneOverrides(undefined, nsuns)).toEqual({ slots: {} })
  })
})

it('tells two things apart whatever order their fields come in', () => {
  expect(same({ a: 1, b: { c: [1, 2], d: undefined } }, { b: { c: [1, 2] }, a: 1 })).toBe(true)
  expect(same({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
})
