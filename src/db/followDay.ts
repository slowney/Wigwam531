import { findExercise } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { extraDayId } from '../engine/extra.ts'
import {
  closestDay,
  followable,
  followedDay,
  followSchemes,
  movedTms,
  numbersFor,
  sameLifts,
  takePlan,
  type DayPlan,
  type FollowNumber,
} from '../engine/follow.ts'
import { dayLabel, exercisesIn, requiredTms } from '../engine/program.ts'
import { activeRestrictions, restricts } from '../engine/suggest.ts'
import type { NowTraining } from '../engine/together.ts'
import type { Exercise } from '../engine/types.ts'
import { db as defaultDb, newId, ownTable, type EntryRow, type WigwamDb } from './db.ts'
import { loadRatings, syncCustomExercises } from './library.ts'
import { freshEntry, openDay } from './plans.ts'
import { loadProgram, loadTms } from './profiles.ts'
import { loadRestrictions } from './restrictions.ts'
import { ensureFirstWeek, loadDeloadWeekIds, loadWeekOverview } from './weeks.ts'

// Doing someone else's day at your own weights (see engine/follow.ts): what to
// look over first, and the workout it becomes. Following a whole program is
// something else, and in following.ts.

/** Someone else's day, as it was looked over. */
export interface FollowChoice {
  plan: DayPlan
  /** What the percentages are of, by the exercise whose TM it stands in for. */
  numbers: Record<string, number>
  /** The day of their own week it's done instead of. */
  countsAs?: string
  /** The ones its owner made themselves, for this person's library. */
  exercises?: ReadonlyArray<Exercise>
}

/** "Ned's Day 1: Bench/OHP". */
export const planName = (plan: DayPlan, theirs: ReadonlyArray<Exercise> = []): string =>
  `${plan.of.name}'s ${dayLabel(plan.day, (id) => findExercise(id) ?? theirs.find((e) => e.id === id))}`

export interface FollowPreview {
  numbers: FollowNumber[]
  /** The day of their own that's most like it, among those still to do. */
  closest?: string
  /** One of those with the very same lifts: then there's little reason to follow. */
  same?: string
  /** Main lifts that go against one of their restrictions. */
  against: string[]
}

/** What someone's day would look like for this person. Undefined if it can't be done here. */
export async function loadFollowDay(profileId: string, person: NowTraining, db: WigwamDb = defaultDb, now = Date.now()): Promise<FollowPreview | undefined> {
  const { plan } = person
  const lookup = (id: string) => findExercise(id) ?? person.exercises.find((e) => e.id === id)
  if (!plan || followable(person, findExercise) !== 'yes') return undefined
  const program = await loadProgram(profileId, db)
  if (!program) return undefined
  const { week, pending } = await loadWeekOverview(profileId, db)
  const rows = await db.trainingMaxes.where('profileId').equals(profileId).toArray()
  const tmAt: Record<string, number> = {}
  for (const r of rows) tmAt[r.exerciseId] = Math.max(tmAt[r.exerciseId] ?? 0, r.at)
  const day = followedDay(plan, week?.type ?? 'normal', findScheme)
  const restrictions = activeRestrictions(await loadRestrictions(profileId, db), now)
  return {
    numbers: numbersFor({
      day,
      schemes: followSchemes(plan, findScheme),
      program,
      known: findScheme,
      tms: await loadTms(profileId, db),
      tmAt,
      ...(week ? { weekStartedAt: week.startedAt } : {}),
      history: await db.sets.where('profileId').equals(profileId).toArray(),
      deloadWeeks: await loadDeloadWeekIds(profileId, db),
      now,
    }),
    closest: closestDay(pending, plan.day, lookup)?.id,
    same: pending.find((d) => sameLifts(d, plan.day))?.id,
    against: [...new Set(day.mains.map((m) => m.exerciseId))].filter((id) => {
      const exercise = lookup(id)
      return exercise !== undefined && restrictions.some((r) => restricts(r, exercise))
    }),
  }
}

/**
 * The exercises in someone's day that they made themselves, into this person's
 * library. A save of its own, before the workout's: the workout is put together
 * with what the library has.
 */
export async function learnDay(choice: FollowChoice, db: WigwamDb): Promise<void> {
  const ids = exercisesIn({ days: [choice.plan.day] })
  const fresh = (choice.exercises ?? []).filter((e) => ids.has(e.id) && !findExercise(e.id))
  if (fresh.length === 0) return
  await db.transaction('rw', db.exercises, async () => {
    const library = ownTable(db, 'exercises')
    for (const exercise of fresh) if (!(await library.get(exercise.id))) await library.add({ ...exercise, createdAt: Date.now() })
  })
  await syncCustomExercises(db)
}

/** The workout a followed day becomes: an extra day, with everything it needs kept in it. */
export async function freshFollow(profileId: string, choice: FollowChoice, sessionId: string, db: WigwamDb, now: number): Promise<EntryRow> {
  const { countsAs } = choice
  const week = countsAs === undefined ? await ensureFirstWeek(profileId, db, now) : (await openDay(profileId, countsAs, db, now)).week
  const program = await loadProgram(profileId, db)
  if (!program) throw new Error('There is no program to go by yet.')
  const plan = takePlan(choice.plan, newId)
  const schemes = followSchemes(plan, findScheme)
  const day = followedDay(plan, week.type, findScheme)
  const numbers: Record<string, number> = {}
  for (const id of requiredTms({ id: '', name: '', days: [day] }, schemes)) {
    const lb = choice.numbers[id]
    if (lb === undefined || !(Number.isFinite(lb) && lb > 0)) throw new Error('Every lift needs a weight to go by.')
    numbers[id] = lb
  }
  const tms = await loadTms(profileId, db)
  const changed = requiredTms(program, findScheme).filter((id) => numbers[id] !== undefined && numbers[id] !== tms[id])
  const ratings = await loadRatings(profileId, db)
  const restrictions = activeRestrictions(await loadRestrictions(profileId, db), now)
  // What comes with the day is the other person's pick, so it only comes along if it suits this one.
  const suits = (id: string) => {
    const exercise = findExercise(id)
    return exercise !== undefined && !ratings.get(id)?.hidden && !restrictions.some((r) => restricts(r, exercise))
  }
  const dayId = extraDayId(newId())
  const accessories = day.accessories.filter((a) => a.kind === 'flex' || suits(a.exerciseId))
  return {
    // By their own day's id, for a deload that starts from that day's accessories.
    ...(await freshEntry(profileId, week, { ...day, id: countsAs ?? dayId, accessories }, sessionId, 'active', db)),
    dayId,
    extra: { name: planName(plan) },
    follow: {
      plan,
      numbers,
      moves: movedTms({ day, schemes, program, known: findScheme, tms, numbers, ownWeek: week.type, theirWeek: plan.weekType }),
      ...(changed.length ? { changed } : {}),
      ...(countsAs !== undefined ? { countsAs } : {}),
    },
  }
}
