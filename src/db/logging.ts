import { findScheme } from '../data/schemes.ts'
import { findDay } from '../engine/deload.ts'
import { drivesTm } from '../engine/maxout.ts'
import type { PlannedSet, PlannedSlot } from '../engine/plan.ts'
import { repeatedSets } from '../engine/records.ts'
import { db as defaultDb, newId, type EntryRow, type SetRow, type WigwamDb } from './db.ts'
import { loadWeekProgram } from './weeks.ts'

// The sets of a workout, saved the moment they're logged, each person's rest,
// and today's changes to what those sets are: skips, nudged weights, swaps
// and 1RM days.

export type NewSet = Omit<SetRow, 'id' | 'at'>

/** A set to log, with the prescription copied in from the plan. */
export function setFromPlan(
  entry: Pick<EntryRow, 'id' | 'profileId' | 'sessionId' | 'weekId' | 'dayId'>,
  slot: PlannedSlot,
  index: number,
  planned: PlannedSet,
  actual: { weight: number; reps: number; rpe?: number; note?: string },
  warmup = false,
): NewSet {
  return {
    profileId: entry.profileId,
    sessionId: entry.sessionId,
    entryId: entry.id,
    weekId: entry.weekId,
    dayId: entry.dayId,
    slotId: slot.slotId,
    index,
    role: slot.role,
    exerciseId: slot.exerciseId,
    warmup,
    schemeId: slot.schemeId,
    prescribedWeight: planned.weight,
    prescribedReps: planned.reps,
    prescribedRepsMax: planned.repsMax,
    pct: planned.pct,
    amrap: planned.amrap,
    progression: planned.progression,
    tmTest: planned.tmTest,
    ...(planned.maxOut ? { maxOut: planned.maxOut } : {}),
    tmExerciseId: slot.tmExerciseId,
    tm: slot.tm,
    ...actual,
  }
}

const setKey = (s: Pick<SetRow, 'slotId' | 'index' | 'warmup'>) => `${s.warmup ? 'warmup' : 'work'}:${s.slotId}:${s.index}`

/** Which sets one person's workout already has saved. */
async function savedKeys(entryId: string, db: WigwamDb): Promise<Set<string>> {
  return new Set((await db.sets.where('entryId').equals(entryId).toArray()).map(setKey))
}

/**
 * Logs a set and starts that person's rest in one write, so neither is ever
 * saved without the other. Each set is saved once: a second tap before the
 * screen catches up changes nothing, and returns undefined. The screen only
 * shows one row per set, so a second one would count in volume unseen.
 */
export async function logSet(
  set: NewSet,
  restSeconds: number | undefined,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<string | undefined> {
  const id = newId()
  return db.transaction('rw', [db.sets, db.entries], async () => {
    if ((await savedKeys(set.entryId, db)).has(setKey(set))) return undefined
    await db.sets.add({ ...set, id, at: now })
    if (restSeconds) await db.entries.update(set.entryId, { restEndsAt: now + restSeconds * 1000, restSeconds })
    // 0 is "straight on" (into a superset partner): any rest still showing is over.
    else if (restSeconds === 0) await db.entries.update(set.entryId, { restEndsAt: undefined, restSeconds: undefined })
    // A nudged weight has done its job once a set is logged: that set's weight carries on.
    const entry = await db.entries.get(set.entryId)
    if (entry?.weights?.[set.slotId] !== undefined) {
      const weights = { ...entry.weights }
      delete weights[set.slotId]
      await db.entries.update(set.entryId, { weights })
    }
    return id
  })
}

/** Leaves a set out of today's workout, or puts it back. Not once it's logged. */
export async function skipSet(
  entryId: string,
  slotId: string,
  index: number,
  skipped: boolean,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', [db.entries, db.sets], async () => {
    const logged = await db.sets
      .where('entryId')
      .equals(entryId)
      .filter((s) => !s.warmup && s.slotId === slotId && s.index === index)
      .count()
    if (logged && skipped) throw new Error("That set's already logged. Delete it instead.")
    const entry = await db.entries.get(entryId)
    if (!entry) return
    const now = new Set(entry.skips?.[slotId] ?? [])
    if (skipped) now.add(index)
    else now.delete(index)
    const skips = { ...entry.skips, [slotId]: [...now].sort((a, b) => a - b) }
    if (skips[slotId]!.length === 0) delete skips[slotId]
    await db.entries.update(entryId, { skips })
  })
}

/** Today's weight for a rep-range exercise, nudged before the next set. Undefined goes back to the plan's. */
export async function setSlotWeight(
  entryId: string,
  slotId: string,
  weight: number | undefined,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    const entry = await db.entries.get(entryId)
    if (!entry) return
    const weights = { ...entry.weights }
    if (weight === undefined) delete weights[slotId]
    else weights[slotId] = weight
    await db.entries.update(entryId, { weights })
  })
}

/** All of a lift's warm-ups in one tap. Any already saved are left as they are. */
export async function logWarmups(sets: NewSet[], db: WigwamDb = defaultDb, now = Date.now()): Promise<string[]> {
  return db.transaction('rw', db.sets, async () => {
    const saved = new Map<string, Set<string>>()
    for (const entryId of new Set(sets.map((s) => s.entryId))) saved.set(entryId, await savedKeys(entryId, db))
    const rows = sets
      .filter((s) => !saved.get(s.entryId)?.has(setKey(s)))
      // A millisecond apart, so they keep their order in history.
      .map((s, i) => ({ ...s, id: newId(), at: now + i }))
    await db.sets.bulkAdd(rows)
    return rows.map((r) => r.id)
  })
}

export async function updateSet(
  id: string,
  changes: Partial<Pick<SetRow, 'weight' | 'reps' | 'rpe' | 'note'>>,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.sets.update(id, changes)
}

export async function deleteSets(ids: string[], db: WigwamDb = defaultDb): Promise<void> {
  await db.sets.bulkDelete(ids)
}

/** Puts a deleted set back just as it was, unless its place has been taken since. */
export async function restoreSet(set: SetRow, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.sets, db.entries], async () => {
    const entry = await db.entries.get(set.entryId)
    if (!entry || (set.role === 'accessory' && !entry.accessories.some((a) => a.id === set.slotId))) {
      throw new Error("That exercise isn't in the workout any more.")
    }
    if ((await savedKeys(set.entryId, db)).has(setKey(set))) throw new Error('That set has been logged again since.')
    await db.sets.add(set)
  })
}

/** Copies of sets that old double taps left behind (see `repeatedSets`). */
export async function findRepeats(db: WigwamDb = defaultDb): Promise<string[]> {
  return repeatedSets(await db.sets.toArray())
}

/** Removes them, looking again first, so only what's a copy right now goes. Returns how many went. */
export async function removeRepeats(db: WigwamDb = defaultDb): Promise<number> {
  return db.transaction('rw', db.sets, async () => {
    const ids = await findRepeats(db)
    await db.sets.bulkDelete(ids)
    return ids.length
  })
}

/** Undefined clears the countdown. */
export async function setRest(
  entryId: string,
  restEndsAt: number | undefined,
  restSeconds: number | undefined,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.entries.update(entryId, { restEndsAt, restSeconds })
}

export async function workingSetsLogged(entryId: string, slotId: string, db: WigwamDb): Promise<number> {
  return db.sets
    .where('entryId')
    .equals(entryId)
    .filter((s) => s.slotId === slotId && !s.warmup)
    .count()
}

/**
 * Makes a main lift a 1RM day for today, or puts it back (undefined). Only
 * the lift that drives a TM, only on a normal week, and not once a working
 * set is logged on it. The goal can change until the last attempt.
 */
export async function setMaxOut(
  entryId: string,
  slotId: string,
  choice: { goal?: number } | undefined,
  db: WigwamDb = defaultDb,
): Promise<void> {
  if (choice?.goal !== undefined && !(choice.goal > 0)) throw new Error('A goal needs to be a weight.')
  await db.transaction('rw', [db.entries, db.sets, db.weeks, db.programs, db.profiles], async () => {
    const entry = await db.entries.get(entryId)
    if (!entry) return
    const on = entry.maxOut?.[slotId] !== undefined
    if (on !== (choice !== undefined) && (await workingSetsLogged(entryId, slotId, db))) {
      throw new Error('Sets are already logged for that lift.')
    }
    if (choice) {
      const week = await db.weeks.get(entry.weekId)
      if (week?.type !== 'normal') throw new Error('A 1RM day is for a normal week.')
      const program = await loadWeekProgram(entry.profileId, week, db)
      const slot = findDay(program, entry.dayId)?.mains.find((m) => m.id === slotId)
      if (!slot || !drivesTm(findScheme(slot.schemeId))) throw new Error('Only the T1 or main lift can be a 1RM day.')
    }
    const maxOut = { ...entry.maxOut }
    if (choice) maxOut[slotId] = choice.goal !== undefined ? { goal: choice.goal } : {}
    else delete maxOut[slotId]
    // The sets are different ones now: a nudge or a skip meant for the old ones goes.
    const weights = { ...entry.weights }
    const skips = { ...entry.skips }
    if (on !== (choice !== undefined)) {
      delete weights[slotId]
      delete skips[slotId]
    }
    await db.entries.update(entryId, { maxOut, weights, skips })
  })
}

/** Today only. Undefined puts the programmed lift back. */
export async function swapExercise(
  entryId: string,
  slotId: string,
  exerciseId: string | undefined,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', [db.entries, db.sets], async () => {
    // Half a slot logged as one lift and half as another would be nonsense.
    if (await workingSetsLogged(entryId, slotId, db)) throw new Error('Sets are already logged for that lift.')
    const entry = await db.entries.get(entryId)
    if (!entry) return
    const swaps = { ...entry.swaps }
    if (exerciseId) swaps[slotId] = exerciseId
    else delete swaps[slotId]
    await db.entries.update(entryId, { swaps })
  })
}
