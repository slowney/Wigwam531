// Turns a program plus the current TMs into every prescribed set. Nothing
// here is ever saved: the plan is recalculated each time it's shown, which
// is what lets an edit to the program or a TM land mid-week.
import { DEFAULT_WARMUPS, type WarmupPlan } from './defaults.ts'
import { DELOAD_ACCESSORY_SETS, deloadSets, type DeloadStyle } from './deload.ts'
import type { MaxOutRole } from './maxout.ts'
import { slotTmId, type AccessorySlot, type MainSlot, type Program, type ProgramDay, type Tier } from './program.ts'
import type { DoubleProgression } from './progression.ts'
import {
  TM_TEST_SETS,
  buildName,
  rangeSchemeId,
  waveName,
  waveSets,
  type PercentScheme,
  type PercentSet,
  type RangeScheme,
  type SchemeLookup,
} from './schemes.ts'
import { DEFAULT_ROUNDING, percentOf, type Rounding } from './weights.ts'

export type WeekType = 'normal' | 'deload' | 'tmTest'

export interface PlannedSet {
  /** Undefined only for a rep-range slot with no history yet: the lifter picks. */
  weight?: number
  reps: number
  /** Top of the range, for double-progression sets. */
  repsMax?: number
  pct?: number
  amrap: boolean
  progression: boolean
  tmTest: boolean
  /** The gym's plates can't make this weight on this bar. */
  unloadable?: boolean
  /** Left out today. It doesn't count toward the day, and nothing is logged for it. */
  skipped?: boolean
  /** Part of a 1RM day: the build-up, or one of the attempts. */
  maxOut?: MaxOutRole
}

export interface PlannedSlot {
  slotId: string
  exerciseId: string
  role: 'main' | 'accessory'
  /** Main lifts only. */
  tier?: Tier
  schemeId: string
  kind: 'percent' | 'range'
  tmExerciseId?: string
  tm?: number
  /** A percentage slot whose TM hasn't been entered yet. */
  missingTm: boolean
  warmups: PlannedSet[]
  sets: PlannedSet[]
  /** How today's weight came from last time's: rep-range work, or a T2 past its share of the TM. Set by `planEntry`. */
  carried?: DoubleProgression
  /** A wave scheme's week, as in "3s week". */
  wave?: string
  /** A 1RM day today: the target its sets are worked out from, and the lifter's goal if they set one. */
  maxOut?: { target: number; goal?: number; best?: number }
}

export interface PlannedDay {
  dayId: string
  name: string
  mains: PlannedSlot[]
  accessories: AccessorySlot[]
}

export interface PlanContext {
  weekType: WeekType
  /** A 5/3/1 deload week's chosen style (see deload.ts). Undefined: the plain deload. */
  deloadStyle?: DeloadStyle
  /** By exercise id. */
  tms: Readonly<Record<string, number>>
  /** Current double-progression weight, by exercise id. */
  workingWeights?: Readonly<Record<string, number>>
  /** Where this week falls in a wave (see `waveIndex`). Schemes without waves ignore it. */
  waveIndex?: number
  /** Earlier normal weeks each lift has run each scheme, keyed by `weeksRunKey` (see `weeksRun`). */
  weeksRun?: Readonly<Record<string, number>>
  schemes: SchemeLookup
  rounding?: Rounding
  /** The warm-ups set in Settings, for lifts that get a full one. */
  warmups?: WarmupPlan
  /** Bar weight for an exercise. Undefined for anything not on a bar. */
  barFor?: (exerciseId: string) => number | undefined
  /** Whether the gym's plates can make this weight on this exercise's bar. */
  canLoad?: (exerciseId: string, weight: number) => boolean
}

/** A warm-up this close to the first working set is just a working set. */
const WARMUP_GAP = 10

export function warmupSets(
  tm: number,
  firstWorking: number,
  bar: number | undefined,
  rounding: Rounding = DEFAULT_ROUNDING,
  plan: WarmupPlan = DEFAULT_WARMUPS,
): PlannedSet[] {
  return climb(barSet(bar, firstWorking, plan), plan.steps, tm, firstWorking, bar, rounding)
}

/** The empty bar, if the first working set is heavier than it. */
export function barSet(bar: number | undefined, firstWorking: number, plan: WarmupPlan = DEFAULT_WARMUPS): PlannedSet[] {
  return bar !== undefined && firstWorking > bar && plan.barReps > 0 ? [warmup(bar, plan.barReps)] : []
}

/** A scheme's own ramp (see PercentScheme.ramp): no empty-bar set, just its steps. */
function rampSets(
  ramp: ReadonlyArray<PercentSet>,
  tm: number,
  firstWorking: number,
  bar: number | undefined,
  rounding: Rounding = DEFAULT_ROUNDING,
): PlannedSet[] {
  return climb([], ramp, tm, firstWorking, bar, rounding)
}

function climb(
  out: PlannedSet[],
  steps: ReadonlyArray<{ pct: number; reps: number }>,
  tm: number,
  firstWorking: number,
  bar: number | undefined,
  rounding: Rounding,
): PlannedSet[] {
  for (const w of steps) {
    const weight = percentOf(tm, w.pct, rounding)
    if (weight <= (bar ?? 0)) continue
    if (weight > firstWorking - WARMUP_GAP) continue
    if (out.some((s) => s.weight === weight)) continue
    out.push(warmup(weight, w.reps, w.pct))
  }
  return out
}

function warmup(weight: number, reps: number, pct?: number): PlannedSet {
  return { weight, reps, pct, amrap: false, progression: false, tmTest: false }
}

export const weeksRunKey = (schemeId: string, exerciseId: string) => `${schemeId}:${exerciseId}`

function percentSetsFor(
  scheme: PercentScheme,
  weekType: WeekType,
  waveIndex: number,
  weeksRun: number,
  deloadStyle?: DeloadStyle,
): PercentSet[] {
  if (weekType === 'deload') return deloadSets(deloadStyle)
  if (weekType === 'tmTest') {
    // Only the slot that drives a TM tests it. Everything else rides along
    // as deload work, so a TM-test week is light across the board.
    return scheme.sets.some((s) => s.progression) || scheme.cycle ? TM_TEST_SETS : deloadSets(undefined)
  }
  return waveSets(scheme, waveIndex, weeksRun)
}

/**
 * Where a week falls in a wave (0 for the first week): normal weeks since
 * the last deload or TM test. Those weeks don't count, so every cycle
 * after one starts again from its first week. A week set by hand (`wave`,
 * to line up with a training partner) counts on from there instead.
 * Pass only weeks that count: not ones that were restarted.
 */
export function waveIndex(
  weeks: ReadonlyArray<{ number: number; type: WeekType; wave?: number }>,
  number: number,
): number {
  const own = weeks.find((w) => w.number === number)
  if (own?.wave !== undefined) return own.wave
  let count = 0
  for (const w of [...weeks].filter((x) => x.number < number).sort((a, b) => b.number - a.number)) {
    if (w.type !== 'normal') break
    if (w.wave !== undefined) return w.wave + count + 1
    count++
  }
  return count
}

/**
 * The weeks of a program's 5/3/1 cycle by name ("5s week", "3s week",
 * "5/3/1 week"), from its first wave scheme that runs a cycle. Empty for a
 * program without one.
 */
export function cycleWeeks(program: Program, schemes: SchemeLookup): string[] {
  for (const slot of program.days.flatMap((d) => d.mains)) {
    const scheme = schemes(slot.schemeId)
    if (scheme?.kind === 'percent' && scheme.cycle && scheme.waves?.length) {
      return scheme.waves.map((_, i) => waveName(scheme, i)!)
    }
  }
  return []
}

function rangeSets(scheme: RangeScheme, weight: number | undefined, weekType: WeekType, count: number): PlannedSet[] {
  const deload = weekType === 'deload'
  const [low, high] = scheme.reps
  return Array.from({ length: count }, () => ({
    weight,
    reps: low,
    // "5 x 10" is a range of one; showing it as 10-10 would only confuse.
    repsMax: deload || high === low ? undefined : high,
    amrap: false,
    progression: false,
    tmTest: false,
  }))
}

export function flagUnloadable(exerciseId: string, set: PlannedSet, ctx: PlanContext): PlannedSet {
  if (set.weight === undefined || !ctx.canLoad || ctx.canLoad(exerciseId, set.weight)) return set
  return { ...set, unloadable: true }
}

export function planSlot(slot: MainSlot, ctx: PlanContext): PlannedSlot {
  const scheme = ctx.schemes(slot.schemeId)
  if (!scheme) throw new Error(`Unknown scheme "${slot.schemeId}" in slot ${slot.id}`)
  const base = {
    slotId: slot.id,
    exerciseId: slot.exerciseId,
    role: 'main' as const,
    tier: slot.tier,
    schemeId: scheme.id,
    kind: scheme.kind,
  }

  if (scheme.kind === 'range') {
    // A plain deload keeps the weight and halves the work; a styled one
    // (5/3/1) lightens the weight (see planEntry) and keeps two sets.
    const count =
      ctx.weekType !== 'deload'
        ? scheme.sets
        : ctx.deloadStyle
          ? Math.min(scheme.sets, DELOAD_ACCESSORY_SETS)
          : Math.ceil(scheme.sets / 2)
    const sets = rangeSets(scheme, ctx.workingWeights?.[slot.exerciseId], ctx.weekType, count)
    return {
      ...base,
      missingTm: false,
      warmups: [],
      sets: sets.map((s) => flagUnloadable(slot.exerciseId, s, ctx)),
    }
  }

  const tmExerciseId = slotTmId(slot)
  const tm = ctx.tms[tmExerciseId]
  if (tm === undefined) return { ...base, tmExerciseId, missingTm: true, warmups: [], sets: [] }

  const rounding = ctx.rounding ?? DEFAULT_ROUNDING
  const bar = ctx.barFor?.(slot.exerciseId)
  const weeksRun = ctx.weeksRun?.[weeksRunKey(scheme.id, slot.exerciseId)] ?? 0
  const sets = percentSetsFor(scheme, ctx.weekType, ctx.waveIndex ?? 0, weeksRun, ctx.deloadStyle).map((s) =>
    flagUnloadable(
      slot.exerciseId,
      {
        // Light percentages of a light TM can land under the empty bar.
        weight: Math.max(percentOf(tm, s.pct, rounding), bar ?? 0),
        reps: s.reps,
        ...(s.repsMax !== undefined ? { repsMax: s.repsMax } : {}),
        pct: s.pct,
        amrap: s.amrap ?? false,
        progression: s.progression ?? false,
        tmTest: s.tmTest ?? false,
      },
      ctx,
    ),
  )
  const first = sets[0]?.weight
  // Deload and TM-test sets are light already; a ramp would be dropped or pointless.
  const ramp = ctx.weekType === 'normal' ? scheme.ramp : undefined
  const warmups =
    first === undefined
      ? []
      : slot.warmups
        ? warmupSets(tm, first, bar, rounding, ctx.warmups)
        : ramp?.length
          ? rampSets(ramp, tm, first, bar, rounding)
          : []
  const wave =
    ctx.weekType === 'normal' ? (waveName(scheme, ctx.waveIndex ?? 0) ?? buildName(scheme, weeksRun)) : undefined
  return { ...base, tmExerciseId, tm, missingTm: false, warmups, sets, ...(wave ? { wave } : {}) }
}

/** An accessory picked for today. */
export interface AccessoryPick {
  id: string
  exerciseId: string
  sets: number
  reps: [number, number]
  /** Put in when the workout started, from one of the day's pinned slots. Doesn't fill an open slot. */
  pinned?: boolean
  /** What it was before it was swapped for today, which is what the people training along still know it as. */
  swappedFrom?: string
  /** Its sets and reps were changed by hand today. */
  sized?: {
    at: number
    /** Who changed them, if it was someone training along. */
    by?: string
    /** For this person alone, so it isn't passed on, and nobody else's change touches it. */
    own?: true
  }
}

/**
 * Accessories run like the heavy row: no TM, just a working weight carried
 * over from last time by double progression.
 */
export function planAccessory(pick: AccessoryPick, ctx: PlanContext): PlannedSlot {
  const scheme: RangeScheme = {
    kind: 'range',
    id: rangeSchemeId(pick.sets, pick.reps),
    name: '',
    sets: pick.sets,
    reps: pick.reps,
  }
  // A styled deload's picks start at two sets already, and keep whatever
  // they're changed to; a plain deload halves them.
  const count = ctx.weekType === 'deload' && !ctx.deloadStyle ? Math.ceil(pick.sets / 2) : pick.sets
  const sets = rangeSets(scheme, ctx.workingWeights?.[pick.exerciseId], ctx.weekType, count)
  return {
    slotId: pick.id,
    exerciseId: pick.exerciseId,
    role: 'accessory',
    schemeId: scheme.id,
    kind: 'range',
    missingTm: false,
    warmups: [],
    sets: sets.map((s) => flagUnloadable(pick.exerciseId, s, ctx)),
  }
}

export function planDay(day: ProgramDay, ctx: PlanContext): PlannedDay {
  return {
    dayId: day.id,
    name: day.name,
    mains: day.mains.map((slot) => planSlot(slot, ctx)),
    accessories: day.accessories,
  }
}

export function planWeek(program: Program, ctx: PlanContext): PlannedDay[] {
  return program.days.map((day) => planDay(day, ctx))
}
