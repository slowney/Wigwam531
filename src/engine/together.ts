// Training together, each on their own phone. Nobody's workout is shared: each
// phone tells the others what its own person is up to right now, worked out
// from their screen, and only ever writes that one row. So two phones can't
// disagree about a set, and it doesn't matter whether they run the same
// program, or the same version of the app.
import type { DayPlan } from './follow.ts'
import type { AccessoryPick } from './plan.ts'
import type { Exercise } from './types.ts'

/** Goes up when older phones could no longer make sense of it. */
export const TOGETHER_VERSION = 1

/** Someone who stopped without finishing isn't training any more. */
export const STALE_MS = 3 * 3_600_000

export interface NowSet {
  /** Undefined while there's nothing to go by yet. */
  weight?: number
  reps: number
  repsMax?: number
  amrap?: true
  skipped?: true
  /** What they did, once they have. */
  done?: { weight: number; reps: number }
}

export interface NowLift {
  slotId: string
  exerciseId: string
  role: 'main' | 'accessory'
  sets: NowSet[]
}

export interface NowPick {
  /** The same on every phone it goes to, so it's only ever taken once. */
  id: string
  exerciseId: string
  sets: number
  reps: [number, number]
  /** Meant for everyone training with them, not only for themselves. */
  shared?: true
}

/** An accessory whose sets and reps someone changed today, for everyone training with them. */
export interface NowSize {
  /** The pick on their phone. */
  id: string
  /** What it was before they swapped it for something they'd rather do, if they did. */
  exerciseId: string
  sets: number
  reps: [number, number]
  /** The reps are seconds. */
  seconds?: true
  at: number
}

/** What someone is training right now, as the others see it. */
export interface NowTraining {
  version: number
  profileId: string
  name: string
  color: string
  /** Their own workout. */
  workout: string
  /** The one they joined, if they did. */
  joined?: string
  startedAt: number
  dayId: string
  /** "Day 2: Squat/Sumo". */
  day: string
  /** The day itself, for anyone who'd rather do that than one of their own. Older apps don't send it. */
  plan?: DayPlan
  /** A workout on top of their program, so its exercises are for them alone. */
  extra?: true
  /** The accessories they chose today. The ones that come with the day aren't in it. */
  picks: NowPick[]
  /** The ones whose sets and reps they changed, those that come with the day included. */
  sizes?: NowSize[]
  supersets: string[][]
  /** Their own exercises, for phones that have never heard of them. */
  exercises: Exercise[]

  // The rest is only there while someone trains with them.
  lifts?: NowLift[]
  next?: { slotId: string; index: number }
  rest?: { endsAt: number; seconds: number }
  /** When they last logged a set. */
  lastAt?: number
  /** When they last logged one on a main lift: whose turn it is goes by that. */
  barAt?: number
  /** They're done, and others in it aren't. */
  finishedAt?: number
}

type Linked = Pick<NowTraining, 'workout' | 'joined'>

/**
 * Everyone in the same workout as this one, itself left out. Being in one
 * together is a chain of who joined whom, whichever way round: two people can
 * tap at the same moment, and whoever started it can leave first.
 */
export function trainingWith<T extends Linked>(mine: Linked, others: ReadonlyArray<T>): T[] {
  const linked = new Set([mine.workout, ...(mine.joined ? [mine.joined] : [])])
  const left = others.filter((o) => o.workout !== mine.workout)
  const found: T[] = []
  for (;;) {
    const i = left.findIndex((o) => linked.has(o.workout) || (o.joined !== undefined && linked.has(o.joined)))
    if (i < 0) return found
    const [next] = left.splice(i, 1)
    found.push(next!)
    linked.add(next!.workout)
    if (next!.joined) linked.add(next!.joined)
  }
}

/** What to link to when joining someone: what they joined, so the chain holds when they leave. */
export const workoutToJoin = (other: Linked): string => other.joined ?? other.workout

/** What an accessory is to the people training along, whatever this person does for it. */
export const knownAs = (pick: Pick<AccessoryPick, 'exerciseId' | 'swappedFrom'>): string => pick.swappedFrom ?? pick.exerciseId

/**
 * The latest change the others made to the sets and reps of one of someone's
 * accessories, if it's news. It's the same accessory if one phone got it from
 * the other, or if it started out as the same exercise: two people often have
 * it from their program, or picked it themselves. What each does for it now
 * makes no difference.
 */
export function newSize<T extends NowSize>(pick: AccessoryPick, sizes: ReadonlyArray<T>, since = 0): T | undefined {
  if (pick.sized?.own) return undefined
  const after = Math.max(since, pick.sized?.at ?? 0)
  return sizes
    .filter((s) => s.at > after && (s.id === pick.id || s.exerciseId === knownAs(pick)))
    .reduce<T | undefined>((a, b) => (a && a.at >= b.at ? a : b), undefined)
}

/** In the order they started, which is the order they lift in. */
const inOrder = <T extends Pick<NowTraining, 'startedAt' | 'workout'>>(people: ReadonlyArray<T>): T[] =>
  [...people].sort((a, b) => a.startedAt - b.startedAt || (a.workout < b.workout ? -1 : 1))

const onMain = (p: NowTraining) => p.finishedAt === undefined && p.lifts?.find((l) => l.slotId === p.next?.slotId)?.role === 'main'

/**
 * Who has the bar next: whoever comes after the last person to lift, among the
 * ones still on their main lifts. Undefined when fewer than two are, since
 * then there's nobody to take turns with.
 */
export function whoseTurn<T extends NowTraining>(people: ReadonlyArray<T>): T | undefined {
  const order = inOrder(people)
  const lifting = order.filter(onMain)
  if (lifting.length < 2) return undefined
  const last = order.reduce<T | undefined>((a, b) => (b.barAt !== undefined && (a?.barAt ?? 0) < b.barAt ? b : a), undefined)
  const from = last ? order.indexOf(last) + 1 : 0
  return [...order.slice(from), ...order.slice(0, from)].find(onMain)
}

/** How far along someone is. Sets left out don't count. */
export function progressOf(person: Pick<NowTraining, 'lifts'>): { done: number; total: number } {
  const sets = (person.lifts ?? []).flatMap((l) => l.sets).filter((s) => !s.skipped || s.done)
  return { done: sets.filter((s) => s.done).length, total: sets.length }
}
