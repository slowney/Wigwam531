import { findExercise } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { dayParts } from '../engine/deload.ts'
import type { Program, ProgramOverrides } from '../engine/program.ts'
import { exercisesIn, requiredTms, resolveProgram } from '../engine/program.ts'
import { cloneProgram, overridesFrom, pruneOverrides, sameProgram } from '../engine/programEdit.ts'
import { programChanges, type ProgramChange } from '../engine/programDiff.ts'
import { same } from '../engine/same.ts'
import { db as defaultDb, items, newId, ownFields, ownTable, type SharedProgramRow, type WigwamDb } from './db.ts'
import { loadProgram, loadTms } from './profiles.ts'
import { dropLostPlans, guardNotTraining, programTables } from './programs.ts'
import { activeSession } from './sessions.ts'
import { currentWeek, dropPlans } from './weeks.ts'

// Following a group's program from your own phone. The phone keeps its own copy
// of it and trains from that. A new version is taken over between workouts, so
// it can never change one that's under way, and someone who leaves, or whose
// group ends, still has the program they were running.

const schemesIn = (program: Program) => new Set(program.days.flatMap((d) => d.mains.map((m) => m.schemeId)))

/** A program with everything in it that another phone wouldn't have. */
export async function packProgram(program: Program, db: WigwamDb = defaultDb): Promise<Pick<SharedProgramRow, 'program' | 'exercises' | 'schemes'>> {
  const [exercises, schemes] = [exercisesIn(program), schemesIn(program)]
  const bare = <T extends { createdAt: number }>(row: T) => {
    const { createdAt: _, ...rest } = ownFields(row)
    return rest
  }
  return {
    program,
    exercises: (await ownTable(db, 'exercises').toArray()).filter((e) => exercises.has(e.id)).map(bare),
    schemes: (await ownTable(db, 'schemes').toArray()).filter((s) => schemes.has(s.id)).map(bare) as SharedProgramRow['schemes'],
  }
}

/** Whether this version of the app can run it. One from a newer version can have something in it that this one has never heard of. */
export function canRun(shared: SharedProgramRow): boolean {
  const known = (id: string, brought: ReadonlyArray<{ id: string }>, find: (id: string) => unknown) =>
    brought.some((x) => x.id === id) || find(id) !== undefined
  return (
    [...exercisesIn(shared.program)].every((id) => known(id, shared.exercises, findExercise)) &&
    [...schemesIn(shared.program)].every((id) => known(id, shared.schemes, findScheme))
  )
}

/** The exercises and schemes a group's program brings along, into this person's own library. */
async function unpack(shared: SharedProgramRow, db: WigwamDb): Promise<void> {
  const [exercises, schemes] = [ownTable(db, 'exercises'), ownTable(db, 'schemes')]
  for (const e of shared.exercises) {
    // One they have already may have been changed to suit them.
    if (!(await exercises.get(e.id))) await exercises.add({ ...e, createdAt: shared.at })
  }
  for (const s of shared.schemes) {
    const mine = await schemes.get(s.id)
    // This one is the sets and reps themselves, so it has to be the leader's.
    if (!mine || !same({ ...ownFields(mine), createdAt: 0 }, { ...s, createdAt: 0 })) await schemes.put({ ...s, createdAt: mine?.createdAt ?? shared.at })
  }
}

const tables = (db: WigwamDb) => [...programTables(db), db.exercises, db.schemes, db.sharedPrograms]

export interface FollowPreview {
  program: Program
  /** What they'd keep of their own, if they want to. */
  own: ProgramOverrides
  /** Their program as it is now goes to My programs, unless it's the very same one. */
  saves: boolean
  /** TMs it needs that they haven't got. */
  missing: string[]
  canRun: boolean
}

/** What following would do, to look over before it does. */
export async function loadFollowPreview(profileId: string, groupId: string, db: WigwamDb = defaultDb): Promise<FollowPreview | undefined> {
  const shared = await db.sharedPrograms.get(groupId)
  if (!shared) return undefined
  const mine = await loadProgram(profileId, db)
  const tms = await loadTms(profileId, db)
  const schemes = (id: string) => shared.schemes.find((s) => s.id === id) ?? findScheme(id)
  return {
    program: shared.program,
    own: mine && sameProgram(shared.program, mine) ? overridesFrom(shared.program, mine) : { slots: {} },
    saves: mine !== undefined && !same(mine, shared.program),
    missing: requiredTms(shared.program, schemes).filter((id) => tms[id] === undefined),
    canRun: canRun(shared),
  }
}

/**
 * This week's days in a different program are all still to do, even ones that
 * go by the same id as a day they've done.
 */
async function startOver(profileId: string, program: Program, db: WigwamDb): Promise<void> {
  await dropPlans(profileId, db, { keepExtra: true })
  const week = await currentWeek(profileId, db)
  const ids = new Set(program.days.map((d) => d.id))
  const taken = Object.keys(week?.days ?? {}).filter((id) => dayParts(id).some((part) => ids.has(part)))
  if (week && taken.length) {
    await db.weeks.update(week.id, { ...items('days', Object.fromEntries(taken.map((id) => [id, undefined]))), completedAt: week.endedAt })
  }
}

/**
 * Starts following a group's program. Someone who already runs a copy of it
 * can keep their own version of single lifts. What they had goes to My
 * programs first, so it's never lost.
 */
export async function followGroup(
  profileId: string,
  groupId: string,
  keepOwn: boolean,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<void> {
  await db.transaction('rw', [...tables(db), db.templates], async () => {
    const shared = await db.sharedPrograms.get(groupId)
    if (!shared) throw new Error("The group's program isn't on this phone yet. Try again with a connection.")
    if (!canRun(shared)) throw new Error("The group's program needs a newer version of the app. Close and reopen it to update.")
    await guardNotTraining([profileId], db)
    const mine = await loadProgram(profileId, db)
    const copy = mine !== undefined && sameProgram(shared.program, mine)
    if (mine && !same(mine, shared.program)) {
      await ownTable(db, 'templates').add({ ...cloneProgram(mine, mine.name, newId), createdAt: now })
    }
    await unpack(shared, db)
    await db.programs.put({
      profileId,
      followsGroup: groupId,
      program: shared.program,
      overrides: keepOwn && copy ? overridesFrom(shared.program, mine) : { slots: {} },
      takenAt: shared.at,
      updatedAt: now,
    })
    if (copy) await dropLostPlans([profileId], db)
    else await startOver(profileId, shared.program, db)
  })
}

/** Where a follower stands with the group's latest version. */
export type NewVersion = 'none' | 'ready' | 'afterWorkout' | 'needsUpdate'

export async function newVersion(profileId: string, db: WigwamDb = defaultDb): Promise<NewVersion> {
  const row = await db.programs.get(profileId)
  const shared = row?.followsGroup ? await db.sharedPrograms.get(row.followsGroup) : undefined
  if (!row || !shared || shared.at === row.takenAt) return 'none'
  if (!canRun(shared)) return 'needsUpdate'
  return (await activeSession(db))?.participants.includes(profileId) ? 'afterWorkout' : 'ready'
}

/**
 * Takes over the group's latest version, if there is one and they aren't in the
 * middle of a workout. What it changed for them can be read until they've
 * said they've seen it, however many versions that takes.
 */
export async function takeGroupProgram(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<boolean> {
  return db.transaction('rw', tables(db), async () => {
    if ((await newVersion(profileId, db)) !== 'ready') return false
    const row = (await db.programs.get(profileId))!
    const shared = (await db.sharedPrograms.get(row.followsGroup!))!
    await unpack(shared, db)
    await db.programs.put({
      ...row,
      program: shared.program,
      overrides: pruneOverrides(row.overrides, shared.program),
      takenAt: shared.at,
      ...((row.seen ?? row.program) ? { seen: row.seen ?? row.program } : {}),
      updatedAt: now,
    })
    await dropLostPlans([profileId], db)
    return true
  })
}

export interface ProgramNews {
  changes: ProgramChange[]
  /** TMs it needs now that they haven't got. */
  missing: string[]
}

/** What the group's leader changed since they last looked, as it comes out for them. */
export async function loadProgramNews(profileId: string, db: WigwamDb = defaultDb): Promise<ProgramNews | null> {
  const row = await db.programs.get(profileId)
  if (!row?.followsGroup || !row.seen || !row.program) return null
  const now = resolveProgram(row.program, row.overrides)
  const changes = programChanges(resolveProgram(row.seen, row.overrides), now)
  if (changes.length === 0) return null
  const tms = await loadTms(profileId, db)
  return { changes, missing: requiredTms(now, findScheme).filter((id) => tms[id] === undefined) }
}

export async function markNewsSeen(profileId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.programs.update(profileId, { seen: undefined })
}

export interface Followed {
  /** The program as the group has it, in the version this phone took. */
  base: Program
  overrides: ProgramOverrides
  version: NewVersion
}

/** For someone following their group's program: whose version is whose. */
export async function loadFollowed(profileId: string, db: WigwamDb = defaultDb): Promise<Followed | null> {
  const row = await db.programs.get(profileId)
  if (!row?.followsGroup || !row.program) return null
  return { base: row.program, overrides: row.overrides ?? { slots: {} }, version: await newVersion(profileId, db) }
}
