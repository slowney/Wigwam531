import { useMemo } from 'react'
import type { EntryRow, SessionRow } from '../../db/db.ts'
import type { Defaults } from '../../db/defaults.ts'
import { loadPast, loadWorkout } from '../../db/workout.ts'
import { fullPace, paceFrom } from '../../engine/time.ts'
import type { Gym } from '../../engine/types.ts'
import { personOf, viewOf, type View } from './view.ts'
import { useLive } from '../hooks.ts'

export interface LoadedWorkout {
  session?: SessionRow
  plan?: EntryRow
  gym: Gym
  defaults: Defaults
  views: View[]
}

/** The workout in progress, or a day planned ahead, kept up to date. Undefined while it loads. */
export function useWorkout(planId?: string): LoadedWorkout | undefined {
  const workout = useLive(() => loadWorkout(planId), [planId])
  const sessionId = workout?.session?.id ?? (workout?.plan ? '' : undefined)
  // On its own, so a logged set doesn't load everyone's history again.
  const past = useLive(async () => (sessionId === undefined ? undefined : loadPast(sessionId)), [sessionId])
  // From past workouts only, so it isn't worked out again with every set.
  const paces = useMemo(() => new Map([...(past?.sets ?? [])].map(([id, sets]) => [id, paceFrom(sets)])), [past])
  return useMemo(() => {
    if (!workout) return undefined
    const { session, plan, gym, defaults, people } = workout
    if (sessionId === undefined) return { gym, defaults, views: [] }
    // The last answer hangs around until the next one's ready: not if it's for another workout.
    if (past?.sessionId !== sessionId) return undefined
    // Restrictions expire by the clock; checking when the data changes is often enough.
    const now = Date.now()
    return {
      session,
      plan,
      gym,
      defaults,
      views: people.map((p) =>
        viewOf(personOf(p, past), gym, now, defaults.warmups, fullPace(paces.get(p.profile.id) ?? {}, defaults.rest)),
      ),
    }
  }, [workout, past, paces, sessionId])
}
