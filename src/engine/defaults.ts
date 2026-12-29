// How long to rest and how to warm up, for everyone on the phone. These are
// the app's own; Settings can change them.

/** Seconds. 0 is no rest at all. */
export interface RestTimes {
  /** Singles, doubles and triples at 80% of TM or more, and whatever comes before a set that decides a TM. */
  heavy: number
  /** Every other main-lift set. */
  main: number
  accessory: number
}

export const DEFAULT_REST: RestTimes = { heavy: 180, main: 120, accessory: 90 }

export interface WarmupPlan {
  /** Reps with the empty bar first; 0 leaves it out. */
  barReps: number
  /** Shares of the TM, climbing. */
  steps: ReadonlyArray<{ pct: number; reps: number }>
}

export const DEFAULT_WARMUPS: WarmupPlan = {
  barReps: 10,
  steps: [
    { pct: 40, reps: 5 },
    { pct: 50, reps: 5 },
    { pct: 60, reps: 3 },
  ],
}

export const MAX_WARMUP_STEPS = 5

const whole = (value: unknown, low: number, high: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : fallback

/** What's stored, with anything missing or out of bounds made usable: it may come from an old or damaged backup. */
export function restTimes(stored: unknown): RestTimes {
  const s = (stored ?? {}) as Partial<Record<keyof RestTimes, unknown>>
  return {
    heavy: whole(s.heavy, 0, 600, DEFAULT_REST.heavy),
    main: whole(s.main, 0, 600, DEFAULT_REST.main),
    accessory: whole(s.accessory, 0, 600, DEFAULT_REST.accessory),
  }
}

export function warmupPlan(stored: unknown): WarmupPlan {
  const s = (stored ?? {}) as { barReps?: unknown; steps?: unknown }
  const steps = Array.isArray(s.steps) ? s.steps : DEFAULT_WARMUPS.steps
  return {
    barReps: whole(s.barReps, 0, 30, DEFAULT_WARMUPS.barReps),
    steps: steps
      .slice(0, MAX_WARMUP_STEPS)
      .map((x: { pct?: unknown; reps?: unknown } | null) => ({ pct: whole(x?.pct, 5, 90, 50), reps: whole(x?.reps, 1, 20, 5) }))
      .sort((a, b) => a.pct - b.pct),
  }
}
