import Dexie from 'dexie'
import { findExercise } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { weekRecap, type WeekRecap } from '../engine/metrics.ts'
import { deloadDayOptions, isFiveThreeOne, weekProgram, type DeloadChoice, type DeloadStyle } from '../engine/deload.ts'
import { waveIndex, type WeekType } from '../engine/plan.ts'
import { requiredTms, type Program, type ProgramDay } from '../engine/program.ts'
import {
  cycleResults,
  cycleStep,
  defaultTable,
  proposeTmChanges,
  suggestWeekType,
  type TmProposal,
  type WeekTypeSuggestion,
} from '../engine/progression.ts'
import {
  isWeekComplete,
  pendingDays,
  progressionReps,
  tmTestReps,
  type DayStatus,
  type WeekState,
} from '../engine/week.ts'
import { db as defaultDb, newId, type TmChangeReason, type WeekRow, type WigwamDb } from './db.ts'
import { deloadWeekIds, prChecks, prKind } from '../engine/session.ts'
import { loadProgram, loadTargets, loadTms } from './profiles.ts'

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

export async function currentWeek(profileId: string, db: WigwamDb = defaultDb): Promise<WeekRow | undefined> {
  return db.weeks
    .where('[profileId+number]')
    .between([profileId, Dexie.minKey], [profileId, Dexie.maxKey])
    .last()
}

/** Ended by hand, or every day done or skipped. */
export function weekComplete(week: WeekRow, program: Program): boolean {
  return week.endedAt !== undefined || isWeekComplete(programFor(program, week), weekState(week))
}

/** A new profile's Week 1 starts on its own at their first workout: there's nothing to review yet. */
export async function ensureFirstWeek(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<WeekRow> {
  return db.transaction('rw', db.weeks, async () => {
    const existing = await currentWeek(profileId, db)
    if (existing) return existing
    const week: WeekRow = { id: newId(), profileId, number: 1, type: 'normal', startedAt: now, days: {} }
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
 * A day's new status, plus the week's completion stamp: set the moment the
 * last day is done or skipped, cleared if a day is unskipped again.
 */
export async function setDayStatus(
  weekId: string,
  dayId: string,
  status: DayStatus,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<void> {
  await db.transaction('rw', [db.weeks, db.programs], async () => {
    const week = await db.weeks.get(weekId)
    if (!week) return
    const days = { ...week.days, [dayId]: status }
    const program = await loadProgram(week.profileId, db)
    await db.weeks.update(weekId, { days, completedAt: completedAtFor(week, days, program, now) })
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

export function completedAtFor(
  week: WeekRow,
  days: Record<string, DayStatus>,
  program: Program | undefined,
  now: number,
): number | undefined {
  if (!program) return week.completedAt
  const done = isWeekComplete(programFor(program, week), { number: week.number, type: week.type, days })
  return done ? (week.completedAt ?? now) : undefined
}

/** Skips whatever is left, so the week can be reviewed and the next one started. */
export async function endWeek(weekId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.weeks, db.programs], async () => {
    const week = await db.weeks.get(weekId)
    if (!week) return
    const program = await loadProgram(week.profileId, db)
    await db.weeks.update(weekId, {
      days: skipPending(week, program),
      endedAt: week.endedAt ?? now,
      completedAt: week.completedAt ?? now,
    })
  })
}

function skipPending(week: WeekRow, program: Program | undefined): Record<string, DayStatus> {
  const days = { ...week.days }
  for (const d of program ? programFor(program, week).days : []) if ((days[d.id] ?? 'pending') === 'pending') days[d.id] = 'skipped'
  return days
}

export interface WeekReview {
  week: WeekRow
  proposals: TmProposal[]
  /** The week that's ending, in numbers, against the week before. */
  recap: WeekRecap
  /** A deload or TM test for the next week, when one is due. */
  suggestion?: WeekTypeSuggestion
}

/** What Start Week shows: each TM's suggested change, from the week that's ending. */
export async function loadWeekReview(profileId: string, db: WigwamDb = defaultDb): Promise<WeekReview | undefined> {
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
  const sets = await db.sets.where('profileId').equals(profileId).toArray()
  const thisWeek = sets.filter((s) => s.weekId === week.id)
  const weeks = await db.weeks.where('profileId').equals(profileId).toArray()
  const proposals = proposeTmChanges({
    cycles: cycleResults(program, findScheme, waveIndex(weeks, week.number), thisWeek),
    cycleStep: (id) => cycleStep(findExercise(id)?.region ?? 'upper'),
    weekType: week.type,
    tms,
    results: week.type === 'tmTest' ? tmTestReps(thisWeek) : progressionReps(thisWeek),
    // Weeks run in order, so every other week's 1+ sets came earlier.
    previous: progressionReps(sets.filter((s) => s.weekId !== week.id)),
    tables: (id) => profile?.progressionTables?.[id] ?? defaultTable(findExercise(id)?.region ?? 'upper'),
  })
  const stalled = proposals.filter((p) => p.reason === 'stall').length
  const before = weeks.find((w) => w.number === week.number - 1)
  const prs = prChecks(sets, deloadWeekIds(weeks))
  const recap = weekRecap({
    week: thisWeek.filter((s) => !s.warmup),
    previousWeek: before ? sets.filter((s) => s.weekId === before.id && !s.warmup) : undefined,
    prs: thisWeek.filter((s) => !s.warmup && prKind(prs.get(s.id)) !== undefined).length,
    // A deload isn't meant to hit weekly targets.
    targets: week.type === 'deload' ? {} : await loadTargets(profileId, db),
    lookup: findExercise,
    mainLifts: requiredTms(program, findScheme),
  })
  return { week, proposals, recap, suggestion: suggestWeekType(weeks, stalled) }
}

export interface WeekStart {
  profileId: string
  type: WeekType
  /** The TMs as confirmed at Start Week. Only ones that changed are written. */
  tms: Array<{ exerciseId: string; lb: number; reason: TmChangeReason }>
  /** A 5/3/1 deload's style and days. Ignored for other weeks and programs. */
  deload?: DeloadChoice
}

export async function startWeeks(starts: WeekStart[], db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.weeks, db.trainingMaxes, db.programs], async () => {
    for (const start of starts) {
      const current = await currentWeek(start.profileId, db)
      if (current) {
        const program = await loadProgram(start.profileId, db)
        await db.weeks.update(current.id, {
          days: skipPending(current, program),
          endedAt: current.endedAt ?? now,
          completedAt: current.completedAt ?? now,
        })
      }
      const tms = await loadTms(start.profileId, db)
      for (const change of start.tms) {
        if (!(Number.isFinite(change.lb) && change.lb > 0)) throw new Error('A TM has to be a positive number of pounds.')
        if (change.lb === tms[change.exerciseId]) continue
        await db.trainingMaxes.add({
          id: newId(),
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
      await db.weeks.add({
        id: newId(),
        profileId: start.profileId,
        number: (current?.number ?? 0) + 1,
        type: start.type,
        startedAt: now,
        days: {},
        ...(deload ? { deload } : {}),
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
  if ((await db.entries.where('weekId').equals(week.id).count()) > 0) return false
  return (await db.sets.where('weekId').equals(week.id).count()) === 0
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
  })
}
