import { describe, expect, it } from 'vitest'
import { addAccessory, addToSuperset, applyAccessoryGroup, moveAccessory, removeAccessory } from '../src/db/accessories.ts'
import { planDay } from '../src/db/plans.ts'
import { saveAccessoryGroup } from '../src/db/programs.ts'
import { startSession } from '../src/db/sessions.ts'
import { nextSet } from '../src/engine/session.ts'
import { addLeader, freshDb, lifts, planFor } from './helpers.ts'

const PICKS = { a: 'face-pull', b: 'db-lateral-raise', c: 'hammer-curl', d: 'cable-crunch' } as const
type Name = keyof typeof PICKS

/** A day with four accessories, a to d, started or planned ahead. */
async function dayWithFour(planned = false) {
  const db = freshDb()
  const me = await addLeader(db, 'Lead', lifts(225, 275, 135, 315))
  const sessionId = planned ? undefined : await startSession([{ profileId: me, dayId: 'd1' }], 'home', db)
  const entryId = sessionId ? (await db.entries.where('sessionId').equals(sessionId).first())!.id : await planDay(me, 'd1', db)
  for (const id of Object.values(PICKS)) await addAccessory(entryId, id, { forFollowers: false }, db)
  const entry = async () => (await db.entries.get(entryId))!
  const ids = Object.fromEntries((await entry()).accessories.map((p, i) => ['abcd'[i], p.id])) as Record<Name, string>
  return {
    db,
    me,
    entryId,
    ids,
    entry,
    move: (pick: Name, before: Name) => moveAccessory(entryId, ids[pick], ids[before], db),
    superset: (one: Name, other: Name) => addToSuperset(entryId, ids[one], ids[other], db),
    /** "dabc": what's done when, by letter, with a ? for anything picked since. */
    order: async () => (await entry()).accessories.map((p) => Object.entries(PICKS).find(([, id]) => id === p.exerciseId)?.[0] ?? '?').join(''),
  }
}

describe('changing the order of accessories', () => {
  it('moves one ahead of another, and the next set follows', async () => {
    const { db, me, entryId, ids, move, order } = await dayWithFour()
    const before = (await planFor(db, me, entryId)).slots
    await move('d', 'a')
    expect(await order()).toBe('dabc')
    const { slots } = await planFor(db, me, entryId)
    const main = slots.filter((s) => s.role === 'main')
    // The main lifts are still first, and in the program's order.
    expect(slots.slice(0, main.length)).toEqual(before.slice(0, main.length))
    const mainDone = main.flatMap((s) => s.sets.map((_, index) => ({ slotId: s.slotId, index, warmup: false })))
    expect(nextSet(slots, mainDone)).toEqual({ slotId: ids.d, index: 0 })
  })

  it('does it once, however often it is tapped', async () => {
    const { move, order } = await dayWithFour()
    await Promise.all([move('c', 'b'), move('c', 'b')])
    await move('c', 'b')
    expect(await order()).toBe('acbd')
  })

  it('moves a superset as one, and puts nothing inside another', async () => {
    const { ids, entry, move, superset, order } = await dayWithFour()
    await superset('b', 'd') // c is between them on the page
    await move('d', 'a')
    expect(await order()).toBe('bdac')
    await move('c', 'd')
    expect(await order()).toBe('cbda')
    expect((await entry()).supersets).toEqual([[ids.b, ids.d]])
  })

  it('goes before a superset whose exercises are apart on the page', async () => {
    const { move, superset, order } = await dayWithFour()
    await superset('a', 'c')
    await move('d', 'c')
    expect(await order()).toBe('dabc')
  })

  it('leaves it alone when there is nowhere to go', async () => {
    const { db, entryId, ids, move, superset, order } = await dayWithFour()
    await superset('b', 'c')
    await move('c', 'b') // its own partner
    expect(await order()).toBe('abcd')
    await removeAccessory(entryId, ids.a, db)
    await move('d', 'a') // taken out meanwhile
    await move('a', 'd')
    expect(await order()).toBe('bcd')
  })

  it('keeps one that arrives at the same moment', async () => {
    const { db, entryId, move, order } = await dayWithFour()
    await Promise.all([move('d', 'a'), addAccessory(entryId, 'plank', { forFollowers: false }, db)])
    expect(await order()).toBe('dabc?')
  })

  it('works on a day planned ahead, and the workout starts in that order', async () => {
    const { db, me, entryId, move, order } = await dayWithFour(true)
    await move('c', 'a')
    await startSession([{ profileId: me, dayId: 'd1' }], 'home', db)
    expect(await db.entries.get(entryId)).toMatchObject({ status: 'active' })
    expect(await order()).toBe('cabd')
  })

  it('is what a saved group comes back in, supersets and all', async () => {
    const { db, me, entryId, entry, move, superset, order } = await dayWithFour()
    await superset('a', 'c')
    await move('d', 'a')
    const { accessories, supersets } = await entry()
    await saveAccessoryGroup(me, 'd1', {
      name: 'Arms and abs',
      items: accessories.map((p) => ({ exerciseId: p.exerciseId, sets: p.sets, reps: p.reps })),
      supersets: supersets!.map((g) => g.map((id) => accessories.findIndex((p) => p.id === id))),
    }, db)

    await db.entries.update(entryId, { accessories: [], supersets: [] })
    const group = (await db.programs.get(me))!.program!.days.find((d) => d.id === 'd1')!.groups![0]!
    await applyAccessoryGroup(entryId, group, { forFollowers: false }, db)
    expect(await order()).toBe('dabc')
    const again = await entry()
    expect(again.supersets).toEqual([['face-pull', 'hammer-curl'].map((id) => again.accessories.find((p) => p.exerciseId === id)!.id)])
  })
})
