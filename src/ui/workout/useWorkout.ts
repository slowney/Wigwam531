import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import type { EntryRow, SessionRow } from '../../db/db.ts'
import { loadPast, loadWorkout } from '../../db/workout.ts'
import type { Gym } from '../../engine/types.ts'
import { personOf, viewOf, type View } from './view.ts'

export interface LoadedWorkout {
  session?: SessionRow
  plan?: EntryRow
  gym: Gym
  views: View[]
}

/** The workout in progress, or a day planned ahead, kept up to date. Undefined while it loads. */
export function useWorkout(planId?: string): LoadedWorkout | undefined {
  const workout = useLiveQuery(() => loadWorkout(planId), [planId])
  const sessionId = workout?.session?.id ?? (workout?.plan ? '' : undefined)
  // On its own, so a logged set doesn't load everyone's history again.
  const past = useLiveQuery(async () => (sessionId === undefined ? undefined : loadPast(sessionId)), [sessionId])
  return useMemo(() => {
    if (!workout) return undefined
    const { session, plan, gym, people } = workout
    if (sessionId === undefined) return { gym, views: [] }
    // The last answer hangs around until the next one's ready: not if it's for another workout.
    if (past?.sessionId !== sessionId) return undefined
    // Restrictions expire by the clock; checking when the data changes is often enough.
    const now = Date.now()
    return { session, plan, gym, views: people.map((p) => viewOf(personOf(p, past), gym, now)) }
  }, [workout, past, sessionId])
}
