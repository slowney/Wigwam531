import { findExercise, shortName } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { loadOf, weekRecap, type WeekRecap } from '../engine/metrics.ts'
import { deloadDayOptions, isFiveThreeOne, weekProgram, type DeloadChoice, type DeloadStyle } from '../engine/deload.ts'
import { isApart, isExtraDay } from '../engine/extra.ts'
import { fatigueReason, fatigueSigns } from '../engine/fatigue.ts'
import { lastBeforeTimeOff, longestTimeOff, timeOff, type TimeOff } from '../engine/timeOff.ts'
import { maxResults } from '../engine/maxout.ts'
import { cycleWeeks, waveIndex, type WeekType } from '../engine/plan.ts'
import { progressedTms, requiredTms, type Program, type ProgramDay } from '../engine/program.ts'
import {
  cycleResults,
  proposeTmChanges,
  stalledLifts,
  suggestWeekType,
  type TmProposal,
  type WeekTypeSuggestion,
} from '../engine/progression.ts'
import {
  isWeekComplete,
  liveWeeks,
  pendingDays,
  progressionReps,
  tmTestReps,
  weekId,
  weekTmId,
  type DayStatus,
  type WeekState,
} from '../engine/week.ts'
import { db as defaultDb, items, type TmChangeReason, type WeekRow, type WigwamDb } from './db.ts'
import { deloadWeekIds, prChecks, prKind } from '../engine/session.ts'
import { cycleStepFor, loadProgram, loadTargets, loadTms, progressionTableFor } from './profiles.ts'

export function weekState(week: WeekRow): WeekState {
  return { number: week.number, type: week.type, days: week.days, ...(week.deload ? { deload: week.deload } : {}) }
}

/** The program as it runs in this week: a 5/3/1 deload's folded days, say (see `weekProgram`). */
export function programFor(program: Program, week: WeekRow | WeekState | undefined): Program {
  return weekProgram(program, week, findScheme)
}

/** The program as it runs in a person's week. */
export async function loadWeekProgram(
  profileId: string,
  week: WeekRow | undefined,
  db: WigwamDb = defaultDb,
): Promise<Program | undefined> {
  const program = await loadProgram(profileId, db)
  return program && programFor(program, week)
}

/** Every deload week of a person's, restarted ones included: their sets stay off strength lines. */
export async function loadDeloadWeekIds(profileId: string, db: WigwamDb = defaultDb): Promise<Set<string>> {
  return deloadWeekIds(await db.weeks.where('profileId').equals(profileId).toArray())
}

/** A person's weeks that count, in order: restarted ones left out. */
export async function loadWeeks(profileId: string, db: WigwamDb = defaultDb): Promise<WeekRow[]> {
  return liveWeeks(await db.weeks.where('profileId').equals(profileId).toArray()).sort((a, b) => a.number - b.number)
}

export async function currentWeek(profileId: string, db: WigwamDb = defaultDb): Promise<WeekRow | undefined> {
  return (await loadWeeks(profileId, db)).at(-1)
}

/** Ended by hand, or every day done or skipped. */
function weekComplete(week: WeekRow, program: Program): boolean {
  return week.endedAt !== undefined || isWeekComplete(programFor(program, week), weekState(week))
}

/** The id for a week about to start: the same on any phone that starts it. */
async function nextWeekId(profileId: string, number: number, db: WigwamDb): Promise<string> {
  return weekId(profileId, number, await db.weeks.where('[profileId+number]').equals([profileId, number]).count())
}

/**
 * A new profile's Week 1 starts on its own at their first workout: there's
 * nothing to review yet. Call it before a bigger save, never inside one: if
 * another phone of theirs started Week 1 already, the server turns this one
 * down along with everything saved with it.
 */
export async function ensureFirstWeek(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<WeekRow> {
  return db.transaction('rw', db.weeks, async () => {
    const existing = await currentWeek(profileId, db)
    if (existing) return existing
    const week: WeekRow = { id: await nextWeekId(profileId, 1, db), profileId, number: 1, type: 'normal', startedAt: now, days: {} }
    await db.weeks.add(week)
    return week
  })
}

export interface WeekOverview {
  /** Undefined before the first workout. */
  week?: WeekRow
  program?: Program
  complete: boolean
  pending: ProgramDay[]
}

export async function loadWeekOverview(profileId: string, db: WigwamDb = defaultDb): Promise<WeekOverview> {
  const week = await currentWeek(profileId, db)
  const program = await loadWeekProgram(profileId, week, db)
  if (!program) return { week, program, complete: false, pending: [] }
  if (!week) return { week, program, complete: false, pending: program.days }
  const complete = weekComplete(week, program)
  return { week, program, complete, pending: complete ? [] : pendingDays(program, weekState(week)) }
}

/**
 * Changes some days of a week and leaves the others alone, along with the
 * week's completion stamp: set the moment the last day is done or skipped,
 * cleared if one goes back to to-do (undefined).
 */
export async function changeDays(
  week: WeekRow,
  changes: Record<string, DayStatus | undefined>,
  db: WigwamDb,
  now: number,
): Promise<void> {
  const days = Object.fromEntries(
    Object.entries({ ...week.days, ...changes }).filter((d): d is [string, DayStatus] => d[1] !== undefined),
  )
  const program = await loadProgram(week.profileId, db)
  await db.weeks.update(week.id, { ...items('days', changes), completedAt: completedAtFor(week, days, program, now) })
}

export async function setDayStatus(
  weekId: string,
  dayId: string,
  status: DayStatus,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<void> {
  await db.transaction('rw', [db.weeks, db.programs], async () => {
    const week = await db.weeks.get(weekId)
    // To-do is no status at all, so a deload week goes back to not being under way.
    if (week) await changeDays(week, { [dayId]: status === 'pending' ? undefined : status }, db, now)
  })
}

/**
 * Skips a day before training it: from Home or Start workout, when the week
 * works out that way. Starts the first week if there isn't one yet.
 */
export async function skipDay(profileId: string, dayId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const week = await ensureFirstWeek(profileId, db, now)
  await setDayStatus(week.id, dayId, 'skipped', db, now)
}

function completedAtFor(
  week: WeekRow,
  days: Record<string, DayStatus>,
  program: Program | undefined,
  now: number,
): number | undefined {
  if (!program) return week.completedAt
  const then = { ...weekState(week), days }
  return isWeekComplete(programFor(program, then), then) ? (week.completedAt ?? now) : undefined
}

/** Skips whatever is left, so the week can be reviewed and the next one started. */
export async function endWeek(weekId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.weeks, db.programs, db.sessions], async () => {
    const week = await db.weeks.get(weekId)
    if (!week) return
    await guardMidWorkout(week.profileId, db)
    await closeWeek(week, db, now)
  })
}

/** Ends a week, skipping whatever's left of it. */
async function closeWeek(week: WeekRow, db: WigwamDb, now: number): Promise<void> {
  const program = await loadProgram(week.profileId, db)
  const left = program ? pendingDays(programFor(program, week), weekState(week)) : []
  await db.weeks.update(week.id, {
    ...items('days', Object.fromEntries(left.map((d) => [d.id, 'skipped']))),
    endedAt: week.endedAt ?? now,
    completedAt: week.completedAt ?? now,
  })
}

export interface WeekReview {
  week: WeekRow
  proposals: TmProposal[]
  /** The week that's ending, in numbers, against the week before. */
  recap: WeekRecap
  /** A deload or TM test for the next week, when one is due. */
  suggestion?: WeekTypeSuggestion
  /** They're coming back after weeks away, so the proposals are lighter. */
  timeOff?: TimeOff
}

const latest = (rows: ReadonlyArray<{ at: number }>, from = 0): number => rows.reduce((at, r) => Math.max(at, r.at), from)

/**
 * When someone last lifted, as far as time off goes. Starting a week counts
 * too: it's where time off gets dealt with, so the next Start Week doesn't take
 * the same weeks off the TMs again. A restarted week doesn't count, because
 * restarting it put the old TMs back.
 */
const lastActive = (week: WeekRow, sets: ReadonlyArray<{ at: number }>): number => latest(sets, week.startedAt)

/** Weeks away in the middle of a week. A finished one leads to Start Week, which says so itself. */
export async function loadTimeOff(overview: WeekOverview, db: WigwamDb = defaultDb, now = Date.now()): Promise<TimeOff | undefined> {
  const { week, program, complete } = overview
  // Most of the time the week itself is too new for it, and there's nothing to look up.
  if (!week || !program || complete || !timeOff(week.startedAt, now)) return undefined
  const lifted = lastActive(week, await db.sets.where('weekId').equals(week.id).toArray())
  const rows = await db.trainingMaxes.where('profileId').equals(week.profileId).toArray()
  // Once every TM has been changed by hand since, there's nothing left to offer.
  const oldest = Math.min(...requiredTms(program, findScheme).map((id) => latest(rows.filter((r) => r.exerciseId === id))))
  return timeOff(Math.max(lifted, oldest), now)
}

/** What Start Week shows: each TM's suggested change, from the week that's ending. */
export async function loadWeekReview(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<WeekReview | undefined> {
  const week = await currentWeek(profileId, db)
  const program = await loadProgram(profileId, db)
  if (!week || !program) return undefined
  const profile = await db.profiles.get(profileId)
  const current = await loadTms(profileId, db)
  const tms: Record<string, number> = {}
  for (const id of requiredTms(program, findScheme)) {
    const tm = current[id]
    if (tm !== undefined) tms[id] = tm
  }
  const all = await db.weeks.where('profileId').equals(profileId).toArray()
  const weeks = liveWeeks(all)
  const counted = new Set(weeks.map((w) => w.id))
  const history = await db.sets.where('profileId').equals(profileId).toArray()
  // A restarted week's sets stay in history, but its 1+ sets aren't "last week".
  const sets = history.filter((s) => counted.has(s.weekId))
  const thisWeek = sets.filter((s) => s.weekId === week.id)
  const lifted = lastActive(week, sets)
  const at = history.map((s) => s.at)
  const away = longestTimeOff(lifted, at, now)
  const rows = away ? await db.trainingMaxes.where('profileId').equals(profileId).toArray() : []
  // A TM changed by hand since they last lifted isn't out of date.
  const lighter = (id: string) => longestTimeOff(latest(rows.filter((r) => r.exerciseId === id), lifted), at, now)?.pct ?? 0
  const rested = lastBeforeTimeOff(at)
  const proposals = proposeTmChanges({
    cycles: cycleResults(program, findScheme, weeks, week, sets),
    cycleStep: (id) => cycleStepFor(profile, id),
    weekType: week.type,
    tms,
    results: week.type === 'tmTest' ? tmTestReps(thisWeek) : progressionReps(thisWeek),
    maxes: maxResults(thisWeek),
    // Weeks run in order, so every other week's 1+ sets came earlier.
    previous: progressionReps(sets.filter((s) => s.weekId !== week.id && (rested === undefined || s.at > rested))),
    tables: (id) => progressionTableFor(profile, id),
    ...(away ? { timeOff: lighter } : {}),
  })
  // Only normal weeks are held against each other: next to one, a deload reads
  // as a crash, and the week after it as a miracle.
  const before =
    week.type === 'normal'
      ? weeks.filter((w) => w.type === 'normal' && w.number < week.number).sort((a, b) => a.number - b.number).at(-1)
      : undefined
  const prs = prChecks(history, deloadWeekIds(all))
  const recap = weekRecap({
    week: thisWeek.filter((s) => !s.warmup),
    against: before && { week: before.number, sets: sets.filter((s) => s.weekId === before.id && !s.warmup) },
    prs: thisWeek.filter((s) => !s.warmup && prKind(prs.get(s.id)) !== undefined).length,
    // A deload isn't meant to hit weekly targets.
    targets: week.type === 'deload' ? {} : await loadTargets(profileId, db),
    lookup: findExercise,
    // Its light sets say nothing about anyone's strength.
    mainLifts: week.type === 'deload' ? [] : requiredTms(program, findScheme),
    load: loadOf(await db.bodyweights.where('profileId').equals(profileId).toArray(), findExercise),
  })
  // Weeks away were a deload already, and what went before them is no reason for another.
  if (away) return { week, proposals, recap, timeOff: away }
  const since = rested === undefined ? weeks : weeks.filter((w) => w.startedAt > rested)
  const stalled = stalledLifts(proposals)
  const signs = fatigueSigns({
    weeks: since,
    sets,
    ratings: await loadWorkoutRatings(profileId, db),
    lifts: progressedTms(program, findScheme),
    stalled,
  })
  return { week, proposals, recap, suggestion: suggestWeekType(since, stalled, fatigueReason(signs, shortName), rested !== undefined) }
}

/** How each finished workout was rated, by the week it was in. */
export async function loadWorkoutRatings(profileId: string, db: WigwamDb = defaultDb): Promise<Array<{ weekId: string; rating: number }>> {
  const entries = await db.entries.where('profileId').equals(profileId).toArray()
  return entries.flatMap((e) => (e.status === 'done' && e.rating !== undefined ? [{ weekId: e.weekId, rating: e.rating }] : []))
}

interface WeekStart {
  profileId: string
  /** The week that was looked over. Refused if it isn't their latest any more, so a second tap can't skip a week. */
  after?: string
  type: WeekType
  /** The TMs as confirmed at Start Week. Only ones that changed are written. */
  tms: Array<{ exerciseId: string; lb: number; reason: TmChangeReason }>
  /** A 5/3/1 deload's style and days. Ignored for other weeks and programs. */
  deload?: DeloadChoice
  /** A normal 5/3/1 week's place in the cycle, when picked by hand (see `expectedWave`). */
  wave?: number
}

/** Where the next week falls in a 5/3/1 cycle if it's a normal week, counting on from this one. */
export function expectedWave(weeks: ReadonlyArray<WeekRow>, program: Program): number | undefined {
  const names = cycleWeeks(program, findScheme)
  if (names.length === 0) return undefined
  const last = liveWeeks(weeks).reduce((n, w) => Math.max(n, w.number), 0)
  return waveIndex(liveWeeks(weeks), last + 1) % names.length
}

export async function startWeeks(starts: WeekStart[], db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.weeks, db.trainingMaxes, db.programs, db.entries, db.sessions], async () => {
    for (const start of starts) {
      const current = await currentWeek(start.profileId, db)
      if (start.after !== undefined && current?.id !== start.after) throw new Error('The next week has been started already.')
      await guardMidWorkout(start.profileId, db)
      await dropPlans(start.profileId, db)
      if (current) await closeWeek(current, db, now)
      const number = (current?.number ?? 0) + 1
      const id = await nextWeekId(start.profileId, number, db)
      const before = await loadWeeks(start.profileId, db)
      const tms = await loadTms(start.profileId, db)
      for (const change of start.tms) {
        if (!(Number.isFinite(change.lb) && change.lb > 0)) throw new Error('A TM has to be a positive number of pounds.')
        if (change.lb === tms[change.exerciseId]) continue
        await db.trainingMaxes.add({
          id: weekTmId(id, change.exerciseId),
          profileId: start.profileId,
          exerciseId: change.exerciseId,
          lb: change.lb,
          at: now,
          reason: change.reason,
        })
      }
      const program = await loadProgram(start.profileId, db)
      const deload =
        start.type === 'deload' && start.deload && program && isFiveThreeOne(program, findScheme)
          ? checkedDeload(start.deload, program)
          : undefined
      // Stored only when it differs from where the count would land anyway.
      const expected = program ? expectedWave(before, program) : undefined
      const wave =
        start.type === 'normal' && start.wave !== undefined && expected !== undefined && start.wave !== expected
          ? start.wave
          : undefined
      await db.weeks.add({
        id,
        profileId: start.profileId,
        number,
        type: start.type,
        startedAt: now,
        days: {},
        ...(deload ? { deload } : {}),
        ...(wave !== undefined ? { wave } : {}),
      })
    }
  })
}

const STYLES: ReadonlyArray<DeloadStyle> = ['forever', 'classic', 'tens']

function checkedDeload(choice: DeloadChoice, program: Program): DeloadChoice {
  if (!STYLES.includes(choice.style)) throw new Error('Pick a deload style.')
  const options = deloadDayOptions(program)
  // A program too short to fold just keeps its days.
  const days = options.includes(choice.days) ? choice.days : program.days.length
  return { style: choice.style, days }
}

/**
 * Whether a deload week's style and days can still change: not once a set
 * is logged, a day is done or skipped, or a workout has started in it,
 * since those are tied to the days as they were.
 */
export async function canChangeDeload(week: WeekRow, db: WigwamDb = defaultDb): Promise<boolean> {
  if (week.type !== 'deload' || !week.deload || week.endedAt !== undefined) return false
  if (Object.keys(week.days).length > 0) return false
  // A plan isn't under way: it's dropped if the days change. Extra days aren't tied to the days at all,
  // but someone else's day is as light as this deload's style says.
  if ((await db.entries.where('weekId').equals(week.id).filter((e) => e.status !== 'planned' && !isApart(e)).count()) > 0) return false
  return (await db.sets.where('weekId').equals(week.id).filter((s) => !isExtraDay(s.dayId) || s.countsAs !== undefined).count()) === 0
}

/** Changes a deload week's style or day count, before it's under way. */
export async function setDeloadChoice(weekId: string, choice: DeloadChoice, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.weeks, db.entries, db.sets, db.programs], async () => {
    const week = await db.weeks.get(weekId)
    if (!week) return
    if (!(await canChangeDeload(week, db))) throw new Error("This deload is under way, so it stays as it is.")
    const program = await loadProgram(week.profileId, db)
    if (!program) return
    await db.weeks.update(weekId, { deload: checkedDeload(choice, program) })
    // Plans were made for the days and preset as they were.
    await dropPlans(week.profileId, db, { keepExtra: true })
  })
}

/** Deletes a person's plans: those for a week that's over, or days that are no longer the same. */
export async function dropPlans(profileId: string, db: WigwamDb, { keepExtra = false } = {}): Promise<void> {
  await db.entries
    .where('profileId')
    .equals(profileId)
    .filter((e) => e.status === 'planned' && !(keepExtra && isExtraDay(e.dayId)))
    .delete()
}

/** A workout belongs to its week: moved on from halfway through, its + sets would never reach a TM. */
async function guardMidWorkout(profileId: string, db: WigwamDb): Promise<void> {
  const session = await db.sessions.where('status').equals('active').first()
  if (session?.participants.includes(profileId)) throw new Error('Finish or cancel the workout first.')
}

/**
 * Undoes Start Week: the current week is set aside (its workouts stay in
 * history), the TM changes made when it started are taken back, and the
 * week before is current again, finished, for Start Week to run again.
 * Week 1 has nothing before it, so it starts over as a fresh Week 1.
 */
export async function restartWeek(
  weekId: string,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<'startWeek' | 'fresh'> {
  return db.transaction('rw', [db.weeks, db.trainingMaxes, db.sessions, db.entries], async () => {
    const week = await db.weeks.get(weekId)
    if (!week || week.restartedAt !== undefined) throw new Error('That week has already been restarted.')
    if ((await currentWeek(week.profileId, db))?.id !== week.id) throw new Error('Only the current week can be restarted.')
    await guardMidWorkout(week.profileId, db)
    await dropPlans(week.profileId, db)
    await db.weeks.update(week.id, { restartedAt: now, endedAt: week.endedAt ?? now })
    const previous = (await loadWeeks(week.profileId, db)).at(-1)
    if (!previous) {
      const id = await nextWeekId(week.profileId, week.number, db)
      await db.weeks.add({ id, profileId: week.profileId, number: week.number, type: 'normal', startedAt: now, days: {} })
      return 'fresh'
    }
    // Start Week wrote its TM changes at the moment the week started.
    await db.trainingMaxes
      .where('profileId')
      .equals(week.profileId)
      .filter((t) => t.at === week.startedAt && t.reason !== 'start')
      .delete()
    return 'startWeek'
  })
}

export interface Place {
  /** Where in the 5/3/1 cycle this week is (0 for the first week). */
  wave?: number
  /** The day to do next. Earlier days not done yet are skipped. */
  nextDayId?: string
}

/**
 * Puts this week where a training partner is: the cycle week, and the next
 * day. Days already done stay done. Not while this person is mid-workout.
 */
export async function setPlace(weekId: string, place: Place, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.weeks, db.programs, db.sessions], async () => {
    const week = await db.weeks.get(weekId)
    if (!week || week.restartedAt !== undefined || week.endedAt !== undefined) throw new Error('That week is over.')
    await guardMidWorkout(week.profileId, db)
    const program = await loadProgram(week.profileId, db)
    if (!program) return
    if (place.wave !== undefined) {
      const names = cycleWeeks(program, findScheme)
      if (week.type !== 'normal' || !(place.wave >= 0 && place.wave < names.length)) {
        throw new Error('Only a normal 5/3/1 week has a place in the cycle.')
      }
      await db.weeks.update(weekId, { wave: place.wave })
    }
    if (place.nextDayId !== undefined) {
      const days = programFor(program, week).days
      const at = days.findIndex((d) => d.id === place.nextDayId)
      if (at < 0) throw new Error("That day isn't in this week.")
      if (week.days[place.nextDayId] === 'done') throw new Error('That day is already done.')
      const changes: Record<string, DayStatus | undefined> = { [place.nextDayId]: undefined }
      for (const d of days.slice(0, at)) if ((week.days[d.id] ?? 'pending') === 'pending') changes[d.id] = 'skipped'
      await changeDays(week, changes, db, now)
    }
  })
}
