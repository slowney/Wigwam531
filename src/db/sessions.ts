import { FOREVER_ACCESSORIES } from '../data/deload.ts'
import { findExercise } from '../data/exercises.ts'
import { DELOAD_ACCESSORY_SETS, dayParts, foreverPicks, lighterPicks } from '../engine/deload.ts'
import type { AccessoryPick, PlannedSet, PlannedSlot } from '../engine/plan.ts'
import { findScheme } from '../data/schemes.ts'
import { findDay } from '../engine/deload.ts'
import { extraDayId, isExtraDay } from '../engine/extra.ts'
import { drivesTm } from '../engine/maxout.ts'
import type { AccessoryGroup, ProgramDay } from '../engine/program.ts'
import type { Stars } from '../engine/types.ts'
import { db as defaultDb, newId, type EntryRow, type SessionRow, type SetRow, type WeekRow, type WigwamDb } from './db.ts'
import { loadProgram } from './profiles.ts'
import { completedAtFor, currentWeek, ensureFirstWeek, loadWeekOverview, loadWeekProgram, loadWeeks } from './weeks.ts'

// Everything about a workout in progress is written here the moment it
// happens: the sets, today's swaps and accessories, whose tab is open, each
// person's rest countdown. Killing the app loses nothing.

export async function activeSession(db: WigwamDb = defaultDb): Promise<SessionRow | undefined> {
  return db.sessions.where('status').equals('active').first()
}

export interface Participant {
  profileId: string
  /** A program day, or the id of an extra day they've planned. */
  dayId?: string
  /** Instead of a day: a new extra one, filled from a saved day if one's given. */
  extra?: { savedId?: string }
}

export async function startSession(
  participants: Participant[],
  gymId = 'home',
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<string> {
  const first = participants[0]
  if (!first) throw new Error('Pick at least one person.')
  const sessionId = newId()
  await db.transaction('rw', [db.sessions, db.entries, db.weeks, db.programs, db.profiles, db.savedDays], async () => {
    if (await activeSession(db)) throw new Error('A workout is already going. Finish it first.')
    for (const p of participants) {
      if (p.extra) {
        await db.entries.add(await freshExtra(p.profileId, p.extra.savedId, sessionId, 'active', db, now))
        continue
      }
      if (p.dayId === undefined) throw new Error('Pick a day.')
      if (isExtraDay(p.dayId)) {
        const week = await ensureFirstWeek(p.profileId, db, now)
        const plan = await plannedEntry(p.profileId, week.id, p.dayId, db)
        if (!plan) throw new Error('That extra day has been started or thrown away.')
        await db.entries.update(plan.id, { sessionId, status: 'active' })
        continue
      }
      const { week, day } = await openDay(p.profileId, p.dayId, db, now)
      // A day planned earlier starts as planned: its accessories, swaps and all.
      const plan = await plannedEntry(p.profileId, week.id, p.dayId, db)
      if (plan) await db.entries.update(plan.id, { sessionId, status: 'active' })
      else await db.entries.add(await freshEntry(p.profileId, week, day, sessionId, 'active', db))
    }
    await db.sessions.add({
      id: sessionId,
      status: 'active',
      startedAt: now,
      gymId,
      participants: participants.map((p) => p.profileId),
      activeProfileId: first.profileId,
      rotate: participants.length > 1,
    })
  })
  return sessionId
}

/** A day of this person's that can be started or planned: their week's going, and the day's still to do. */
async function openDay(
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
async function freshEntry(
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
async function freshExtra(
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
  const saved = savedId === undefined ? undefined : await db.savedDays.get(savedId)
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
    const saved = await db.savedDays.get(savedId)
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

export async function setActiveProfile(sessionId: string, profileId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.sessions.update(sessionId, { activeProfileId: profileId })
}

export async function setRotate(sessionId: string, rotate: boolean, db: WigwamDb = defaultDb): Promise<void> {
  await db.sessions.update(sessionId, { rotate })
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

async function workingSetsLogged(entryId: string, slotId: string, db: WigwamDb): Promise<number> {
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

/**
 * Adds an accessory for today. With `forFollowers`, everyone in the session
 * who follows this person gets it too, unless they already have it.
 */
export async function addAccessory(
  entryId: string,
  exerciseId: string,
  options: { forFollowers: boolean },
  db: WigwamDb = defaultDb,
): Promise<void> {
  const exercise = findExercise(exerciseId)
  if (!exercise) throw new Error(`Unknown exercise "${exerciseId}".`)

  await db.transaction('rw', [db.entries, db.programs, db.sessions, db.weeks], async () => {
    const entry = await db.entries.get(entryId)
    if (!entry) return
    const pick = async (profileId: string) => (await pickFor(profileId, exerciseId, db, await db.weeks.get(entry.weekId)))!
    await db.entries.update(entryId, { accessories: [...entry.accessories, await pick(entry.profileId)] })
    // A plan has no workout, so nobody to share with.
    if (!options.forFollowers || !entry.sessionId) return
    const followers = new Set(
      (await db.programs.where('followsProfileId').equals(entry.profileId).toArray()).map((p) => p.profileId),
    )
    for (const other of await db.entries.where('sessionId').equals(entry.sessionId).toArray()) {
      if (isExtraDay(other.dayId) !== isExtraDay(entry.dayId)) continue // different workouts altogether
      if (!followers.has(other.profileId) || other.accessories.some((a) => a.exerciseId === exerciseId)) continue
      await db.entries.update(other.id, { accessories: [...other.accessories, await pick(other.profileId)] })
    }
  })
}

/**
 * Adds a day's accessory group: each of its exercises not already in today's
 * workout, at the group's sets and reps. With `forFollowers`, the same goes
 * to everyone in the session who follows this person. The group is noted
 * on each workout it went into, for ranking it next time.
 */
export async function applyAccessoryGroup(
  entryId: string,
  group: AccessoryGroup,
  options: { forFollowers: boolean },
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', [db.entries, db.programs, db.weeks], async () => {
    const entry = await db.entries.get(entryId)
    if (!entry) return
    const add = async (target: EntryRow) =>
      db.entries.update(target.id, withGroup(target, group, setsCap(await db.weeks.get(target.weekId))))
    await add(entry)
    if (!options.forFollowers || !entry.sessionId) return
    const followers = new Set(
      (await db.programs.where('followsProfileId').equals(entry.profileId).toArray()).map((p) => p.profileId),
    )
    for (const other of await db.entries.where('sessionId').equals(entry.sessionId).toArray()) {
      if (followers.has(other.profileId) && isExtraDay(other.dayId) === isExtraDay(entry.dayId)) await add(other)
    }
  })
}

/** What a workout becomes with a group added: its picks, its supersets, and a note that it was used. */
function withGroup(target: EntryRow, group: AccessoryGroup, cap: number): Partial<EntryRow> {
  const have = new Set(target.accessories.map((a) => a.exerciseId))
  const picks: AccessoryPick[] = group.items
    .filter((i) => !have.has(i.exerciseId) && findExercise(i.exerciseId))
    .map((i) => ({ id: newId(), exerciseId: i.exerciseId, sets: Math.min(i.sets, cap), reps: [i.reps[0], i.reps[1]] }))
  const accessories = [...target.accessories, ...picks]
  // The group's supersets come with it, joining whatever pick each item
  // ended up as, so long as none of them is in a superset already.
  const taken = new Set((target.supersets ?? []).flat())
  const pickOf = (i: number) => {
    const item = group.items[i]
    return item && [...accessories].reverse().find((a) => a.exerciseId === item.exerciseId)?.id
  }
  const fresh = (group.supersets ?? []).flatMap((indexes) => {
    const ids = indexes.map(pickOf)
    const whole = ids.every((id): id is string => id !== undefined && !taken.has(id))
    return whole && ids.length > 1 ? [ids as string[]] : []
  })
  return {
    accessories,
    groups: [...new Set([...(target.groups ?? []), group.id])],
    ...(fresh.length ? { supersets: [...(target.supersets ?? []), ...fresh] } : {}),
  }
}

/** Most sets a new pick starts with this week: two on a 5/3/1 deload. */
function setsCap(week: WeekRow | undefined): number {
  return week?.type === 'deload' && week.deload ? DELOAD_ACCESSORY_SETS : Infinity
}

/**
 * What a 5/3/1 deload day starts with instead of its pinned accessories.
 * Forever: band and stability work for the day's lifts. 40/50/60 and 3 x 10:
 * whatever was done on these days in the last normal week, two sets each.
 * Undefined when it's not that kind of week, or there's nothing to copy.
 */
async function deloadPreset(
  profileId: string,
  week: WeekRow,
  day: ProgramDay,
  db: WigwamDb,
): Promise<AccessoryPick[] | undefined> {
  if (week.type !== 'deload' || !week.deload) return undefined
  const withIds = (picks: Array<Omit<AccessoryPick, 'id'>>) =>
    picks.filter((p) => findExercise(p.exerciseId)).map((p) => ({ ...p, id: newId() }))
  if (week.deload.style === 'forever') {
    return withIds(foreverPicks(day, FOREVER_ACCESSORIES, (id) => findExercise(id)?.region))
  }
  const normal = new Map(
    (await loadWeeks(profileId, db)).filter((w) => w.type === 'normal').map((w) => [w.id, w]),
  )
  const entries = (await db.entries.where('profileId').equals(profileId).toArray())
    .filter((e) => e.status === 'done' && normal.has(e.weekId))
    .sort((a, b) => normal.get(b.weekId)!.number - normal.get(a.weekId)!.number)
  const lastTime = dayParts(day.id).flatMap((id) => {
    const entry = entries.find((e) => e.dayId === id)
    return entry ? [entry.accessories] : []
  })
  const picks = withIds(lighterPicks(lastTime))
  return picks.length ? picks : undefined
}

/** A new pick, at this person's own last sets × reps for it, else the library's. */
async function pickFor(
  profileId: string,
  exerciseId: string,
  db: WigwamDb,
  week?: WeekRow,
): Promise<AccessoryPick | undefined> {
  const exercise = findExercise(exerciseId)
  if (!exercise) return undefined
  const last = await rememberedPick(profileId, exerciseId, db)
  return {
    id: newId(),
    exerciseId,
    sets: Math.min(last?.sets ?? exercise.sets, setsCap(week)),
    reps: last ? [last.reps[0], last.reps[1]] : [exercise.reps[0], exercise.reps[1]],
  }
}

/**
 * The sets x reps this person used the last time they picked this
 * accessory. Deload weeks don't count: their two easy sets aren't the usual.
 */
export async function rememberedPick(
  profileId: string,
  exerciseId: string,
  db: WigwamDb = defaultDb,
): Promise<AccessoryPick | undefined> {
  let latest: { at: number; pick: AccessoryPick } | undefined
  const deloads = new Set(
    (await db.weeks.where('profileId').equals(profileId).toArray()).filter((w) => w.type === 'deload').map((w) => w.id),
  )
  for (const entry of await db.entries.where('profileId').equals(profileId).toArray()) {
    // A plan isn't a choice made yet: it's remembered once it's done.
    if (entry.status === 'planned' || deloads.has(entry.weekId)) continue
    const pick = [...entry.accessories].reverse().find((a) => a.exerciseId === exerciseId)
    if (!pick) continue
    const at = (await db.sessions.get(entry.sessionId))?.startedAt ?? 0
    if (!latest || at >= latest.at) latest = { at, pick }
  }
  return latest?.pick
}

/** Today's sets × reps for an accessory. It's remembered for next time through `rememberedPick`. */
export async function updateAccessory(
  entryId: string,
  pickId: string,
  changes: { sets: number; reps: [number, number] },
  db: WigwamDb = defaultDb,
): Promise<void> {
  if (!(changes.sets >= 1 && changes.reps[0] >= 1 && changes.reps[0] <= changes.reps[1])) {
    throw new Error('Sets and reps need to be at least 1, low end first.')
  }
  await db.transaction('rw', [db.entries, db.sets], async () => {
    const logged = await workingSetsLogged(entryId, pickId, db)
    if (changes.sets < logged) throw new Error(`${logged} sets are already logged for it today.`)
    const entry = await db.entries.get(entryId)
    if (!entry) return
    await db.entries.update(entryId, {
      accessories: entry.accessories.map((a) =>
        a.id === pickId ? { ...a, sets: changes.sets, reps: [changes.reps[0], changes.reps[1]] } : a,
      ),
    })
  })
}

export async function removeAccessory(entryId: string, pickId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.entries, db.sets], async () => {
    if (await workingSetsLogged(entryId, pickId, db)) throw new Error('Sets are already logged for that one.')
    const entry = await db.entries.get(entryId)
    if (entry) {
      await db.entries.update(entryId, {
        accessories: entry.accessories.filter((a) => a.id !== pickId),
        supersets: withoutPick(entry.supersets, pickId),
      })
    }
  })
}

/** The most exercises in one superset: three is a giant set, more is a circuit. */
export const MAX_SUPERSET = 3

/**
 * Puts one accessory with another, to do back to back. Joining an
 * accessory that's already in a superset adds to it, up to three.
 */
export async function addToSuperset(entryId: string, pickId: string, partnerId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    const entry = await db.entries.get(entryId)
    if (!entry || pickId === partnerId) return
    const picks = new Set(entry.accessories.map((a) => a.id))
    if (!picks.has(pickId) || !picks.has(partnerId)) throw new Error('Supersets are for accessories.')
    const groups = (entry.supersets ?? []).map((g) => [...g])
    const mine = groups.find((g) => g.includes(pickId))
    const theirs = groups.find((g) => g.includes(partnerId))
    if (mine && mine === theirs) return
    // A new pair goes in page order; anyone joining goes on the end of the round.
    const position = (id: string) => entry.accessories.findIndex((a) => a.id === id)
    let merged: string[]
    if (mine && theirs) merged = [...mine, ...theirs]
    else if (mine) merged = [...mine, partnerId]
    else if (theirs) merged = [...theirs, pickId]
    else merged = [pickId, partnerId].sort((x, y) => position(x) - position(y))
    if (merged.length > MAX_SUPERSET) throw new Error(`A superset can hold ${MAX_SUPERSET} exercises at most.`)
    const rest = groups.filter((g) => g !== mine && g !== theirs)
    await db.entries.update(entryId, { supersets: [...rest, merged] })
  })
}

/** Takes an accessory out of its superset; a superset of one is no superset. */
export async function leaveSuperset(entryId: string, pickId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    const entry = await db.entries.get(entryId)
    if (entry) await db.entries.update(entryId, { supersets: withoutPick(entry.supersets, pickId) })
  })
}

function withoutPick(supersets: string[][] | undefined, pickId: string): string[][] | undefined {
  if (!supersets) return undefined
  return supersets.map((g) => g.filter((id) => id !== pickId)).filter((g) => g.length > 1)
}

export async function setEntryNotes(entryId: string, notes: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.entries.update(entryId, { notes })
}

/** Remembers an exercise folded or opened by hand, so it stays that way through a reload. */
export async function setCollapsed(
  entryId: string,
  slotId: string,
  collapsed: boolean,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    const entry = await db.entries.get(entryId)
    if (entry) await db.entries.update(entryId, { collapsed: { ...entry.collapsed, [slotId]: collapsed } })
  })
}

/** How the whole workout felt. Undefined clears it. */
export async function rateEntry(entryId: string, rating: Stars | undefined, db: WigwamDb = defaultDb): Promise<void> {
  await db.entries.update(entryId, { rating })
}

/**
 * Marks each person's day done if they logged at least one working set.
 * Someone who logged nothing keeps the day pending to do another time.
 */
export async function finishSession(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.sets, db.weeks, db.programs], async () => {
    for (const entry of await db.entries.where('sessionId').equals(sessionId).toArray()) {
      const worked = await db.sets
        .where('entryId')
        .equals(entry.id)
        .filter((s) => !s.warmup)
        .count()
      // An extra day is on top of the week, so it finishes nothing in it.
      const week = worked > 0 && !isExtraDay(entry.dayId) ? await db.weeks.get(entry.weekId) : undefined
      if (week) {
        const days = { ...week.days, [entry.dayId]: 'done' as const }
        const program = await loadProgram(entry.profileId, db)
        await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
      }
      await db.entries.update(entry.id, {
        status: worked > 0 ? 'done' : 'empty',
        restEndsAt: undefined,
        restSeconds: undefined,
      })
    }
    await db.sessions.update(sessionId, { status: 'done', endedAt: now })
  })
}

/**
 * Skips one person's day from inside a workout: the day is marked skipped
 * (its lifts keep their TMs) and they leave the workout. Refused once they've
 * logged a working set; warm-ups alone go with them. An extra day just goes:
 * there's no day in the week to skip. Returns whether the
 * workout is still going, since it ends when nobody's left.
 */
export async function skipEntry(entryId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<'continues' | 'ended'> {
  return db.transaction('rw', [db.sessions, db.entries, db.sets, db.weeks, db.programs], async () => {
    const entry = await db.entries.get(entryId)
    if (!entry) return 'continues'
    const sets = await db.sets.where('entryId').equals(entryId).toArray()
    if (sets.some((s) => !s.warmup)) throw new Error('Sets are logged for this day. Finish the workout instead.')
    await db.sets.bulkDelete(sets.map((s) => s.id))
    const week = isExtraDay(entry.dayId) ? undefined : await db.weeks.get(entry.weekId)
    if (week) {
      const days = { ...week.days, [entry.dayId]: 'skipped' as const }
      const program = await loadProgram(entry.profileId, db)
      await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
    }
    await db.entries.delete(entryId)
    const session = await db.sessions.get(entry.sessionId)
    if (!session) return 'ended'
    const participants = session.participants.filter((id) => id !== entry.profileId)
    if (participants.length === 0) {
      await db.sessions.delete(session.id)
      return 'ended'
    }
    await db.sessions.update(session.id, {
      participants,
      activeProfileId: participants.includes(session.activeProfileId) ? session.activeProfileId : participants[0]!,
      rotate: session.rotate && participants.length > 1,
    })
    return 'continues'
  })
}

/**
 * For a workout started by mistake. Refuses once anything has been logged.
 * A day that was planned ahead goes back to being a plan, picks and all.
 */
export async function discardSession(sessionId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.sets], async () => {
    if (await db.sets.where('sessionId').equals(sessionId).count()) {
      throw new Error('Sets are logged in this workout. Finish it instead.')
    }
    for (const entry of await db.entries.where('sessionId').equals(sessionId).toArray()) {
      if (entry.plannedAt === undefined) await db.entries.delete(entry.id)
      else await db.entries.update(entry.id, { sessionId: '', status: 'planned', restEndsAt: undefined, restSeconds: undefined })
    }
    await db.sessions.delete(sessionId)
  })
}

/**
 * Removes a finished workout and every set logged in it: a dummy run, or
 * one logged by mistake. Its days go back to to-do while their week is
 * still going. In a week that has ended they count as skipped, since
 * nothing is logged for them any more. A TM Start Week already moved
 * because of it stays where it is.
 */
export async function deleteSession(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.sets, db.weeks, db.programs], async () => {
    const session = await db.sessions.get(sessionId)
    if (!session) return
    if (session.status === 'active') throw new Error('This workout is still going. Finish or discard it instead.')
    for (const entry of await db.entries.where('sessionId').equals(sessionId).toArray()) {
      const week = entry.status === 'done' && !isExtraDay(entry.dayId) ? await db.weeks.get(entry.weekId) : undefined
      if (!week) continue
      const days = { ...week.days }
      if (week.endedAt === undefined) {
        delete days[entry.dayId]
        const program = await loadProgram(entry.profileId, db)
        await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
      } else {
        await db.weeks.update(week.id, { days: { ...days, [entry.dayId]: 'skipped' } })
      }
    }
    await db.sets.where('sessionId').equals(sessionId).delete()
    await db.entries.where('sessionId').equals(sessionId).delete()
    await db.sessions.delete(sessionId)
  })
}

/**
 * Puts a finished workout back in progress with everything logged kept,
 * for one finished too early. Its days go back to to-do until it's
 * finished again. Not once anyone in it has moved on to a later week, and
 * not while another workout is going.
 */
export async function reopenSession(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.weeks, db.programs, db.profiles], async () => {
    const session = await db.sessions.get(sessionId)
    if (!session || session.status === 'active') return
    if (await activeSession(db)) throw new Error('A workout is already going. Finish it first.')
    const entries = await db.entries.where('sessionId').equals(sessionId).toArray()
    for (const entry of entries) {
      const name = (await db.profiles.get(entry.profileId))?.name ?? 'Someone'
      const week = await currentWeek(entry.profileId, db)
      const extra = isExtraDay(entry.dayId)
      // An extra day can be done after End week, so only a new week closes it.
      if (week?.id !== entry.weekId || (week.endedAt !== undefined && !extra)) {
        throw new Error(`${name}'s week has ended since, so this workout can't be reopened.`)
      }
      if (extra) continue
      if (!(await loadWeekProgram(entry.profileId, week, db))?.days.some((d) => d.id === entry.dayId)) {
        throw new Error(`That day isn't in ${name}'s program any more.`)
      }
      // Logged nothing here, then did the day in another workout since.
      if (entry.status === 'empty' && week.days[entry.dayId] === 'done') {
        throw new Error(`${name} has done that day in another workout since.`)
      }
    }
    for (const entry of entries) {
      const week = entry.status === 'done' && !isExtraDay(entry.dayId) ? await db.weeks.get(entry.weekId) : undefined
      if (week) {
        const days = { ...week.days }
        delete days[entry.dayId]
        const program = await loadProgram(entry.profileId, db)
        await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
      }
      await db.entries.update(entry.id, { status: 'active' })
    }
    await db.sessions.update(sessionId, { status: 'active', endedAt: undefined })
  })
}
