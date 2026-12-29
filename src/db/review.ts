import { findExercise } from '../data/exercises.ts'
import { findScheme } from '../data/schemes.ts'
import { loadOf } from '../engine/metrics.ts'
import { cycleWeeks } from '../engine/plan.ts'
import { progressedTms } from '../engine/program.ts'
import { reviewBlocks, reviewCycle, type CycleReview } from '../engine/review.ts'
import { deloadWeekIds, prChecks, prKind } from '../engine/session.ts'
import { db as defaultDb, type WeekRow, type WigwamDb } from './db.ts'
import { loadBodyweights, loadProgram, loadTargets } from './profiles.ts'
import { loadWeekReview, loadWeeks, loadWorkoutRatings } from './weeks.ts'

/** The stretches there are to review: whole 5/3/1 cycles, or four weeks at a time. */
export async function loadReviewBlocks(profileId: string, db: WigwamDb = defaultDb): Promise<WeekRow[][]> {
  const program = await loadProgram(profileId, db)
  if (!program) return []
  return reviewBlocks(await loadWeeks(profileId, db), cycleWeeks(program, findScheme).length)
}

interface ReviewPage {
  review: CycleReview
  /** Which one this is, counted back from the latest (0), and how many there are. */
  back: number
  count: number
  /** A 5/3/1 cycle rather than four weeks. */
  cycle: boolean
  prs: number
  conditioning: { sessions: number; minutes: number }
  /** Its last week is still the current one, so the TMs move at Start Week. */
  pending: boolean
}

export async function loadReview(profileId: string, back = 0, db: WigwamDb = defaultDb, now = Date.now()): Promise<ReviewPage | undefined> {
  const program = await loadProgram(profileId, db)
  const blocks = await loadReviewBlocks(profileId, db)
  const at = blocks.length - 1 - back
  const block = blocks[at]
  if (!program || !block) return undefined
  const weeks = await loadWeeks(profileId, db)
  const last = block.at(-1)!
  const next = weeks.find((w) => w.number > last.number)
  const all = await db.sets.where('profileId').equals(profileId).toArray()
  const ids = new Set(block.map((w) => w.id))
  const checks = prChecks(all, deloadWeekIds(await db.weeks.where('profileId').equals(profileId).toArray()))
  const conditioning = (await db.conditioning.where('profileId').equals(profileId).toArray()).filter((c) => ids.has(c.weekId))
  const suggested = next ? undefined : (await loadWeekReview(profileId, db, now))?.proposals
  const cycle = cycleWeeks(program, findScheme).length > 0
  return {
    review: reviewCycle({
      block,
      before: blocks[at - 1],
      cycle,
      sets: all,
      lifts: progressedTms(program, findScheme),
      tmHistory: await db.trainingMaxes.where('profileId').equals(profileId).toArray(),
      ...(next ? { nextStartedAt: next.startedAt } : {}),
      ...(suggested ? { proposed: Object.fromEntries(suggested.map((p) => [p.exerciseId, p.proposed])) } : {}),
      ratings: await loadWorkoutRatings(profileId, db),
      targets: await loadTargets(profileId, db),
      lookup: findExercise,
      load: loadOf(await loadBodyweights(profileId, db), findExercise),
    }),
    back,
    count: blocks.length,
    cycle,
    prs: all.filter((s) => ids.has(s.weekId) && !s.warmup && prKind(checks.get(s.id)) !== undefined).length,
    conditioning: { sessions: conditioning.length, minutes: conditioning.reduce((sum, c) => sum + c.minutes, 0) },
    pending: next === undefined,
  }
}
