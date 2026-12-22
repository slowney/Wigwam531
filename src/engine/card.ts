// What someone's group sees of them. Each phone works out its own person's
// card from their training and shares only that, so the training itself never
// leaves their account. What's allowed on it is the table under "Who sees what"
// in docs/SYNC.md: never a bodyweight, a note, a goal or a missed set.
import { bests, e1rmSeries, outsideWeeks, type MetricSet } from './metrics.ts'
import { isFinished, liveWeeks } from './week.ts'

/**
 * Goes up when the way a card is worked out changes. Someone's two phones can be
 * on different versions, and without this they'd keep putting theirs back.
 */
export const CARD_VERSION = 1

export interface CardLift {
  exerciseId: string
  /** For a lift that isn't built in, since nobody else has it. */
  name?: string
  tm?: number
  /** The best of the last week it was trained, as on their own Progress. */
  e1rm?: number
  /** The best ever, and the set it came from. */
  best?: { e1rm: number; weight: number; reps: number; at: number }
}

export interface Card {
  version: number
  profileId: string
  name: string
  color: string
  /** What their program is called. */
  program?: string
  /** They follow the group's. */
  follows?: true
  /** Weeks finished. */
  weeks: number
  /** The lifts they have a TM for, in their program's order. */
  lifts: CardLift[]
}

export function makeCard(input: {
  profile: { id: string; name: string; color: string }
  program?: string
  follows: boolean
  /** In the order to show them. */
  lifts: ReadonlyArray<string>
  tms: Readonly<Record<string, number>>
  sets: ReadonlyArray<MetricSet & { weekId?: string }>
  weeks: ReadonlyArray<{ endedAt?: number; completedAt?: number; restartedAt?: number }>
  /** Light on purpose, so left out. */
  deloads: ReadonlySet<string>
  /** A name to send along, for lifts other phones won't know. */
  nameOf: (exerciseId: string) => string | undefined
}): Card {
  const sets = outsideWeeks(input.sets, input.deloads)
  return {
    version: CARD_VERSION,
    profileId: input.profile.id,
    name: input.profile.name,
    color: input.profile.color,
    ...(input.program ? { program: input.program } : {}),
    ...(input.follows ? { follows: true as const } : {}),
    weeks: liveWeeks(input.weeks).filter(isFinished).length,
    lifts: input.lifts.flatMap((exerciseId) => {
      const tm = input.tms[exerciseId]
      if (tm === undefined) return []
      const name = input.nameOf(exerciseId)
      const latest = e1rmSeries(sets, exerciseId, 'week').at(-1)
      const best = bests(sets, exerciseId).e1rm
      return [
        {
          exerciseId,
          ...(name ? { name } : {}),
          tm,
          ...(latest ? { e1rm: Math.round(latest.e1rm) } : {}),
          ...(best ? { best: { e1rm: Math.round(best.e1rm), weight: best.weight, reps: best.reps, at: best.at } } : {}),
        },
      ]
    }),
  }
}
