// The cycle review: a finished 5/3/1 cycle, or four finished weeks on any
// other program, against the one before it. Worked out whenever it's opened.
import { change, e1rmSeries, tonnage, type E1rmPoint, type LoadOf, type MetricSet } from './metrics.ts'
import { waveIndex, type WeekType } from './plan.ts'
import { MUSCLES, type ExerciseLookup, type Muscle, type MuscleTargets } from './types.ts'
import { loggedVolume } from './volume.ts'
import { percentOf } from './weights.ts'
import { isFinished, type DayStatus } from './week.ts'

export interface ReviewWeek {
  id: string
  number: number
  type: WeekType
  wave?: number
  startedAt: number
  endedAt?: number
  completedAt?: number
  days: Readonly<Record<string, DayStatus>>
}

/** Normal weeks in a review when there's no cycle to go by. */
export const REVIEW_WEEKS = 4

/**
 * Every stretch there is to review, oldest first: whole 5/3/1 cycles, or
 * four normal weeks at a time. `weeks` are the ones that count; deload and
 * TM-test weeks aren't part of any, being light on purpose.
 */
export function reviewBlocks<W extends ReviewWeek>(weeks: ReadonlyArray<W>, cycleLength: number): W[][] {
  const blocks: W[][] = []
  let open: W[] = []
  for (const w of [...weeks].sort((a, b) => a.number - b.number)) {
    if (!isFinished(w)) break
    if (w.type !== 'normal') {
      // A deload ends a cycle early; four weeks on another program can have one in the middle.
      if (cycleLength) open = []
      continue
    }
    const place = cycleLength ? waveIndex(weeks, w.number) % cycleLength : open.length
    if (place === 0) open = []
    open.push(w)
    if (place === (cycleLength || REVIEW_WEEKS) - 1) {
      blocks.push(open)
      open = []
    }
  }
  return blocks
}

export interface ReviewLift {
  exerciseId: string
  /** The TM going in, and coming out. */
  tmFrom?: number
  tmTo?: number
  best?: E1rmPoint
  /** Best e1RM of the stretch before. */
  before?: number
  verdict: 'up' | 'level' | 'down' | 'stalled' | 'new' | 'skipped'
  /** + sets that fell short. */
  missed: number
}

export type ReviewChange =
  | { kind: 'reset'; exerciseId: string; tm: number }
  | { kind: 'days'; done: number; planned: number }
  | { kind: 'muscles'; muscles: Muscle[] }
  | { kind: 'ratings'; average: number }

export interface CycleReview {
  weeks: { from: number; to: number; startedAt: number; endedAt: number }
  lifts: ReviewLift[]
  daysDone: number
  daysPlanned: number
  tonnage: number
  /** Against the stretch before, week for week. */
  tonnageChange?: number
  rating?: number
  changes: ReviewChange[]
}

export interface ReviewSet extends MetricSet {
  weekId: string
  amrap: boolean
  prescribedReps: number
  tmExerciseId?: string
  holdsTm?: true
}

/** Within this of the last best, a lift has held. */
const LEVEL = 0.01
/** Under this share of the days or a weekly target is worth a look. */
const LOW_SHARE = 0.7
const LOW_RATING = 2.5

export function reviewCycle(input: {
  block: ReadonlyArray<ReviewWeek>
  before?: ReadonlyArray<ReviewWeek>
  /** The block is a 5/3/1 cycle, whose TMs move once, at its end. */
  cycle: boolean
  /** Everything logged, warm-ups included or not. */
  sets: ReadonlyArray<ReviewSet>
  lifts: ReadonlyArray<string>
  tmHistory: ReadonlyArray<{ exerciseId: string; lb: number; at: number }>
  /** When the week after the block started, which is when its last TM change was made. Undefined until it does. */
  nextStartedAt?: number
  /** What Start Week will suggest, while the block's last week is still the current one. */
  proposed?: Readonly<Record<string, number>>
  ratings: ReadonlyArray<{ weekId: string; rating: number }>
  targets: MuscleTargets
  lookup: ExerciseLookup
  load: LoadOf
}): CycleReview {
  const { block, before } = input
  const inWeeks = (weeks: ReadonlyArray<ReviewWeek> | undefined) => {
    const ids = new Set(weeks?.map((w) => w.id))
    return input.sets.filter((s) => !s.warmup && ids.has(s.weekId))
  }
  const now = inWeeks(block)
  const then = inWeeks(before)
  const first = block[0]!
  const last = block.at(-1)!
  const tmAt = (id: string, at: number) =>
    input.tmHistory.filter((t) => t.exerciseId === id && t.at <= at).reduce<{ lb: number; at: number } | undefined>((a, b) => (!a || b.at >= a.at ? b : a), undefined)?.lb
  const best = (sets: ReadonlyArray<ReviewSet>, id: string) =>
    e1rmSeries(sets, id).reduce<E1rmPoint | undefined>((a, b) => (!a || b.e1rm > a.e1rm ? b : a), undefined)

  const lifts = input.lifts.map((exerciseId): ReviewLift => {
    const top = best(now, exerciseId)
    const previous = best(then, exerciseId)?.e1rm
    const tmFrom = tmAt(exerciseId, first.startedAt)
    const tmTo = input.nextStartedAt !== undefined ? tmAt(exerciseId, input.nextStartedAt) : (input.proposed?.[exerciseId] ?? tmAt(exerciseId, Infinity))
    const missed = now.filter((s) => s.amrap && !s.holdsTm && (s.tmExerciseId ?? s.exerciseId) === exerciseId && s.reps < s.prescribedReps).length
    const by = change(top?.e1rm ?? 0, previous) ?? 0
    // One cycle without a raise is a single miss, which only holds the TM. It
    // takes a second to be a stall, the same as at Start Week.
    const stuck =
      tmFrom !== undefined && tmTo === tmFrom && (!input.cycle || (before?.[0] !== undefined && tmAt(exerciseId, before[0].startedAt) === tmFrom))
    const verdict =
      !top ? 'skipped'
      : previous === undefined ? 'new'
      : by > LEVEL ? 'up'
      // Neither the TM nor the best set has moved.
      : stuck ? 'stalled'
      : by < -LEVEL ? 'down'
      : 'level'
    return {
      exerciseId,
      ...(tmFrom !== undefined ? { tmFrom } : {}),
      ...(tmTo !== undefined ? { tmTo } : {}),
      ...(top ? { best: top } : {}),
      ...(previous !== undefined ? { before: previous } : {}),
      verdict,
      missed,
    }
  })

  const statuses = block.flatMap((w) => Object.values(w.days))
  const daysDone = statuses.filter((s) => s === 'done').length
  const rated = input.ratings.filter((r) => block.some((w) => w.id === r.weekId)).map((r) => r.rating)
  const rating = rated.length ? rated.reduce((sum, r) => sum + r, 0) / rated.length : undefined
  const moved = tonnage(now, input.load)

  const changes: ReviewChange[] = []
  for (const l of lifts) {
    // One already brought down has been dealt with.
    if (l.verdict === 'stalled' && l.tmTo !== undefined) changes.push({ kind: 'reset', exerciseId: l.exerciseId, tm: percentOf(l.tmTo, 90) })
  }
  if (statuses.length && daysDone / statuses.length < LOW_SHARE) changes.push({ kind: 'days', done: daysDone, planned: statuses.length })
  const volume = loggedVolume(now, input.lookup)
  const short = MUSCLES.filter((m) => input.targets[m] > 0)
    .map((muscle) => ({ muscle, share: (volume[muscle] ?? 0) / block.length / input.targets[muscle] }))
    .filter((m) => m.share < LOW_SHARE)
    .sort((a, b) => a.share - b.share)
    .slice(0, 3)
  if (short.length) changes.push({ kind: 'muscles', muscles: short.map((m) => m.muscle) })
  if (rating !== undefined && rated.length >= block.length && rating <= LOW_RATING) changes.push({ kind: 'ratings', average: rating })

  // Weeks can differ in number after lining up with a partner, so it's week for week.
  const vs = before?.length ? change(moved / block.length, tonnage(then, input.load) / before.length) : undefined
  return {
    weeks: { from: first.number, to: last.number, startedAt: first.startedAt, endedAt: last.completedAt ?? last.endedAt ?? last.startedAt },
    lifts,
    daysDone,
    daysPlanned: statuses.length,
    tonnage: moved,
    ...(vs !== undefined ? { tonnageChange: vs } : {}),
    ...(rating !== undefined ? { rating } : {}),
    changes,
  }
}
