import { findScheme } from '../data/schemes.ts'
import { daysPerWeek, forecastGoal, planTmPerWeek, standingOf, type GoalForecast, type Standing } from '../engine/goals.ts'
import { e1rmSeries, outsideWeeks, tmSteps } from '../engine/metrics.ts'
import { progressedTms, type Program } from '../engine/program.ts'
import { db as defaultDb, items, type ProfileRow, type WigwamDb } from './db.ts'
import { cycleStepFor, loadProgram, progressionTableFor } from './profiles.ts'
import { loadDeloadWeekIds, loadWeeks } from './weeks.ts'

/** A target e1RM for one lift; undefined clears it. */
export async function setGoal(
  profileId: string,
  exerciseId: string,
  lb: number | undefined,
  db: WigwamDb = defaultDb,
): Promise<void> {
  if (lb !== undefined && !(Number.isFinite(lb) && lb > 0)) throw new Error('A goal needs a weight.')
  await db.profiles.update(profileId, items('goals', { [exerciseId]: lb }))
}

export interface GoalRow {
  exerciseId: string
  /** Undefined until a target is set. */
  forecast?: GoalForecast
}

/** What a lift's estimates are worked out from, as it was at `now`. */
async function liftTraining(profile: ProfileRow, program: Program, db: WigwamDb, now: number) {
  const profileId = profile.id
  const sets = (await db.sets.where('profileId').equals(profileId).toArray()).filter((s) => s.at <= now)
  const tms = (await db.trainingMaxes.where('profileId').equals(profileId).toArray()).filter((t) => t.at <= now)
  const days = daysPerWeek((await loadWeeks(profileId, db)).filter((w) => w.startedAt <= now))
  const strength = outsideWeeks(sets, await loadDeloadWeekIds(profileId, db))
  return (exerciseId: string) => ({
    e1rms: e1rmSeries(strength, exerciseId, 'week'),
    tm: tmSteps(tms, exerciseId),
    planTmPerWeek: planTmPerWeek({
      program,
      schemes: findScheme,
      exerciseId,
      cycleStep: cycleStepFor(profile, exerciseId),
      table: progressionTableFor(profile, exerciseId),
      recentStarReps: sets
        .filter((s) => s.progression && !s.holdsTm && !s.warmup && (s.tmExerciseId ?? s.exerciseId) === exerciseId)
        .sort((a, b) => a.at - b.at)
        .map((s) => s.reps),
    }),
    daysPerWeek: days,
    now,
  })
}

/** Where a lift was at some moment, and how fast it was moving. */
export async function loadStanding(profileId: string, exerciseId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<Standing> {
  const profile = await db.profiles.get(profileId)
  const program = await loadProgram(profileId, db)
  return profile && program ? standingOf((await liftTraining(profile, program, db, now))(exerciseId)) : {}
}

/** The lifts whose TM the program moves, plus any that still have a goal, each with its forecast. */
export async function loadGoals(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<GoalRow[]> {
  const profile = await db.profiles.get(profileId)
  const program = await loadProgram(profileId, db)
  if (!profile || !program) return []
  const goals = profile.goals ?? {}
  const lifts = [...new Set([...progressedTms(program, findScheme), ...Object.keys(goals)])]
  const training = await liftTraining(profile, program, db, now)

  return lifts.map((exerciseId) => {
    const target = goals[exerciseId]
    if (target === undefined) return { exerciseId }
    return { exerciseId, forecast: forecastGoal({ exerciseId, target, ...training(exerciseId) }) }
  })
}
