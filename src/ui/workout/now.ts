import { findExercise } from '../../data/exercises.ts'
import type { SessionRow } from '../../db/db.ts'
import type { DayPlan } from '../../engine/follow.ts'
import { knownAs, TOGETHER_VERSION, type NowSet, type NowSize, type NowTraining } from '../../engine/together.ts'
import { waveIndex, weeksRunKey } from '../../engine/plan.ts'
import { exercisesIn } from '../../engine/program.ts'
import type { Scheme } from '../../engine/schemes.ts'
import { normalWeekIds, weeksRun } from '../../engine/session.ts'
import type { Exercise } from '../../engine/types.ts'
import { liveWeeks } from '../../engine/week.ts'
import { dayOf, readyWeight, schemesOf, setsOf, type View } from './view.ts'

/**
 * What someone's workout looks like to the people training with them: their
 * lifts and sets as they stand, and nothing else. Not their notes, how hard a
 * set felt, their TMs or anything from another day. The day itself goes along,
 * so that they can do it too: its percentages, but not what they're of.
 */
export function nowOf(view: View, session: SessionRow): NowTraining {
  const { entry, profile } = view.person
  const offered = new Set(entry.offered)
  // A swap is theirs alone: what they picked for everyone stays what it was.
  const picks = entry.accessories.filter((a) => !a.pinned).map((a) => (offered.has(a.id) ? { ...a, exerciseId: knownAs(a) } : a))
  // Only what they changed themselves: the others have the rest from whoever did.
  const sizes = entry.accessories.flatMap((a): NowSize[] =>
    a.sized && !a.sized.own && !a.sized.by
      ? [
          {
            id: a.id,
            exerciseId: knownAs(a),
            sets: a.sets,
            reps: [a.reps[0], a.reps[1]],
            ...(findExercise(a.exerciseId)?.unit === 'seconds' ? { seconds: true as const } : {}),
            at: a.sized.at,
          },
        ]
      : [],
  )
  const working = view.logged.filter((s) => !s.warmup)
  const mains = new Set(view.slots.filter((s) => s.role === 'main').map((s) => s.slotId))
  const latest = (sets: typeof working) => (sets.length ? Math.max(...sets.map((s) => s.at)) : undefined)
  const [lastAt, barAt] = [latest(working), latest(working.filter((s) => mains.has(s.slotId)))]
  const plan = planOf(view)
  const inPlan = plan ? exercisesIn({ days: [plan.day] }) : []
  const own = new Set([...inPlan, ...view.slots.map((s) => s.exerciseId), ...picks.map((p) => p.exerciseId)].filter((id) => id.startsWith('custom-')))
  return {
    version: TOGETHER_VERSION,
    profileId: profile.id,
    name: profile.name,
    color: profile.color,
    workout: session.id,
    ...(session.joined ? { joined: session.joined } : {}),
    startedAt: session.startedAt,
    dayId: entry.dayId,
    day: view.dayName,
    ...(plan ? { plan } : {}),
    ...(view.extra ? { extra: true as const } : {}),
    picks: picks.map((a) => ({
      id: a.id,
      exerciseId: a.exerciseId,
      sets: a.sets,
      reps: [a.reps[0], a.reps[1]],
      ...(offered.has(a.id) ? { shared: true as const } : {}),
    })),
    ...(sizes.length > 0 ? { sizes } : {}),
    supersets: entry.supersets ?? [],
    exercises: [...own].flatMap((id) => findExercise(id) ?? []).map(bare),
    lifts: view.slots.map((slot) => {
      const done = setsOf(view, slot.slotId)
      return {
        slotId: slot.slotId,
        exerciseId: slot.exerciseId,
        role: slot.role,
        sets: slot.sets.map((planned, index): NowSet => {
          const logged = done.find((s) => s.index === index)
          // What they're about to lift, with today's changes to it.
          const weight = readyWeight(view, slot, index)
          return {
            ...(weight !== undefined ? { weight } : {}),
            reps: planned.reps,
            ...(planned.repsMax !== undefined ? { repsMax: planned.repsMax } : {}),
            ...(planned.amrap ? { amrap: true as const } : {}),
            ...(planned.skipped ? { skipped: true as const } : {}),
            ...(logged ? { done: { weight: logged.weight, reps: logged.reps } } : {}),
          }
        }),
      }
    }),
    ...(view.next ? { next: { slotId: view.next.slotId, index: view.next.index } } : {}),
    ...(entry.restEndsAt !== undefined ? { rest: { endsAt: entry.restEndsAt, seconds: entry.restSeconds ?? 0 } } : {}),
    ...(lastAt !== undefined ? { lastAt } : {}),
    ...(barAt !== undefined ? { barAt } : {}),
  }
}

/** The day they're doing, for anyone who'd like to do it too. Someone who's following one already passes that on. */
function planOf(view: View): DayPlan | undefined {
  const { entry, profile, week, weeks, history } = view.person
  if (entry.follow) return entry.follow.plan
  const day = dayOf(view.person)
  if (view.extra || !day) return undefined
  const { groups: _, ...rest } = day
  const counted = liveWeeks(weeks)
  const run = weeksRun(history, normalWeekIds(counted), week?.id)
  const keys = day.mains.map((m) => weeksRunKey(m.schemeId, m.exerciseId)).filter((key) => run[key] !== undefined)
  const plan: DayPlan = {
    of: { profileId: profile.id, name: profile.name },
    day: rest,
    schemes: [...new Set(day.mains.map((m) => m.schemeId))].flatMap((id) => schemesOf(view.person)(id) ?? []).map(bare),
    weekType: week?.type ?? 'normal',
    ...(week?.type === 'deload' && week.deload ? { deloadStyle: week.deload.style } : {}),
    waveIndex: week ? waveIndex(counted, week.number) : 0,
    weeksRun: Object.fromEntries(keys.map((key) => [key, run[key]!])),
  }
  return plan
}

/**
 * The part the group gets while nobody trains with them: that they're at it,
 * and what someone who joins needs. It hardly ever changes, so training alone
 * doesn't send anything extra with each set.
 */
export function onlyStarted(now: NowTraining): NowTraining {
  const { lifts: _, next: __, rest: ___, lastAt: ____, barAt: _____, ...started } = now
  return started
}

/** An exercise or a scheme as it is, without what the library keeps about it. */
function bare<T extends Exercise | Scheme>(made: T): T {
  const { createdAt: _, owner: __, realmId: ___, ...rest } = made as T & { createdAt?: number; owner?: string; realmId?: string }
  return rest as unknown as T
}

/** An exercise in someone else's workout, which may be one of their own. */
export const theirExercise = (person: NowTraining, id: string): Exercise | undefined =>
  findExercise(id) ?? person.exercises.find((e) => e.id === id)
