import { FOREVER_ACCESSORIES } from '../data/deload.ts'
import { findExercise } from '../data/exercises.ts'
import { DELOAD_ACCESSORY_SETS, dayParts, foreverPicks, lighterPicks } from '../engine/deload.ts'
import { isExtraDay } from '../engine/extra.ts'
import type { AccessoryPick } from '../engine/plan.ts'
import type { AccessoryGroup, ProgramDay } from '../engine/program.ts'
import { supersetOf } from '../engine/session.ts'
import { knownAs } from '../engine/together.ts'
import { db as defaultDb, items, newId, type EntryRow, type WeekRow, type WigwamDb } from './db.ts'
import { workingSetsLogged } from './logging.ts'
import { loadWeeks } from './weeks.ts'

// Today's accessories: picking them, whole groups of them, their sets and
// reps, their order, and supersets.

/**
 * Fills the open slots, all in one save. `beside` is how many accessories there
 * were when these were picked: a second tap finds more than that, and does
 * nothing, where it would have added everything again.
 */
export async function fillAccessories(
  entryId: string,
  exerciseIds: ReadonlyArray<string>,
  beside: number,
  options: { forFollowers: boolean },
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', [db.entries, db.programs, db.sessions, db.weeks], async () => {
    if ((await db.entries.get(entryId))?.accessories.length !== beside) return
    for (const id of exerciseIds) await addAccessory(entryId, id, options, db)
  })
}

/**
 * Adds an accessory for today. With `forFollowers`, everyone training with
 * this person gets it too, unless they already have it: on this phone the
 * ones who follow them, and on their own phones everyone else (together.ts).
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
    const pick = async (profileId: string) => (await picksFor(profileId, [exerciseId], db, await db.weeks.get(entry.weekId)))[0]!
    const added = await pick(entry.profileId)
    await db.entries.update(entryId, {
      accessories: [...entry.accessories, added],
      ...(options.forFollowers ? { offered: [...(entry.offered ?? []), added.id] } : {}),
    })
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
 * to everyone training with this person, as in `addAccessory`. The group is
 * noted on each workout it went into on this phone, for ranking it next time.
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
    if (options.forFollowers) {
      const had = new Set(entry.accessories.map((a) => a.id))
      const fresh = ((await db.entries.get(entryId))?.accessories ?? []).filter((a) => !had.has(a.id)).map((a) => a.id)
      await db.entries.update(entryId, { offered: [...(entry.offered ?? []), ...fresh] })
    }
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
export function withGroup(target: EntryRow, group: AccessoryGroup, cap: number): Partial<EntryRow> {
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
export function setsCap(week: WeekRow | undefined): number {
  return week?.type === 'deload' && week.deload ? DELOAD_ACCESSORY_SETS : Infinity
}

/**
 * What a 5/3/1 deload day starts with instead of its pinned accessories.
 * Forever: band and stability work for the day's lifts. 40/50/60 and 3 x 10:
 * whatever was done on these days in the last normal week, two sets each.
 * Undefined when it's not that kind of week, or there's nothing to copy.
 */
export async function deloadPreset(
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

/** New picks, each at this person's own last sets × reps for it, else the library's. */
export async function picksFor(
  profileId: string,
  exerciseIds: ReadonlyArray<string>,
  db: WigwamDb,
  week?: WeekRow,
): Promise<AccessoryPick[]> {
  const known = exerciseIds.flatMap((id) => findExercise(id) ?? [])
  const last = await rememberedPicks(profileId, exerciseIds, db)
  return known.map((exercise) => {
    const { sets, reps } = last.get(exercise.id) ?? exercise
    return { id: newId(), exerciseId: exercise.id, sets: Math.min(sets, setsCap(week)), reps: [reps[0], reps[1]] }
  })
}

/**
 * What this person used the last time they picked each of these accessories.
 * Deload weeks don't count: their two easy sets aren't the usual. All in one
 * go, because it reads every workout they've done.
 */
async function rememberedPicks(
  profileId: string,
  exerciseIds: ReadonlyArray<string>,
  db: WigwamDb,
): Promise<Map<string, AccessoryPick>> {
  const wanted = new Set(exerciseIds)
  const latest = new Map<string, { at: number; pick: AccessoryPick }>()
  if (wanted.size === 0) return new Map()
  const deloads = new Set(
    (await db.weeks.where('profileId').equals(profileId).toArray()).filter((w) => w.type === 'deload').map((w) => w.id),
  )
  const entries = (await db.entries.where('profileId').equals(profileId).toArray()).filter(
    // A plan isn't a choice made yet: it's remembered once it's done.
    (e) => e.status !== 'planned' && !deloads.has(e.weekId) && e.accessories.some((a) => wanted.has(a.exerciseId)),
  )
  const sessions = await db.sessions.bulkGet(entries.map((e) => e.sessionId))
  for (const [i, entry] of entries.entries()) {
    const at = sessions[i]?.startedAt ?? 0
    for (const pick of entry.accessories) {
      if (wanted.has(pick.exerciseId) && at >= (latest.get(pick.exerciseId)?.at ?? 0)) latest.set(pick.exerciseId, { at, pick })
    }
  }
  return new Map([...latest].map(([id, { pick }]) => [id, pick]))
}

/** The sets × reps this person used the last time they picked this accessory. */
export async function rememberedPick(
  profileId: string,
  exerciseId: string,
  db: WigwamDb = defaultDb,
): Promise<AccessoryPick | undefined> {
  return (await rememberedPicks(profileId, [exerciseId], db)).get(exerciseId)
}

/**
 * Today's sets × reps for an accessory. It's remembered for next time through
 * `rememberedPick`. Everyone training with this person on their own phone gets
 * it too (together.ts), unless it's their `own`.
 */
export async function updateAccessory(
  entryId: string,
  pickId: string,
  changes: { sets: number; reps: [number, number]; own?: boolean },
  db: WigwamDb = defaultDb,
  now = Date.now(),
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
      accessories: entry.accessories.map((a) => {
        if (a.id !== pickId) return a
        const own = changes.own ?? a.sized?.own ?? false
        // The latest change wins, and this is later than the one it replaces, whatever the two phones' clocks say.
        const at = Math.max(now, (a.sized?.at ?? 0) + 1)
        return { ...a, sets: changes.sets, reps: [changes.reps[0], changes.reps[1]], sized: { at, ...(own ? { own } : {}) } }
      }),
    })
  })
}

/**
 * Does another exercise for an accessory today, at the same sets and reps.
 * It's still the same accessory, so changes to those keep reaching it, and
 * the others keep doing theirs. Undefined goes back to what it was.
 */
export async function swapAccessory(
  entryId: string,
  pickId: string,
  exerciseId: string | undefined,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', [db.entries, db.sets], async () => {
    if (await workingSetsLogged(entryId, pickId, db)) throw new Error('Sets are already logged for that one.')
    const entry = await db.entries.get(entryId)
    const pick = entry?.accessories.find((a) => a.id === pickId)
    if (!entry || !pick) return
    const first = knownAs(pick)
    const to = findExercise(exerciseId ?? first)
    if (!to) throw new Error(`Unknown exercise "${exerciseId ?? first}".`)
    if (entry.accessories.some((a) => a.id !== pickId && a.exerciseId === to.id)) throw new Error("That one's already in today's workout.")
    const { swappedFrom: _, ...rest } = pick
    const sameKind = findExercise(pick.exerciseId)?.unit === to.unit
    const swapped: AccessoryPick = {
      ...rest,
      exerciseId: to.id,
      // Thirty seconds of one isn't thirty reps of another.
      reps: sameKind ? pick.reps : [to.reps[0], to.reps[1]],
      ...(to.id !== first ? { swappedFrom: first } : {}),
    }
    await db.entries.update(entryId, {
      accessories: entry.accessories.map((a) => (a.id === pickId ? swapped : a)),
      // A weight nudged for the other one means nothing here.
      ...items('weights', { [pickId]: undefined }),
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

/**
 * Puts an accessory right before another for today. They're done in the order
 * they're stored. A superset goes as one, and nothing ends up inside another.
 * It moves things in the list as it is now, so what just came from someone
 * else's phone stays, and a second tap changes nothing.
 */
export async function moveAccessory(entryId: string, pickId: string, beforeId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    const entry = await db.entries.get(entryId)
    if (!entry) return
    const moving = supersetOf(entry.supersets, pickId) ?? [pickId]
    const ahead = supersetOf(entry.supersets, beforeId) ?? [beforeId]
    const rest = entry.accessories.filter((a) => !moving.includes(a.id))
    const at = rest.findIndex((a) => ahead.includes(a.id))
    // Taken out meanwhile, or its own superset partner.
    if (at < 0) return
    const moved = entry.accessories.filter((a) => moving.includes(a.id))
    await db.entries.update(entryId, { accessories: [...rest.slice(0, at), ...moved, ...rest.slice(at)] })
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
