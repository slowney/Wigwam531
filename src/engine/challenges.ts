// Friendly competition between the people in a group. Nobody can write in
// someone else's row, so a challenge is made of parts: each person's own, kept
// by their own phone, with only what the others may see of them. Every phone
// works out how it stands from the same parts, so they all come to the same.
//
// People are only ever measured against themselves. "What the group sees" is
// the table under "Who sees what" in docs/SYNC.md.
import { dayKey } from './calendar.ts'
import { isExtraDay } from './extra.ts'
import type { Standing } from './goals.ts'
import { expectedGain } from './goals.ts'
import { e1rm } from './records.ts'

/** Goes up when older phones could no longer make sense of a part. */
export const CHALLENGE_VERSION = 1

const DAY = 86_400_000
/** How long to wait for someone's phone to say how they ended, before going by the last it said. */
export const GRACE_MS = 7 * DAY
/** Paused this long at a stretch, a duel is off, with no result. Otherwise the other could only get out by quitting. */
export const PAUSE_LIMIT_MS = 56 * DAY
/** A duel needs time to train for. Asking takes this much, and saying yes half of it. */
export const MIN_DUEL_MS = 14 * DAY
/** How long finished ones stay up for the group. Everyone's own record is theirs, and stays. */
export const KEEP_MS = 60 * DAY

/** A part, and whose it is. */
export type Owned<T> = T & { account: string; profileId: string; name: string; color: string }

// ── Goal duels ─────────────────────────────────────────────────────────────

export interface DuelTerms {
  id: string
  exerciseId: string
  /** For a lift that isn't built in. */
  lift?: string
  /** Who asked, and who was asked: their accounts. */
  from: string
  to: string
  endsAt: number
}

/** Where someone starts from. */
export interface Stand {
  e1rm: number
  /** What they can expect to gain by the end. Undefined when there's nothing to go by. */
  gain?: number
  /** From the program alone: they have no pace of their own yet. */
  rough?: true
  /** When it was worked out. */
  at: number
}

interface Pause {
  from: number
  to?: number
}

export interface DuelPart {
  kind: 'duel'
  terms: DuelTerms
  /** The e1RM they're after. */
  goal?: number
  start?: Stand
  /** Said yes, and that's when it starts. Only for whoever was asked. */
  acceptedAt?: number
  /** The same, kept by whoever asked, so they still know if the other one leaves the group. */
  startedAt?: number
  declined?: true
  quitAt?: number
  pauses?: Pause[]
  /** Their best e1RM since it started. */
  best?: number
  /** The same, once it's over. Later corrections don't change who won. */
  final?: { best?: number; at: number }
}

/**
 * `asked`: no answer yet. `lapsed`: there was never one. `off`: ended without a
 * result, by a pause that went on too long or someone leaving the group.
 * `waiting`: it's over, and someone's phone hasn't said how they ended.
 */
type DuelState = 'asked' | 'declined' | 'lapsed' | 'running' | 'paused' | 'waiting' | 'over' | 'off'

export interface Duel {
  terms: DuelTerms
  /** Undefined when they've left the group, or haven't answered. */
  from?: Owned<DuelPart>
  to?: Owned<DuelPart>
  state: DuelState
  startedAt?: number
  /** With the time it was paused added on. */
  endsAt: number
  /** Accounts that have it paused. */
  pausedBy: string[]
  /** An account, or a tie. */
  winner?: string
  quitBy?: string
  /** Nothing can change the result any more. */
  fixed: boolean
}

export const TIE = 'tie'

/** The end, moved back by however long either of them had it paused. */
function endWith(terms: DuelTerms, pauses: ReadonlyArray<Pause>): number {
  let end = terms.endsAt
  let counted = -Infinity
  for (const p of [...pauses].sort((a, b) => a.from - b.from)) {
    if (p.to === undefined || p.from > end) continue
    // Both can have it paused at once, which is only one pause.
    end += Math.max(0, p.to - Math.max(p.from, counted))
    counted = Math.max(counted, p.to)
  }
  return end
}

/** A last word given before a pause moved the end back doesn't count. */
const lastWord = (part: DuelPart, endsAt: number) => (part.final && part.final.at > endsAt ? part.final : undefined)

export const bestOf = (part: DuelPart, endsAt: number): number | undefined => {
  const final = lastWord(part, endsAt)
  return final ? final.best : part.best
}

const madeIt = (part: DuelPart, endsAt: number) => part.goal !== undefined && (bestOf(part, endsAt) ?? 0) >= part.goal

/** How a duel stands, from whatever parts of it are there. */
export function duelOf(parts: ReadonlyArray<Owned<DuelPart>>, now: number): Duel | undefined {
  const terms = (parts.find((p) => p.account === p.terms.from) ?? parts[0])?.terms
  if (!terms) return undefined
  const from = parts.find((p) => p.account === terms.from)
  const to = parts.find((p) => p.account === terms.to)
  const both = [from, to].filter((p) => p !== undefined)
  const base = { terms, ...(from ? { from } : {}), ...(to ? { to } : {}), endsAt: terms.endsAt, pausedBy: [], fixed: false }

  const startedAt = to?.acceptedAt
  if (to?.declined) return { ...base, state: 'declined' }
  if (startedAt === undefined) return { ...base, state: !from || from.startedAt !== undefined ? 'off' : now > terms.endsAt - MIN_DUEL_MS / 2 ? 'lapsed' : 'asked' }

  const endsAt = endWith(terms, both.flatMap((p) => p.pauses ?? []))
  const running = { ...base, startedAt, endsAt }
  // Quitting is giving it to the other one. Pausing is for a real reason.
  const [quitter] = both.filter((p) => p.quitAt !== undefined && p.quitAt <= endsAt).sort((a, b) => a.quitAt! - b.quitAt!)
  if (quitter) {
    const winner = quitter.account === terms.from ? terms.to : terms.from
    return { ...running, state: 'over', winner, quitBy: quitter.account, fixed: true }
  }
  if (!from || !to) return { ...running, state: 'off' }

  const open = both.flatMap((p) => (p.pauses ?? []).filter((x) => x.to === undefined && x.from <= endsAt).map((x) => ({ who: p.account, from: x.from })))
  if (open.length) {
    const since = Math.min(...open.map((x) => x.from))
    return { ...running, state: now - since > PAUSE_LIMIT_MS ? 'off' : 'paused', pausedBy: open.map((x) => x.who) }
  }
  if (now <= endsAt) return { ...running, state: 'running' }

  const fixed = both.every((p) => lastWord(p, endsAt))
  if (!fixed && now <= endsAt + GRACE_MS) return { ...running, state: 'waiting' }
  const [a, b] = [madeIt(from, endsAt), madeIt(to, endsAt)]
  return { ...running, state: 'over', winner: a === b ? TIE : a ? terms.from : terms.to, fixed }
}

/** Every duel there are parts of, the latest to end last. */
export function duelsIn(parts: ReadonlyArray<Owned<DuelPart>>, now: number): Duel[] {
  const ids = [...new Set(parts.map((p) => p.terms.id))]
  return ids
    .flatMap((id) => duelOf(parts.filter((p) => p.terms.id === id), now) ?? [])
    .sort((a, b) => a.endsAt - b.endsAt || (a.terms.id < b.terms.id ? -1 : 1))
}

/** Someone who has answered or asked, and could still be held to it. */
export const isGoing = (d: Duel): boolean => d.state === 'running' || d.state === 'paused' || d.state === 'waiting'

interface LoggedLift {
  exerciseId: string
  role: 'main' | 'accessory'
  dayId: string
  /** The day of their own program it was done instead of, on someone else's. */
  countsAs?: string
  weekId: string
  warmup: boolean
  weight: number
  reps: number
  at: number
}

/**
 * The best e1RM on a lift in a stretch of time, from main lifts of planned
 * days. Extra days don't count, since more isn't better, and neither do deloads.
 * A whole number, as it's shown, so nobody misses a goal by a rounding.
 */
export function bestBetween(
  sets: ReadonlyArray<LoggedLift>,
  exerciseId: string,
  from: number,
  to: number,
  deloads: ReadonlySet<string>,
): number | undefined {
  const found = sets.flatMap((s) =>
    s.exerciseId === exerciseId && s.role === 'main' && !s.warmup && (!isExtraDay(s.dayId) || s.countsAs !== undefined) && !deloads.has(s.weekId) && s.at > from && s.at <= to
      ? (e1rm(s.weight, s.reps) ?? [])
      : [],
  )
  return found.length ? Math.round(Math.max(...found)) : undefined
}

// How hard a goal is: the gain it asks for against the gain to expect by the
// end. What it weighs doesn't come into it.

export function standFor(standing: Standing, endsAt: number, now: number): Stand | undefined {
  if (standing.current === undefined) return undefined
  const expected = expectedGain(standing, Math.max(0, endsAt - now) / DAY)
  return {
    e1rm: Math.round(standing.current),
    ...(expected ? { gain: expected.gain } : {}),
    ...(expected?.rough ? { rough: true as const } : {}),
    at: now,
  }
}

/** 1 is right on pace. Undefined when there's no telling. */
export function stretchOf(goal: number | undefined, start: Stand | undefined): number | undefined {
  if (goal === undefined || !start?.gain) return undefined
  return Math.max(0, goal - start.e1rm) / start.gain
}

const STEP = 5
/** The smallest goal that's still one. */
export const lowestGoal = (start: Stand): number => Math.floor(start.e1rm / STEP) * STEP + STEP

/** The goal that asks this much of someone, in steps of 5 lb. */
export const goalAt = (start: Stand, stretch: number): number =>
  Math.max(lowestGoal(start), Math.round((start.e1rm + (start.gain ?? STEP) * stretch) / STEP) * STEP)

/** Closer than this and there's nothing to even up. */
const EVEN = 1.35

/** Which of two goals asks more: `a`, `b`, or neither. */
export function harder(a: number, b: number): 'a' | 'b' | 'even' {
  const [low, high] = [Math.min(a, b), Math.max(a, b)]
  // Next to nothing against next to nothing is even, whatever the ratio.
  if (high - low < 0.2 || high <= low * EVEN) return 'even'
  return a > b ? 'a' : 'b'
}

// ── Group week ─────────────────────────────────────────────────────────────

/** A calendar week, Monday to Sunday, by the Monday's date: "2026-12-21". */
type WeekKey = string

const keyOf = (d: Date): WeekKey => dayKey(d.getTime())
const mondayOf = (key: WeekKey): Date => {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d)
}
/** By the date and not in hours, since clocks change. */
const shifted = (key: WeekKey, days: number): Date => {
  const d = mondayOf(key)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)
}

export function weekKey(at: number): WeekKey {
  const d = new Date(at)
  return keyOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)))
}
export const weekAfter = (key: WeekKey): WeekKey => keyOf(shifted(key, 7))
const weekBefore = (key: WeekKey): WeekKey => keyOf(shifted(key, -7))
/** From its first moment up to the next week's. */
export const spanOf = (key: WeekKey): [number, number] => [mondayOf(key).getTime(), shifted(key, 7).getTime()]

export interface WeekPart {
  kind: 'week'
  /** Workouts a week they're aiming for. */
  goal: number
  /** The first week that counts whatever happens. Before it, a week only counts if they made it. */
  from: WeekKey
  /** Sitting it out until they say they're back. */
  away?: true
  now: { week: WeekKey; done: number; goal: number }
  /** How each earlier week went. Set once, when it's over. */
  past: Record<WeekKey, 'made' | 'missed' | 'out'>
}

/** Joining on a Thursday shouldn't cost anyone the streak. */
export const countsFrom = (now: number): WeekKey => {
  const week = weekKey(now)
  return new Date(now).getDay() === 1 ? week : weekAfter(week)
}

/** Someone's part as it should be now: this week so far, and any weeks that ended since. */
export function weekPartAt(
  part: WeekPart,
  /** Planned workouts done, and how many they were after, between two moments. */
  count: (from: number, to: number) => { done: number; goal: number },
  now: number,
): WeekPart {
  const current = weekKey(now)
  const past = { ...part.past }
  for (let week = part.now.week; week < current; week = weekAfter(week)) {
    if (past[week]) continue
    const { done, goal } = count(...spanOf(week))
    past[week] = done >= goal ? 'made' : part.away || week < part.from ? 'out' : 'missed'
  }
  return { ...part, now: { week: current, ...count(...spanOf(current)) }, past }
}

type WeekStanding = 'made' | 'going' | 'out' | 'unheard'

/** This week, for one person. Their phone may not have said anything since the last one. */
export function thisWeek(part: WeekPart, now: number): WeekStanding {
  const week = weekKey(now)
  if (part.now.week === week && part.now.done >= part.now.goal) return 'made'
  if (part.away) return 'out'
  return part.now.week === week ? 'going' : 'unheard'
}

/**
 * Weeks in a row that everyone made. Someone sitting one out doesn't break it,
 * and neither does a phone that hasn't said yet. This week adds to it as soon
 * as everyone's done.
 */
export function streakOf(parts: ReadonlyArray<WeekPart>, now: number): number {
  const current = weekKey(now)
  const firsts = parts.map((p) => [p.now.week, ...Object.keys(p.past)].sort()[0]!)
  const oldest = [...firsts].sort()[0]
  if (oldest === undefined) return 0
  let count = 0
  const states = parts.map((p) => thisWeek(p, now))
  if (parts.length > 1 && states.includes('made') && states.every((s) => s === 'made' || s === 'out')) count++
  for (let week = weekBefore(current); week >= oldest; week = weekBefore(week)) {
    const said = parts.flatMap((p, i) => (week >= firsts[i]! ? [p.past[week] ?? 'unheard'] : []))
    if (said.includes('missed')) break
    // It takes two to be everyone.
    if (said.length > 1 && said.includes('made') && !said.includes('unheard')) count++
  }
  return count
}

// ── Call your shot ─────────────────────────────────────────────────────────

export interface ShotPart {
  kind: 'shot'
  /** Their own workout, and the one they joined. That's how the others' shots are found (see `trainingWith`). */
  workout: string
  joined?: string
  slotId: string
  index: number
  exerciseId: string
  lift?: string
  weight: number
  /** The reps the set is planned at, as in "1+". */
  planned: number
  /** The reps they said they'd get. */
  guess: number
  calledAt: number
  /** What they got. */
  reps?: number
  /** It doesn't count: never done, or lighter than what they called. */
  void?: true
}

/** What came of a shot, from the set it was called on. */
export function shotResult(shot: ShotPart, set: { weight: number; reps: number } | undefined, over: boolean): Pick<ShotPart, 'reps' | 'void'> {
  if (!set) return over ? { reps: undefined, void: true } : { reps: undefined, void: undefined }
  return set.weight < shot.weight ? { reps: undefined, void: true } : { reps: set.reps, void: undefined }
}

const offBy = (shot: ShotPart): number | undefined => (shot.reps === undefined ? undefined : Math.abs(shot.reps - shot.guess))

export type Outcome = 'win' | 'loss' | 'tie'

/** Whoever called it closest. Just as close, more reps wins, so calling low and stopping there doesn't pay. */
export function compareShots(mine: ShotPart, theirs: ShotPart): Outcome | undefined {
  const [a, b] = [offBy(mine), offBy(theirs)]
  if (a === undefined || b === undefined) return undefined
  const by = b - a || mine.reps! - theirs.reps!
  return by > 0 ? 'win' : by < 0 ? 'loss' : 'tie'
}

// ── The record ─────────────────────────────────────────────────────────────

export interface Tally {
  win: number
  loss: number
  tie: number
}
export type GameKind = 'duel' | 'shot'

interface ResultLike {
  kind: GameKind
  outcome: Outcome
  /** The other person's profile, and what they were called then. */
  against: string
  name: string
  at: number
}

interface PersonRecord {
  against: string
  name: string
  duel: Tally
  shot: Tally
}

const nil = (): Tally => ({ win: 0, loss: 0, tie: 0 })

/**
 * Wins, losses and ties: all of them, and against each person. Duels and
 * shots are kept apart, since one takes months and the other a minute.
 */
export function tallyOf(results: ReadonlyArray<ResultLike>): { total: Record<GameKind, Tally>; people: PersonRecord[] } {
  const total = { duel: nil(), shot: nil() }
  const people = new Map<string, PersonRecord>()
  for (const r of [...results].sort((a, b) => a.at - b.at)) {
    const person = people.get(r.against) ?? { against: r.against, name: r.name, duel: nil(), shot: nil() }
    person.name = r.name
    total[r.kind][r.outcome]++
    person[r.kind][r.outcome]++
    people.set(r.against, person)
  }
  return { total, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)) }
}
