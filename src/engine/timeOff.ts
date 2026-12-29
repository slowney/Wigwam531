// Coming back after time away from lifting. Strength holds for about three
// weeks and then drops, by more the longer it goes on. The cuts sit at or under
// the losses people measured, since a TM has about 10% in hand already. Nobody
// has tested a rule like this one: "Time off" in docs/PLAN.md has the studies.

const WEEK = 7 * 86_400_000

/** From this many weeks away, how much comes off the TMs. */
const CUTS = [
  { weeks: 26, pct: 20 },
  { weeks: 12, pct: 15 },
  { weeks: 6, pct: 10 },
  { weeks: 3, pct: 5 },
]

export interface TimeOff {
  /** Whole weeks without lifting. */
  weeks: number
  pct: number
}

/** Time away that's long enough to come back lighter. */
export function timeOff(since: number, now: number): TimeOff | undefined {
  const weeks = Math.floor((now - since) / WEEK)
  const cut = CUTS.find((c) => weeks >= c.weeks)
  return cut && { weeks, pct: cut.pct }
}

/** The longest stretch away since a moment, given when every set was logged: those of a week restarted since show they were lifting. */
export function longestTimeOff(since: number, sets: ReadonlyArray<number>, now: number): TimeOff | undefined {
  const times = [since, ...sets.filter((at) => at > since && at < now).sort((a, b) => a - b), now]
  const longest = Math.max(...times.slice(1).map((at, i) => at - times[i]!))
  return timeOff(0, longest)
}

/**
 * The last set before the latest time away, given when every set was logged.
 * The weeks up to it say nothing about being tired now, as the time away was
 * a deload.
 */
export function lastBeforeTimeOff(sets: ReadonlyArray<number>): number | undefined {
  const times = [...sets].sort((a, b) => a - b)
  return times.findLast((at, i) => i + 1 < times.length && timeOff(at, times[i + 1]!) !== undefined)
}
