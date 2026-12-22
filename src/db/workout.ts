import type { Table } from 'dexie'
import { targetsFor } from '../data/targets.ts'
import type { Program } from '../engine/program.ts'
import type { Gym, MuscleTargets, Rating } from '../engine/types.ts'
import {
  db as defaultDb,
  type EntryRow,
  type ProfileRow,
  type RestrictionRow,
  type SessionRow,
  type SetRow,
  type WeekRow,
  type WigwamDb,
} from './db.ts'
import { loadDefaults, type Defaults } from './defaults.ts'
import { loadGym } from './gyms.ts'
import { loadRatings } from './library.ts'
import { loadProgram, loadTms } from './profiles.ts'
import { loadRestrictions } from './restrictions.ts'
import { loadScreen, type WorkoutScreen } from './screen.ts'
import { activeSession } from './sessions.ts'
import { programFor } from './weeks.ts'

// What the workout screen reads, in two parts: the workout itself, which
// changes with every tap, and everything before it, which doesn't. Read
// together, every logged set reloaded each person's whole history.

export interface WorkoutPerson {
  entry: EntryRow
  profile: ProfileRow
  followsProfileId?: string
  /** It's someone else's program, so what they change in it is only for them. */
  follows: boolean
  /** As it runs this week: a 5/3/1 deload's folded days, without the 5 x 10. */
  program?: Program
  tms: Record<string, number>
  week?: WeekRow
  /** All their weeks, for where this one falls in a 5/3/1 wave. */
  weeks: WeekRow[]
  ratings: Map<string, Rating>
  restrictions: RestrictionRow[]
  targets: MuscleTargets
  /** Sets logged in this workout, in the order they were logged. */
  today: SetRow[]
  /** Exercises folded (true) or opened (false) by hand on this phone, by slot id. */
  folded: Record<string, boolean>
}

export interface Workout {
  session?: SessionRow
  plan?: EntryRow
  people: WorkoutPerson[]
  /** The tab open on this phone. */
  activeProfileId?: string
  rotate: boolean
  gym: Gym
  defaults: Defaults
}

async function personFor(entry: EntryRow, today: SetRow[], screen: WorkoutScreen, db: WigwamDb): Promise<WorkoutPerson | undefined> {
  const { profileId } = entry
  const profile = await db.profiles.get(profileId)
  if (!profile) return undefined
  const [week, program, weeks, row, tms, ratings, restrictions] = await Promise.all([
    db.weeks.get(entry.weekId),
    loadProgram(profileId, db),
    db.weeks.where('profileId').equals(profileId).toArray(),
    db.programs.get(profileId),
    loadTms(profileId, db),
    loadRatings(profileId, db),
    loadRestrictions(profileId, db),
  ])
  return {
    entry,
    profile,
    followsProfileId: row?.followsProfileId,
    follows: Boolean(row?.followsProfileId ?? row?.followsGroup),
    program: program && programFor(program, week),
    tms,
    week,
    weeks,
    ratings,
    restrictions,
    targets: targetsFor(profile.muscleTargets),
    today: today.filter((s) => s.entryId === entry.id),
    folded: screen.folded(entry),
  }
}

/**
 * The workout going on now, or with `planId`, a day planned ahead: the same
 * screen, for one person, with nothing to log yet.
 */
export async function loadWorkout(planId?: string, db: WigwamDb = defaultDb): Promise<Workout> {
  const defaults = await loadDefaults(db)
  if (planId !== undefined) {
    const plan = await db.entries.get(planId)
    // A workout starts at the home gym unless picked otherwise, so that's what a plan is for.
    const gym = await loadGym(undefined, db)
    if (plan?.status !== 'planned') return { people: [], rotate: false, gym, defaults }
    const person = await personFor(plan, [], await loadScreen(undefined, db), db)
    return { plan, people: person ? [person] : [], rotate: false, gym, defaults }
  }
  const session = await activeSession(db)
  if (!session) return { people: [], rotate: false, gym: await loadGym(undefined, db), defaults }
  const screen = await loadScreen(session, db)
  const entries = await db.entries.where('sessionId').equals(session.id).toArray()
  // Stored by id, so in no useful order: the last one's weight is what the next set starts from.
  const today = await db.sets.where('sessionId').equals(session.id).sortBy('at')
  const people = await Promise.all(
    session.participants.map((profileId) => {
      const entry = entries.find((e) => e.profileId === profileId)
      return entry && personFor(entry, today, screen, db)
    }),
  )
  return {
    session,
    people: people.filter((p) => p !== undefined),
    activeProfileId: screen.activeProfileId,
    rotate: screen.rotate,
    gym: await loadGym(session.gymId, db),
    defaults,
  }
}

export interface PastTraining {
  /** The workout it's everything but. */
  sessionId: string
  sets: Map<string, SetRow[]>
  /** Every other workout, for ranking accessory groups by how they went. */
  workouts: Map<string, Array<{ groups?: string[]; rating?: number }>>
}

/**
 * Everyone's training outside one workout, by person. For a plan, which has
 * no workout yet, pass an empty id.
 *
 * It asks for the workouts either side of this one instead of asking by
 * person and leaving this one out. Dexie reruns a live query when anything in
 * the range it asked for changes, so this way a set logged today doesn't.
 */
export async function loadPast(sessionId: string, db: WigwamDb = defaultDb): Promise<PastTraining> {
  // Dexie counts the ends of a range as part of it even for "above" and
  // "below", so these stop just short of the id: the next string after it,
  // and the last one before it.
  const after = `${sessionId}\u0000`
  const before = sessionId && `${sessionId.slice(0, -1)}${String.fromCharCode(sessionId.charCodeAt(sessionId.length - 1) - 1)}\uffff`
  const eitherSide = async <T>(table: Table<T, string>): Promise<T[]> => {
    const [earlier, later] = await Promise.all([
      before ? table.where('sessionId').belowOrEqual(before).toArray() : [],
      table.where('sessionId').aboveOrEqual(after).toArray(),
    ])
    return [...earlier, ...later]
  }
  const byPerson = <T extends { profileId: string }, U>(rows: T[], what: (row: T) => U) => {
    const map = new Map<string, U[]>()
    for (const row of rows) {
      const list = map.get(row.profileId)
      if (list) list.push(what(row))
      else map.set(row.profileId, [what(row)])
    }
    return map
  }
  const [sets, entries] = await Promise.all([
    eitherSide<SetRow>(db.sets as unknown as Table<SetRow, string>),
    eitherSide<EntryRow>(db.entries as unknown as Table<EntryRow, string>),
  ])
  return {
    sessionId,
    sets: byPerson(sets, (s) => s),
    workouts: byPerson(
      entries.filter((e) => e.status !== 'planned'),
      (e) => ({ groups: e.groups, rating: e.rating }),
    ),
  }
}
