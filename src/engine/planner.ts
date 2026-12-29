// One person's plan for a day, from their own records. Every screen that
// shows a day's sets goes through here: when each gathered the inputs itself,
// one it forgot meant different weights on different screens.
import type { WarmupPlan } from './defaults.ts'
import type { DeloadChoice } from './deload.ts'
import type { Follow } from './follow.ts'
import type { MaxOut } from './maxout.ts'
import { waveIndex, type AccessoryPick, type PlannedDay, type PlannedSlot, type WeekType } from './plan.ts'
import type { Program } from './program.ts'
import type { SchemeLookup } from './schemes.ts'
import { deloadWeekIds, normalWeekIds, planEntry, type HistorySet, type Lighter, type Swaps } from './session.ts'
import type { ExerciseLookup, Gym } from './types.ts'
import { liveWeeks } from './week.ts'

interface PlannerWeek {
  id: string
  number: number
  type: WeekType
  wave?: number
  deload?: DeloadChoice
  restartedAt?: number
}

interface PlanSource {
  /** As it runs this week: a 5/3/1 deload's folded days (see `weekProgram`). */
  program: Program
  /** The week the day belongs to. Missing before the first workout. */
  week?: PlannerWeek
  /** Every week of theirs, restarted ones too. */
  weeks: ReadonlyArray<PlannerWeek>
  tms: Readonly<Record<string, number>>
  history: ReadonlyArray<HistorySet>
  gym: Gym
  /** From Settings; left out, the app's own. */
  warmups?: WarmupPlan
  lookup: ExerciseLookup
  schemes: SchemeLookup
}

/** What was chosen for one workout: a workout entry is one of these as it is. */
interface DayChoices {
  sessionId: string
  swaps: Swaps
  accessories: ReadonlyArray<AccessoryPick>
  skips?: Readonly<Record<string, readonly number[]>>
  maxOut?: Readonly<Record<string, MaxOut>>
  lighter?: Readonly<Record<string, Lighter>>
  /** Someone else's day. */
  follow?: Follow
}

/** A day's sets. Without `today`, the day as the program has it, with nothing chosen yet. */
export function planFor(
  source: PlanSource,
  dayId: string,
  today?: DayChoices,
): { day: PlannedDay; slots: PlannedSlot[] } | undefined {
  const { program, week, weeks, tms, history, gym, warmups, lookup, schemes } = source
  // A restarted week doesn't count toward a place in the cycle or a build-up.
  const counted = liveWeeks(weeks)
  return planEntry({
    program,
    dayId,
    swaps: today?.swaps ?? {},
    accessories: today?.accessories ?? [],
    skips: today?.skips,
    maxOut: today?.maxOut,
    lighter: today?.lighter,
    follow: today?.follow,
    weekType: week?.type ?? 'normal',
    ...(week?.type === 'deload' && week.deload ? { deloadStyle: week.deload.style } : {}),
    // Its light sets still never carry over, though, so this takes every week.
    deloadWeeks: deloadWeekIds(weeks),
    waveIndex: week ? waveIndex(counted, week.number) : 0,
    normalWeeks: normalWeekIds(counted),
    weekId: week?.id,
    tms,
    history,
    sessionId: today?.sessionId ?? '',
    gym,
    warmups,
    lookup,
    schemes,
  })
}
