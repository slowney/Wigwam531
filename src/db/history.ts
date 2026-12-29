import { exerciseName, findExercise, shortName } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { dayKey } from '../engine/calendar.ts'
import { findDay } from '../engine/deload.ts'
import { isExtraDay } from '../engine/extra.ts'
import { ghostFor, race, type Race } from '../engine/ghost.ts'
import { loadOf, workoutStats, type WorkoutStats } from '../engine/metrics.ts'
import { cycleWeeks } from '../engine/plan.ts'
import { dayLabel, type Program } from '../engine/program.ts'
import { cycleResults, type CycleState } from '../engine/progression.ts'
import type { Milestone } from '../engine/milestones.ts'
import { deloadWeekIds, prChecks, prKind } from '../engine/session.ts'
import type { Rating } from '../engine/types.ts'
import { liveWeeks } from '../engine/week.ts'
import { db as defaultDb, type ConditioningRow, type EntryRow, type ProfileRow, type SessionRow, type SetRow, type WeekRow, type WigwamDb } from './db.ts'
import { loadRatings } from './library.ts'
import { loadMilestones } from './milestones.ts'
import { loadProgram } from './profiles.ts'
import { programFor } from './weeks.ts'

// Workouts that are over: what they're called, the summary of one, and the
// list of them all.

/**
 * What a finished workout is called. Its name is kept when it's finished,
 * since the program can be switched or the day renamed afterwards. One from
 * before names were kept uses the day as it is now, or else the lifts done.
 */
export function workoutName(
  entry: Pick<EntryRow, 'dayId' | 'extra' | 'label'>,
  program: Program | undefined,
  mainLifts: ReadonlyArray<string>,
): string {
  if (!isExtraDay(entry.dayId) && entry.label) return entry.label
  const day = findDay(program, entry.dayId, entry.extra?.name)
  if (day) return dayLabel(day, findExercise)
  return [...new Set(mainLifts.map(shortName))].join('/') || 'Workout'
}

const mainLiftsOf = (sets: ReadonlyArray<SetRow>) =>
  sets.filter((s) => s.role === 'main' && !s.warmup).sort((a, b) => a.at - b.at).map((s) => s.exerciseId)

/** Gives workouts finished before names were kept the name their day has now, before a change can take it away. */
export async function keepWorkoutNames(db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.entries, db.programs, db.weeks], async () => {
    const programs = new Map<string, Program | undefined>()
    const nameless = await db.entries
      .filter((e) => (e.status === 'done' || e.status === 'empty') && e.label === undefined && !isExtraDay(e.dayId))
      .toArray()
    for (const entry of nameless) {
      if (!programs.has(entry.profileId)) programs.set(entry.profileId, await loadProgram(entry.profileId, db))
      const program = programs.get(entry.profileId)
      const day = findDay(program && programFor(program, await db.weeks.get(entry.weekId)), entry.dayId)
      if (day) await db.entries.update(entry.id, { label: dayLabel(day, findExercise) })
    }
  })
}

export interface PastPerson {
  entry: EntryRow
  profile: ProfileRow
  name: string
  week?: WeekRow
  /** Everything they've ever logged. */
  history: SetRow[]
  deloads: ReadonlySet<string>
  ratings: Map<string, Rating>
  /** The workout in numbers, against the last one like it. */
  stats: WorkoutStats
  /** This was the workout that finished its week. */
  finishedWeek: boolean
  /** How this week left each TM a 5/3/1 cycle runs. */
  cycles: Record<string, CycleState>
  /** This workout's main lifts against the same week of last cycle, or last time without one. */
  race?: Race & { cycle: boolean }
  /** Round numbers this workout reached. */
  milestones: Milestone[]
}

/** One finished workout, person by person. */
export async function loadPastWorkout(
  sessionId: string,
  db: WigwamDb = defaultDb,
): Promise<{ session?: SessionRow; people: PastPerson[] }> {
  const session = await db.sessions.get(sessionId)
  if (!session) return { people: [] }
  const entries = await db.entries.where('sessionId').equals(sessionId).toArray()
  const people: PastPerson[] = []
  for (const profileId of session.participants) {
    const entry = entries.find((e) => e.profileId === profileId)
    const profile = await db.profiles.get(profileId)
    if (!entry || !profile) continue
    const program = await loadProgram(profileId, db)
    const weeks = await db.weeks.where('profileId').equals(profileId).toArray()
    const week = weeks.find((w) => w.id === entry.weekId)
    const deloads = deloadWeekIds(weeks)
    const special = new Set(weeks.filter((w) => w.type !== 'normal').map((w) => w.id))
    // Only days of normal weeks are held against each other: next to one, a
    // deload reads as a crash, and the week after it as a miracle.
    let lastTime: string | undefined
    let lastAt = -Infinity
    for (const other of special.has(entry.weekId) ? [] : await db.entries.where('profileId').equals(profileId).toArray()) {
      // Each extra day has its own id; the same saved day is what makes two alike.
      const alike = entry.extra?.savedId ? other.extra?.savedId === entry.extra.savedId : other.dayId === entry.dayId
      if (!alike || other.status !== 'done' || other.sessionId === sessionId || special.has(other.weekId)) continue
      const at = (await db.sessions.get(other.sessionId))?.startedAt ?? -Infinity
      if (at < session.startedAt && at > lastAt) [lastTime, lastAt] = [other.sessionId, at]
    }
    const history = await db.sets.where('profileId').equals(profileId).toArray()
    const written = program && programFor(program, week)
    const today = history.filter((s) => s.sessionId === sessionId && !s.warmup)
    const ghost =
      week && program && !isExtraDay(entry.dayId)
        ? ghostFor({
            // A lift's sets all come from one scheme, so its first one speaks for it.
            lifts: [...new Map(today.filter((s) => s.role === 'main').map((s) => [s.slotId, s])).values()],
            week,
            weeks,
            history,
            cycleLength: cycleWeeks(program, findScheme).length,
          })
        : undefined
    const raced = ghost && race(ghost, today)
    people.push({
      entry,
      profile,
      name: workoutName(entry, written, mainLiftsOf(history.filter((s) => s.sessionId === sessionId))),
      week,
      history,
      deloads,
      ratings: await loadRatings(profileId, db),
      stats: workoutStats({
        today,
        lastTime: lastTime ? history.filter((s) => s.sessionId === lastTime && !s.warmup) : undefined,
        earlier: history.filter((s) => s.at < session.startedAt && s.sessionId !== sessionId && !deloads.has(s.weekId)),
        // A deload's light sets say nothing about anyone's strength.
        mainLifts: deloads.has(entry.weekId) ? [] : [...new Set(today.filter((s) => s.role === 'main').map((s) => s.exerciseId))],
        load: loadOf(await db.bodyweights.where('profileId').equals(profileId).toArray(), findExercise),
      }),
      // Both are stamped in the same moment, and only for the last one.
      finishedWeek: week?.completedAt !== undefined && week.completedAt === session.endedAt,
      cycles:
        program && week?.type === 'normal' && week.restartedAt === undefined
          ? cycleResults(program, findScheme, liveWeeks(weeks), week, history)
          : {},
      ...(raced ? { race: { ...raced, cycle: ghost.cycle } } : {}),
      milestones: (await loadMilestones(profileId, db, session.startedAt, history)).reached.filter((m) => m.sessionId === sessionId),
    })
  }
  return { session, people }
}

export interface PastWorkout {
  session: SessionRow
  day: string
  /** Nothing was logged. */
  empty: boolean
}

/** A person's finished workouts, newest first: the latest `limit` of them, and how many there are. */
export async function loadPastWorkouts(
  profileId: string,
  limit: number,
  db: WigwamDb = defaultDb,
): Promise<{ rows: PastWorkout[]; total: number }> {
  const sessions = (await db.sessions.where('status').equals('done').toArray())
    .filter((s) => s.participants.includes(profileId))
    .sort((a, b) => b.startedAt - a.startedAt)
  const program = await loadProgram(profileId, db)
  const rows: PastWorkout[] = []
  for (const session of sessions.slice(0, limit)) {
    const entry = await db.entries.where('sessionId').equals(session.id).filter((e) => e.profileId === profileId).first()
    if (!entry) continue
    const lifts = entry.label ? [] : mainLiftsOf(await db.sets.where('entryId').equals(entry.id).toArray())
    rows.push({ session, day: workoutName(entry, program, lifts), empty: entry.status === 'empty' })
  }
  return { rows, total: sessions.length }
}

export interface CalendarEntry {
  workouts: Array<{ sessionId: string; name: string; at: number; sets: number; prs: number }>
  conditioning: ConditioningRow[]
}

/** Every day something was done, by date ("2026-12-21"), and when the first one was. */
export async function loadCalendar(
  profileId: string,
  db: WigwamDb = defaultDb,
): Promise<{ days: Record<string, CalendarEntry>; firstAt?: number }> {
  const days: Record<string, CalendarEntry> = {}
  const on = (at: number) => (days[dayKey(at)] ??= { workouts: [], conditioning: [] })
  const program = await loadProgram(profileId, db)
  const weeks = await db.weeks.where('profileId').equals(profileId).toArray()
  const all = await db.sets.where('profileId').equals(profileId).toArray()
  const checks = prChecks(all, deloadWeekIds(weeks))
  const byEntry = new Map<string, SetRow[]>()
  for (const s of all) byEntry.set(s.entryId, [...(byEntry.get(s.entryId) ?? []), s])

  const entries = await db.entries.where('profileId').equals(profileId).filter((e) => e.status === 'done').toArray()
  const sessions = await db.sessions.bulkGet(entries.map((e) => e.sessionId))
  for (const [i, entry] of entries.entries()) {
    const session = sessions[i]
    if (!session) continue
    const sets = (byEntry.get(entry.id) ?? []).filter((s) => !s.warmup)
    on(session.startedAt).workouts.push({
      sessionId: session.id,
      name: workoutName(entry, program, entry.label ? [] : mainLiftsOf(sets)),
      at: session.startedAt,
      sets: sets.length,
      prs: sets.filter((s) => prKind(checks.get(s.id)) !== undefined).length,
    })
  }
  for (const row of await db.conditioning.where('profileId').equals(profileId).toArray()) on(row.at).conditioning.push(row)

  const times = Object.values(days).flatMap((d) => [...d.workouts, ...d.conditioning].map((x) => x.at))
  for (const d of Object.values(days)) {
    d.workouts.sort((a, b) => a.at - b.at)
    d.conditioning.sort((a, b) => a.at - b.at)
  }
  return { days, ...(times.length ? { firstAt: Math.min(...times) } : {}) }
}

/** One workout's sets, exercise by exercise in the order they were done, to look over or put right. */
export function setsByExercise(sets: ReadonlyArray<SetRow>): Array<{ exerciseId: string; name: string; sets: SetRow[] }> {
  const groups = new Map<string, SetRow[]>()
  for (const s of [...sets].filter((x) => !x.warmup).sort((a, b) => a.at - b.at)) {
    // By slot, so a lift done twice in a day (5/3/1, then BBB) stays in two lists.
    const key = `${s.slotId}:${s.exerciseId}`
    const list = groups.get(key)
    if (list) list.push(s)
    else groups.set(key, [s])
  }
  return [...groups.values()].map((list) => ({
    exerciseId: list[0]!.exerciseId,
    name: exerciseName(list[0]!.exerciseId),
    sets: [...list].sort((a, b) => a.index - b.index),
  }))
}
