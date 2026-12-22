import { extraDayId, isExtraDay } from '../engine/extra.ts'
import type { AccessoryPick } from '../engine/plan.ts'
import type { ProgramDay } from '../engine/program.ts'
import { deloadPreset, pickFor, setsCap, withGroup } from './accessories.ts'
import { db as defaultDb, newId, ownTable, type EntryRow, type WeekRow, type WigwamDb } from './db.ts'
import { ensureFirstWeek, loadWeekOverview } from './weeks.ts'

// How one person's day starts out, whether it's starting now or being planned
// ahead, and extra days on top of the program.

/** A day of this person's that can be started or planned: their week's going, and the day's still to do. */
export async function openDay(
  profileId: string,
  dayId: string,
  db: WigwamDb,
  now: number,
): Promise<{ week: WeekRow; day: ProgramDay }> {
  const week = await ensureFirstWeek(profileId, db, now)
  const overview = await loadWeekOverview(profileId, db)
  const name = (await db.profiles.get(profileId))?.name ?? 'Someone'
  if (overview.complete) throw new Error(`${name}'s week is finished. Start the next week first.`)
  const day = overview.pending.find((d) => d.id === dayId)
  if (!day) throw new Error(`${name} has already done that day.`)
  return { week, day }
}

/** A day's entry as it starts out: its pinned accessories, or a 5/3/1 deload's preset. */
export async function freshEntry(
  profileId: string,
  week: WeekRow,
  day: ProgramDay,
  sessionId: string,
  status: 'active' | 'planned',
  db: WigwamDb,
): Promise<EntryRow> {
  // Pinned accessories become today's picks like any other, so they can
  // be resized or dropped for today without touching the program.
  const pinned: AccessoryPick[] = []
  for (const slot of day.accessories) {
    if (slot.kind !== 'pinned') continue
    const pick = await pickFor(profileId, slot.exerciseId, db, week)
    if (pick) pinned.push({ ...pick, pinned: true })
  }
  const preset = await deloadPreset(profileId, week, day, db)
  return {
    id: newId(),
    sessionId,
    profileId,
    weekId: week.id,
    dayId: day.id,
    swaps: {},
    accessories: preset ?? pinned,
    status,
  }
}

/**
 * An extra day's entry: empty, or a saved day's exercises. It goes by the
 * week it's done in (for volume), but a finished week can still have one.
 */
export async function freshExtra(
  profileId: string,
  savedId: string | undefined,
  sessionId: string,
  status: 'active' | 'planned',
  db: WigwamDb,
  now: number,
): Promise<EntryRow> {
  const week = await ensureFirstWeek(profileId, db, now)
  const entry: EntryRow = {
    id: newId(),
    sessionId,
    profileId,
    weekId: week.id,
    dayId: extraDayId(newId()),
    extra: {},
    swaps: {},
    accessories: [],
    status,
  }
  const saved = savedId === undefined ? undefined : await ownTable(db, 'savedDays').get(savedId)
  return saved ? { ...entry, extra: { name: saved.name, savedId: saved.id }, ...withGroup(entry, saved, setsCap(week)) } : entry
}

/**
 * Plans an extra day, to fill in now and start whenever. One that was
 * opened and left empty is used again, so they don't pile up.
 */
export async function planExtraDay(
  profileId: string,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<string> {
  return db.transaction('rw', [db.entries, db.weeks, db.savedDays], async () => {
    const week = await ensureFirstWeek(profileId, db, now)
    const empty = Object.values(await loadPlans(profileId, week.id, db)).find(
      (e) => isExtraDay(e.dayId) && e.accessories.length === 0 && !e.notes,
    )
    if (empty) return empty.id
    const entry = { ...(await freshExtra(profileId, undefined, '', 'planned', db, now)), plannedAt: now }
    await db.entries.add(entry)
    return entry.id
  })
}

/** Adds a saved day's exercises to an extra day, which takes its name if it has none yet. */
export async function applySavedDay(entryId: string, savedId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.entries, db.weeks, db.savedDays], async () => {
    const entry = await db.entries.get(entryId)
    const saved = await ownTable(db, 'savedDays').get(savedId)
    if (!entry || !saved) return
    await db.entries.update(entryId, {
      ...withGroup(entry, saved, setsCap(await db.weeks.get(entry.weekId))),
      ...(entry.extra?.name === undefined ? { extra: { name: saved.name, savedId } } : {}),
    })
  })
}

/** This person's plan for a day of a week, if they've made one. */
export async function plannedEntry(
  profileId: string,
  weekId: string,
  dayId: string,
  db: WigwamDb = defaultDb,
): Promise<EntryRow | undefined> {
  return db.entries
    .where('weekId')
    .equals(weekId)
    .filter((e) => e.status === 'planned' && e.profileId === profileId && e.dayId === dayId)
    .first()
}

/** This person's plans for the days of a week, by day id. */
export async function loadPlans(profileId: string, weekId: string, db: WigwamDb = defaultDb): Promise<Record<string, EntryRow>> {
  const plans: Record<string, EntryRow> = {}
  for (const e of await db.entries.where('weekId').equals(weekId).toArray()) {
    if (e.status === 'planned' && e.profileId === profileId) plans[e.dayId] = e
  }
  return plans
}

/**
 * Plans a day ahead of time: an entry with no workout yet, so its
 * accessories and swaps can be chosen with the same tools as during one.
 * Only choices are stored; the weights are worked out when it's shown.
 * Planning a day that already has a plan opens that plan.
 */
export async function planDay(profileId: string, dayId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<string> {
  return db.transaction('rw', [db.entries, db.weeks, db.programs, db.profiles, db.sessions], async () => {
    const { week, day } = await openDay(profileId, dayId, db, now)
    const existing = await plannedEntry(profileId, week.id, dayId, db)
    if (existing) return existing.id
    const entry = { ...(await freshEntry(profileId, week, day, '', 'planned', db)), plannedAt: now }
    await db.entries.add(entry)
    return entry.id
  })
}

/** Throws a plan away. Only a plan: a started workout has its own ways out. */
export async function discardPlan(entryId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    if ((await db.entries.get(entryId))?.status === 'planned') await db.entries.delete(entryId)
  })
}
