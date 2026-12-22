import type { AccessoryGroup } from '../engine/program.ts'
import { db as defaultDb, newId, ownTable, type SavedDayRow, type WigwamDb } from './db.ts'

// Exercise selections saved from extra days, shared by everyone on the
// phone: only exercises, sets and reps, since weights are worked out per person.

export async function loadSavedDays(db: WigwamDb = defaultDb): Promise<SavedDayRow[]> {
  return (await ownTable(db, 'savedDays').toArray()).sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Saves an extra day's exercises to use again, and names the workout after
 * it. Saving under a name that's taken replaces that one, which is how a
 * saved day is changed.
 */
export async function saveDay(
  entryId: string,
  day: Omit<AccessoryGroup, 'id'>,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<string> {
  const name = day.name.trim()
  if (!name) throw new Error('Give it a name.')
  if (day.items.length === 0) throw new Error('Add an exercise first.')
  return db.transaction('rw', [db.savedDays, db.entries], async () => {
    const same = (await ownTable(db, 'savedDays').toArray()).find((d) => d.name.toLowerCase() === name.toLowerCase())
    const id = same?.id ?? newId()
    await ownTable(db, 'savedDays').put({ ...day, id, name, createdAt: same?.createdAt ?? now })
    await db.entries.update(entryId, { extra: { name, savedId: id } })
    return id
  })
}

/** Workouts done from it keep everything they logged, and their name. */
export async function deleteSavedDay(id: string, db: WigwamDb = defaultDb): Promise<void> {
  await ownTable(db, 'savedDays').delete(id)
}
