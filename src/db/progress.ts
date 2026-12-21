import { findExercise } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { loadOf, type LoadOf } from '../engine/metrics.ts'
import { requiredTms, type Program } from '../engine/program.ts'
import type { MuscleTargets } from '../engine/types.ts'
import { db as defaultDb, type BodyweightRow, type ProfileRow, type SetRow, type TrainingMaxRow, type WeekRow, type WigwamDb } from './db.ts'
import { loadBodyweights, loadProgram, loadTargets } from './profiles.ts'
import { loadDeloadWeekIds, loadWeeks } from './weeks.ts'

// What Progress is drawn from: everything one person has logged, or one
// exercise of theirs.

export interface Training {
  profile: ProfileRow
  program?: Program
  /** The lifts with a TM, in program order, then any others that ever had one. */
  lifts: string[]
  sets: SetRow[]
  tmHistory: TrainingMaxRow[]
  /** Newest first. */
  bodyweights: BodyweightRow[]
  weeks: WeekRow[]
  /** Light on purpose, so left out of strength charts. */
  deloads: ReadonlySet<string>
  targets: MuscleTargets
}

export async function loadTraining(profileId: string, db: WigwamDb = defaultDb): Promise<Training | undefined> {
  const profile = await db.profiles.get(profileId)
  if (!profile) return undefined
  const program = await loadProgram(profileId, db)
  const tmHistory = await db.trainingMaxes.where('profileId').equals(profileId).toArray()
  return {
    profile,
    program,
    lifts: [...new Set([...(program ? requiredTms(program, findScheme) : []), ...tmHistory.map((t) => t.exerciseId)])],
    sets: await db.sets.where('profileId').equals(profileId).toArray(),
    tmHistory,
    bodyweights: await loadBodyweights(profileId, db),
    weeks: await loadWeeks(profileId, db),
    deloads: await loadDeloadWeekIds(profileId, db),
    targets: await loadTargets(profileId, db),
  }
}

export interface LiftHistory {
  profile: ProfileRow
  /** Working sets only. */
  sets: SetRow[]
  tmHistory: TrainingMaxRow[]
  weeks: WeekRow[]
  deloads: ReadonlySet<string>
  /** Their latest bodyweight. */
  bodyweight?: number
  /** What a set counts as in weight moved. */
  load: LoadOf
}

export async function loadLift(profileId: string, exerciseId: string, db: WigwamDb = defaultDb): Promise<LiftHistory | undefined> {
  const profile = await db.profiles.get(profileId)
  if (!profile) return undefined
  const key = [profileId, exerciseId]
  const bodyweights = await loadBodyweights(profileId, db)
  return {
    profile,
    sets: await db.sets.where('[profileId+exerciseId]').equals(key).filter((s) => !s.warmup).toArray(),
    tmHistory: await db.trainingMaxes.where('[profileId+exerciseId]').equals(key).toArray(),
    weeks: await loadWeeks(profileId, db),
    deloads: await loadDeloadWeekIds(profileId, db),
    bodyweight: bodyweights[0]?.lb,
    load: loadOf(bodyweights, findExercise),
  }
}

/** Loads one thing for each person compared, keeping the place each holds, since that's their colour. */
export async function loadCompared<T>(
  slots: ReadonlyArray<string | undefined>,
  load: (profileId: string) => Promise<T | undefined>,
): Promise<Array<T & { slot: number }>> {
  const out: Array<T & { slot: number }> = []
  for (const [slot, id] of slots.entries()) {
    const found = id ? await load(id) : undefined
    if (found) out.push({ ...found, slot })
  }
  return out
}
