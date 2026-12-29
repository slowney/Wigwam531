/** Epley breaks down past 10 reps, so higher-rep sets don't produce an estimate. */
export const E1RM_MAX_REPS = 10

export function e1rm(weight: number, reps: number): number | undefined {
  if (weight <= 0 || reps < 1 || reps > E1RM_MAX_REPS) return undefined
  if (reps === 1) return weight
  return weight * (1 + reps / 30)
}

export interface TestedSet {
  pct?: number
  amrap?: boolean
  tmTest?: boolean
  maxOut?: 'build' | 'attempt'
}

/**
 * Whether a set's reps say how strong someone is: a + set at 80% of the TM or
 * more, a TM test or a 1RM attempt. Any other stops where the plan does.
 */
export const testsStrength = (set: TestedSet): boolean =>
  Boolean(set.tmTest) || set.maxOut === 'attempt' || (Boolean(set.amrap) && (set.pct ?? 0) >= 80)

interface SetLike {
  weight: number
  reps: number
  warmup: boolean
}

export interface PrCheck {
  /** Nothing logged for this exercise before; not worth a badge. */
  firstTime: boolean
  /** Heavier than anything logged before. */
  heaviest: boolean
  /** More reps than ever at this weight or heavier. */
  repPr: boolean
  e1rmPr: boolean
  previousBestReps?: number
  previousBestE1rm?: number
}

/**
 * What the next set of an exercise has to beat. Kept as bests rather than as
 * the sets themselves, so checking years of history is one pass through it.
 */
export interface Records {
  heaviest: number
  e1rm?: number
  /** The most reps done at each weight. Empty until something's been lifted. */
  repsAt: Map<number, number>
}

export const noRecords = (): Records => ({ heaviest: -Infinity, repsAt: new Map() })

export function addToRecords(records: Records, set: SetLike): void {
  // A failed set (no reps) wasn't lifted: it's no PR, and it doesn't stand
  // in the way of one later.
  if (set.warmup || set.reps <= 0) return
  records.heaviest = Math.max(records.heaviest, set.weight)
  records.repsAt.set(set.weight, Math.max(records.repsAt.get(set.weight) ?? 0, set.reps))
  const estimate = e1rm(set.weight, set.reps)
  if (estimate !== undefined) records.e1rm = Math.max(records.e1rm ?? 0, estimate)
}

export function checkAgainst(set: { weight: number; reps: number }, records: Records): PrCheck {
  if (records.repsAt.size === 0) return { firstTime: true, heaviest: false, repPr: false, e1rmPr: false }
  if (set.reps < 1) return { firstTime: false, heaviest: false, repPr: false, e1rmPr: false }

  // "At this weight or heavier": 215 x 6 isn't a PR if 225 x 6 is on record.
  let previousBestReps: number | undefined
  for (const [weight, reps] of records.repsAt) {
    if (weight >= set.weight && reps > (previousBestReps ?? 0)) previousBestReps = reps
  }
  const previousBestE1rm = records.e1rm
  const current = e1rm(set.weight, set.reps)
  return {
    firstTime: false,
    heaviest: set.weight > records.heaviest,
    repPr: previousBestReps !== undefined && set.reps > previousBestReps,
    e1rmPr: current !== undefined && previousBestE1rm !== undefined && current > previousBestE1rm + 1e-9,
    previousBestReps,
    previousBestE1rm,
  }
}

export function checkPr(set: { weight: number; reps: number }, history: ReadonlyArray<SetLike>): PrCheck {
  const records = noRecords()
  for (const h of history) addToRecords(records, h)
  return checkAgainst(set, records)
}

/** What an exercise's sets have to beat, from everything before one workout. */
export function recordsBefore(
  history: ReadonlyArray<SetLike & { exerciseId: string; sessionId: string }>,
  exerciseId: string,
  sessionId: string,
): Records {
  const records = noRecords()
  for (const s of history) if (s.exerciseId === exerciseId && s.sessionId !== sessionId) addToRecords(records, s)
  return records
}

/** Past this, the reps to beat aren't a target any more. */
const MAX_TARGET_REPS = 20

export interface RepTargets {
  /** Fewest reps for the best e1RM yet, and the one it beats. */
  e1rm?: { reps: number; best: number }
  /** Fewest reps for a rep PR, when that takes fewer than the e1RM does. */
  reps?: number
}

/**
 * How many reps a + set needs for a PR, to know before lifting it. More than
 * the plan asks for, always: doing only that is never a PR (see `beatPrescription`).
 */
export function repsToBeat(weight: number, prescribedReps: number, records: Records): RepTargets {
  const out: RepTargets = {}
  for (let reps = prescribedReps + 1; reps <= MAX_TARGET_REPS; reps++) {
    const check = checkAgainst({ weight, reps }, records)
    if (check.e1rmPr) return { ...out, e1rm: { reps, best: records.e1rm! } }
    if (check.repPr) out.reps ??= reps
  }
  return out
}

/** Two taps this close together were one tap that got counted twice. */
const REPEAT_MS = 10_000

/**
 * Copies left by double taps, from before a set could only be saved once: the
 * same set of the same workout, with the same numbers, seconds after the first.
 * The first is kept. One that differs in anything was changed by hand, so it stays.
 */
export function repeatedSets(
  sets: ReadonlyArray<{
    id: string
    entryId: string
    slotId: string
    index: number
    exerciseId: string
    warmup: boolean
    weight: number
    reps: number
    rpe?: number
    note?: string
    at: number
  }>,
): string[] {
  const lastAt = new Map<string, number>()
  const repeats: string[] = []
  for (const s of [...sets].sort((a, b) => a.at - b.at)) {
    const same = JSON.stringify([s.entryId, s.slotId, s.index, s.exerciseId, s.warmup, s.weight, s.reps, s.rpe, s.note])
    const before = lastAt.get(same)
    if (before !== undefined && s.at - before <= REPEAT_MS) repeats.push(s.id)
    lastAt.set(same, s.at)
  }
  return repeats
}
