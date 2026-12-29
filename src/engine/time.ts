// How long a workout has left, from the lifter's own pace, and how to make it
// fit when there isn't that long.
import type { RestTimes } from './defaults.ts'
import type { PlannedSlot } from './plan.ts'
import { backToBack, restKind, setOrder, supersetOf, type SetRef, type Supersets } from './session.ts'
import { type SchemeLookup } from './schemes.ts'
import type { ExerciseLookup, Muscle } from './types.ts'
import { drivesTm } from './maxout.ts'

/** Seconds from one set being logged to the next, by what comes between them. */
export interface Pace extends RestTimes {
  /** On to another main lift: changing the bar and warming up. */
  change: number
}

/** Doing the set itself, on top of the rest, until there's a pace to go by. */
const LIFTING = 40
/** Straight on to a superset partner. */
const STRAIGHT_ON = 60
/** Changing the bar and warming up, without a pace to go by. */
const CHANGE = 360

/** Gaps outside these aren't rest: sets logged together afterwards, or a phone call. */
const SHORTEST_GAP = 20
const LONGEST_GAP = 15 * 60
/** Fewer than this and the usual rest is the better guess. */
const ENOUGH = 5
/** Pace changes, so only the latest workouts count. */
const WORKOUTS = 12

interface TimedSet {
  sessionId: string
  slotId: string
  role: 'main' | 'accessory'
  warmup: boolean
  reps: number
  prescribedReps?: number
  pct?: number
  amrap?: boolean
  tmTest?: boolean
  at: number
}

const median = (list: number[]): number => {
  const sorted = [...list].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * This person's own pace: the middle of the gaps between their sets lately.
 * The middle one, not the average, so one long chat doesn't count.
 */
export function paceFrom(history: ReadonlyArray<TimedSet>): Partial<Pace> {
  const sessions = new Map<string, TimedSet[]>()
  for (const s of history) {
    if (s.warmup) continue
    const list = sessions.get(s.sessionId)
    if (list) list.push(s)
    else sessions.set(s.sessionId, [s])
  }
  const gaps: Record<keyof Pace, number[]> = { heavy: [], main: [], accessory: [], change: [] }
  const latest = [...sessions.values()]
    .map((sets) => sets.sort((a, b) => a.at - b.at))
    .sort((a, b) => b[0]!.at - a[0]!.at)
    .slice(0, WORKOUTS)
  for (const sets of latest) {
    for (let i = 1; i < sets.length; i++) {
      const [before, set] = [sets[i - 1]!, sets[i]!]
      const gap = (set.at - before.at) / 1000
      if (gap < SHORTEST_GAP || gap > LONGEST_GAP) continue
      if (set.slotId === before.slotId) {
        // Planned reps, not the ones done: that's what the rest was set by.
        gaps[restKind({ reps: before.prescribedReps ?? before.reps, pct: before.pct }, before.role, set)].push(gap)
      } else if (set.role === 'main') gaps.change.push(gap)
    }
  }
  const pace: Partial<Pace> = {}
  for (const kind of Object.keys(gaps) as Array<keyof Pace>) if (gaps[kind].length >= ENOUGH) pace[kind] = median(gaps[kind])
  return pace
}

/** A pace for everything: the lifter's own where there is one, the usual rests where there isn't. */
export function fullPace(own: Partial<Pace>, rest: RestTimes): Pace {
  return {
    heavy: own.heavy ?? rest.heavy + LIFTING,
    main: own.main ?? rest.main + LIFTING,
    accessory: own.accessory ?? rest.accessory + LIFTING,
    change: own.change ?? CHANGE,
  }
}

interface Doing {
  slots: ReadonlyArray<PlannedSlot>
  logged: ReadonlyArray<SetRef>
  supersets?: Supersets
  pace: Pace
}

/** Seconds until the last set planned for today is done. */
export function timeLeft({ slots, logged, supersets, pace }: Doing): number {
  const bySlot = new Map(slots.map((s) => [s.slotId, s]))
  const done = new Set(logged.filter((s) => !s.warmup).map((s) => `${s.slotId}#${s.index}`))
  let seconds = 0
  // The set before this one, and what's been done by then.
  let before: { slotId: string; index: number } | undefined
  const sofar: SetRef[] = logged.filter((s) => !s.warmup).map((s) => ({ ...s }))
  const last = sofar.at(-1)
  if (last) before = last
  for (const set of setOrder(slots, supersets)) {
    const slot = bySlot.get(set.slotId)!
    if (done.has(`${set.slotId}#${set.index}`) || slot.sets[set.index]!.skipped) continue
    const from = before && bySlot.get(before.slotId)
    const planned = before && from?.sets[before.index]
    if (slot.role === 'main' && before?.slotId !== set.slotId) seconds += pace.change
    else if (!before || !from || !planned) seconds += pace.accessory
    else if (backToBack(slots, sofar, supersets, before)) seconds += STRAIGHT_ON
    else seconds += pace[restKind(planned, from.role, before.slotId === set.slotId ? slot.sets[set.index] : undefined)]
    before = set
    sofar.push({ ...set, warmup: false })
  }
  return seconds
}

/** What shortening a workout changes. The same shapes a workout stores (see EntryRow). */
export interface Trim {
  /** Sets to leave out, by slot id. */
  skips: Record<string, number[]>
  /** Accessories to do back to back, by pick id. */
  supersets: string[][]
}

/**
 * The sets of a main lift that can go when time's short. Everything up to
 * the set that moves the TM stays, so do all three of a 5/3/1 main lift,
 * a deload's and a 1RM day's. What's left is volume: an nSuns lift's backoff
 * sets, and the T2 or BBB work.
 */
export function cuttable(slot: PlannedSlot, schemes: SchemeLookup): number[] {
  if (slot.role !== 'main' || slot.maxOut) return []
  const all = slot.sets.map((_, i) => i)
  if (!drivesTm(schemes(slot.schemeId))) return all
  const star = slot.sets.findIndex((s) => s.progression || s.tmTest)
  return star < 0 ? [] : all.filter((i) => i > star)
}

const KEEP_ACCESSORY_SETS = 2

/**
 * Makes what's left fit, changing as little as it can. Supersets come first,
 * since they cost no work at all; then accessories come down to two sets and
 * then go, last one first; then volume, a set at a time from whichever lift
 * has most of it left. It stops as soon as it fits. When nothing more can go,
 * `fits` is false and it's as short as it gets.
 */
export function fitInto(
  doing: Doing,
  seconds: number,
  lookup: ExerciseLookup,
  schemes: SchemeLookup,
  pinned: ReadonlySet<string> = new Set(),
): { trim: Trim; seconds: number; fits: boolean } {
  const trim: Trim = { skips: {}, supersets: [] }
  const done = new Set(doing.logged.filter((s) => !s.warmup).map((s) => `${s.slotId}#${s.index}`))
  const slots = doing.slots.map((s) => ({ ...s, sets: [...s.sets] }))
  const supersets = () => [...(doing.supersets ?? []), ...trim.supersets]
  const now = () => timeLeft({ ...doing, slots, supersets: supersets() })
  const fits = () => now() <= seconds
  const open = (slot: PlannedSlot) =>
    slot.sets.flatMap((s, i) => (!s.skipped && !done.has(`${slot.slotId}#${i}`) ? [i] : []))
  const started = (slot: PlannedSlot) => slot.sets.some((_, i) => done.has(`${slot.slotId}#${i}`))
  const skip = (slot: PlannedSlot, index: number) => {
    slot.sets[index] = { ...slot.sets[index]!, skipped: true }
    trim.skips[slot.slotId] = [...(trim.skips[slot.slotId] ?? []), index].sort((a, b) => a - b)
  }
  const answer = () => {
    // Nothing left of a superset partner is nothing to superset with.
    trim.supersets = trim.supersets.filter((g) => g.every((id) => open(slots.find((s) => s.slotId === id)!).length > 0))
    return { trim, seconds: now(), fits: fits() }
  }
  if (fits()) return answer()

  // 1. Pair accessories that don't work the same muscles.
  const main = (slot: PlannedSlot) =>
    Object.entries(lookup(slot.exerciseId)?.muscles ?? {}).filter(([, w]) => w === 1).map(([m]) => m as Muscle)
  const accessories = slots.filter((s) => s.role === 'accessory')
  const free = accessories.filter((s) => open(s).length > 0 && !started(s) && !supersetOf(doing.supersets, s.slotId))
  while (free.length > 1) {
    const first = free.shift()!
    const at = free.findIndex((s) => !main(s).some((m) => main(first).includes(m)))
    if (at < 0) continue
    trim.supersets.push([first.slotId, free.splice(at, 1)[0]!.slotId])
    if (fits()) return answer()
  }

  // 2. Accessories: down to two sets each, then out. A pinned one is there on purpose, so it goes last.
  const inOrder = [...accessories].reverse().sort((a, b) => Number(pinned.has(a.slotId)) - Number(pinned.has(b.slotId)))
  const planned = (slot: PlannedSlot) => slot.sets.filter((s) => !s.skipped).length
  for (;;) {
    const next = inOrder
      .filter((s) => open(s).length > 0 && planned(s) > KEEP_ACCESSORY_SETS)
      .reduce<(typeof inOrder)[number] | undefined>((a, b) => (a && planned(a) >= planned(b) ? a : b), undefined)
    if (!next) break
    skip(next, open(next).at(-1)!)
    if (fits()) return answer()
  }
  for (const slot of inOrder) {
    if (open(slot).length === 0) continue
    for (const index of open(slot).reverse()) skip(slot, index)
    if (fits()) return answer()
  }

  // 3. Volume on the main lifts, from the end, evenly.
  const volume = (slot: PlannedSlot) => {
    const can = new Set(cuttable(slot, schemes))
    return open(slot).filter((i) => can.has(i))
  }
  const mains = slots.filter((s) => s.role === 'main').reverse()
  for (;;) {
    const next = mains
      .filter((s) => volume(s).length > 0)
      .reduce<(typeof mains)[number] | undefined>((a, b) => (a && volume(a).length >= volume(b).length ? a : b), undefined)
    if (!next) break
    skip(next, volume(next).at(-1)!)
    if (fits()) return answer()
  }
  return answer()
}

/** What a trim does to one exercise, for saying so before it's done. */
export function trimLine(slot: PlannedSlot, skips: readonly number[], schemes: SchemeLookup): { left: number; was: number; star: boolean } {
  const was = slot.sets.filter((s) => !s.skipped).length
  const left = was - skips.length
  const scheme = schemes(slot.schemeId)
  const star = drivesTm(scheme) && slot.sets.findIndex((s) => s.progression || s.tmTest) === left - 1
  return { left, was, star }
}
