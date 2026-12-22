import { liveQuery, type UpdateSpec } from 'dexie'
import { findExercise } from '../data/exercises.ts'
import {
  bestBetween,
  bestOf,
  CHALLENGE_VERSION,
  compareShots,
  countsFrom,
  duelsIn,
  isGoing,
  KEEP_MS,
  lowestGoal,
  MIN_DUEL_MS,
  shotResult,
  standFor,
  TIE,
  weekKey,
  weekPartAt,
  type Duel,
  type DuelPart,
  type DuelTerms,
  type Owned,
  type ShotPart,
  type Stand,
  type WeekPart,
} from '../engine/challenges.ts'
import { isExtraDay } from '../engine/extra.ts'
import { NEWS_FOR, type Notice } from '../engine/notices.ts'
import { same } from '../engine/same.ts'
import { trainingWith } from '../engine/together.ts'
import { db as defaultDb, live, newId, ownFields, type ChallengeRow, type ProfileRow, type ResultRow, type SessionRow, type WigwamDb } from './db.ts'
import { loadStanding } from './goals.ts'
import { loadGroupState, partId, placeFor, whosePart, type GroupPerson } from './group.ts'
import { liftFor, tell } from './notices.ts'
import { loadOwner } from './owner.ts'
import { loadProgram } from './profiles.ts'
import { activeSession } from './sessions.ts'
import { loadDeloadWeekIds, loadWeeks, programFor } from './weeks.ts'

// Challenges between the people in a group (see engine/challenges.ts). Each
// person has one row for each challenge they're in, which only their own phone
// writes, and never together with their training. How a challenge ended is
// kept with their training too, so the record is theirs whatever becomes of the group.

type PartOf<K extends ChallengeRow['kind']> = Owned<Extract<DuelPart | WeekPart | ShotPart, { kind: K }>>
interface Place {
  account: string
  realmId: string
}

const partsOf = <K extends ChallengeRow['kind']>(rows: ReadonlyArray<ChallengeRow>, kind: K): Array<PartOf<K>> =>
  rows.flatMap((row) => {
    if (row.kind !== kind) return []
    const { id: _, at: __, version: ___, ...part } = ownFields(row)
    return [{ ...part, account: whosePart(row) } as unknown as PartOf<K>]
  })

/** Fields of one kind of part. Dexie can't tell which kind a row is by its key. */
type Changes = Partial<DuelPart> | Partial<WeekPart> | Partial<ShotPart>
const change = (key: string, changes: Changes, db: WigwamDb) => db.challenges.update(key, changes as UpdateSpec<ChallengeRow>)

const inGroup = (realmId: string, db: WigwamDb) => db.challenges.filter((c) => c.realmId === realmId).toArray()
const readable = (rows: ReadonlyArray<ChallengeRow>) => rows.filter((r) => r.version <= CHALLENGE_VERSION)

const DUEL = 'duel-'
const WEEKS = 'weeks'
const SHOT = 'shot-'

// ── What the screens show ──────────────────────────────────────────────────

export interface Challenges {
  /** `waiting`: in a group, but the server wouldn't take anything yet (see `placeFor`). */
  state: 'none' | 'waiting' | 'ready'
  /** Whose phone this is, as the group knows them. */
  account?: string
  leader?: string
  /** The others in the group. */
  people: GroupPerson[]
  duels: Duel[]
  weeks: Array<Owned<WeekPart>>
  /** Workouts in a week of their program, to aim for. */
  usualGoal: number
  /** People whose app is newer than this one, so there's no telling what theirs says. */
  newer: string[]
  /** How theirs ended, newest first. */
  results: ResultRow[]
}

export async function loadChallenges(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<Challenges> {
  const results = (await db.results.where('profileId').equals(profileId).toArray()).sort((a, b) => b.at - a.at)
  const { group } = await loadGroupState(profileId, db)
  const place = await placeFor('challenges', db)
  const usualGoal = (await loadProgram(profileId, db))?.days.length ?? 3
  const none = { people: [], duels: [], weeks: [], newer: [], usualGoal, results }
  if (!group) return { ...none, state: 'none' }
  const people = group.people.filter((p) => !p.mine)
  if (!place) return { ...none, state: 'waiting', leader: group.leader, people }
  const rows = await inGroup(place.realmId, db)
  const known = readable(rows)
  return {
    state: 'ready',
    account: place.account,
    leader: group.leader,
    people,
    duels: duelsIn(partsOf(known, 'duel'), now),
    weeks: partsOf(known, 'week').sort((a, b) => Number(b.account === place.account) - Number(a.account === place.account) || a.name.localeCompare(b.name)),
    newer: [...new Set(rows.filter((r) => r.version > CHALLENGE_VERSION).map((r) => r.name))],
    usualGoal,
    results,
  }
}

/** Where someone would start from if a duel began now, for how hard a goal is. */
export async function loadStand(profileId: string, exerciseId: string, endsAt: number, db: WigwamDb = defaultDb, now = Date.now()): Promise<Stand | undefined> {
  return standFor(await loadStanding(profileId, exerciseId, db, now), endsAt, now)
}

// ── Doing something ────────────────────────────────────────────────────────

interface Self extends Place {
  me: ProfileRow
}

async function self(db: WigwamDb): Promise<Self> {
  const place = await placeFor('challenges', db)
  const me = (await loadOwner(db)).me
  if (!place || !me) throw new Error("You're not in a group that can do this yet.")
  return { ...place, me }
}

const rowOf = ({ account, realmId, me }: Self, game: string, part: DuelPart | WeekPart | ShotPart, now: number): ChallengeRow => ({
  ...part,
  id: partId(realmId, game, account),
  realmId,
  at: now,
  version: CHALLENGE_VERSION,
  profileId: me.id,
  name: me.name,
  color: me.color,
})

const liftName = (exerciseId: string) => (exerciseId.startsWith('custom-') ? findExercise(exerciseId)?.name : undefined)

function checkGoal(goal: number, start: Stand | undefined): asserts start is Stand {
  if (!start) throw new Error("There's nothing to go by for that lift yet. Log it first.")
  if (!(Number.isFinite(goal) && goal >= lowestGoal(start))) throw new Error(`Aim for ${lowestGoal(start)} or more: you're at ${start.e1rm} now.`)
}

export interface NewDuel {
  /** The account of whoever is being asked. */
  to: string
  exerciseId: string
  goal: number
  endsAt: number
}

/** Asks someone. Nothing starts until they say yes. */
export async function askDuel(input: NewDuel, db: WigwamDb = defaultDb, now = Date.now()): Promise<string> {
  const who = await self(db)
  if (input.to === who.account) throw new Error("That's you.")
  if (input.endsAt - now < MIN_DUEL_MS - 86_400_000) throw new Error('Give it two weeks at least.')
  const start = await loadStand(who.me.id, input.exerciseId, input.endsAt, db, now)
  checkGoal(input.goal, start)
  const pair = [who.account, input.to]
  const already = duelsIn(partsOf(readable(await inGroup(who.realmId, db)), 'duel'), now).some(
    (d) => (d.state === 'asked' || isGoing(d)) && d.terms.exerciseId === input.exerciseId && pair.includes(d.terms.from) && pair.includes(d.terms.to),
  )
  if (already) throw new Error('You two have one going on that lift already.')
  const lift = liftName(input.exerciseId)
  const terms: DuelTerms = {
    id: newId(),
    exerciseId: input.exerciseId,
    ...(lift ? { lift } : {}),
    from: who.account,
    to: input.to,
    endsAt: input.endsAt,
  }
  await db.challenges.add(rowOf(who, DUEL + terms.id, { kind: 'duel', terms, goal: input.goal, start }, now))
  await say('asked', terms, who, db, now)
  return terms.id
}

const otherIn = (terms: DuelTerms, account: string) => (terms.from === account ? terms.to : terms.from)
/** Tells the other one, on their phone. */
const say = (event: 'asked' | 'yes' | 'no' | 'quit', terms: DuelTerms, who: Place, db: WigwamDb, now: number) =>
  tell({ kind: 'challenges', event, lift: liftFor(terms.exerciseId, terms.lift) }, { to: otherIn(terms, who.account) }, db, now)

async function duelFor(id: string, db: WigwamDb, now: number): Promise<{ who: Self; duel: Duel; mine?: Owned<DuelPart>; key: string }> {
  const who = await self(db)
  const duel = duelsIn(partsOf(readable(await inGroup(who.realmId, db)), 'duel'), now).find((d) => d.terms.id === id)
  if (!duel) throw new Error("That challenge isn't there any more.")
  const mine = [duel.from, duel.to].find((p) => p?.account === who.account)
  return { who, duel, mine, key: partId(who.realmId, DUEL + id, who.account) }
}

/** Says yes, with a goal of their own. It starts now, for both. */
export async function acceptDuel(id: string, goal: number, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const { who, duel } = await duelFor(id, db, now)
  if (duel.state !== 'asked' || duel.terms.to !== who.account) throw new Error("That challenge isn't open any more.")
  const start = await loadStand(who.me.id, duel.terms.exerciseId, duel.terms.endsAt, db, now)
  checkGoal(goal, start)
  await db.challenges.add(rowOf(who, DUEL + id, { kind: 'duel', terms: duel.terms, goal, start, acceptedAt: now }, now))
  await say('yes', duel.terms, who, db, now)
}

export async function declineDuel(id: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const { who, duel } = await duelFor(id, db, now)
  if (duel.state !== 'asked' || duel.terms.to !== who.account) return
  await db.challenges.add(rowOf(who, DUEL + id, { kind: 'duel', terms: duel.terms, declined: true }, now))
  await say('no', duel.terms, who, db, now)
}

/** Takes away one's own part of a duel that never started, or that ended without a result. */
export async function clearDuel(id: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const { duel, mine, key } = await duelFor(id, db, now)
  if (mine && !isGoing(duel) && duel.state !== 'over') await db.challenges.delete(key)
}

/** The end moves back by as long as it takes. */
export async function pauseDuel(id: string, paused: boolean, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const { duel, mine, key } = await duelFor(id, db, now)
  if (!mine || (duel.state !== 'running' && duel.state !== 'paused')) return
  const pauses = mine.pauses ?? []
  const open = pauses.some((p) => p.to === undefined)
  if (open === paused) return
  await change(key, { pauses: paused ? [...pauses, { from: now }] : pauses.map((p) => (p.to === undefined ? { ...p, to: now } : p)) }, db)
}

/** Counts as a loss, and as a win for the other one. */
export async function quitDuel(id: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const { who, duel, mine, key } = await duelFor(id, db, now)
  if (!mine || (duel.state !== 'running' && duel.state !== 'paused')) return
  await change(key, { quitAt: now }, db)
  await say('quit', duel.terms, who, db, now)
}

export async function seeResults(ids: string[], db: WigwamDb = defaultDb): Promise<void> {
  await db.results.bulkUpdate(ids.map((key) => ({ key, changes: { seen: true as const } })))
}

// The group week.

const goodGoal = (goal: number) => Math.min(7, Math.max(1, Math.round(goal)))

export async function joinWeeks(goal: number, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const who = await self(db)
  const part: WeekPart = { kind: 'week', goal: goodGoal(goal), from: countsFrom(now), now: { week: weekKey(now), done: 0, goal: goodGoal(goal) }, past: {} }
  await db.challenges.put(rowOf(who, WEEKS, await weekNow(part, who.me.id, db, now), now))
}

async function changeWeeks(edit: (part: WeekPart) => Partial<WeekPart>, db: WigwamDb, now: number): Promise<void> {
  const who = await self(db)
  const key = partId(who.realmId, WEEKS, who.account)
  const [mine] = partsOf([await db.challenges.get(key)].filter((r) => r !== undefined), 'week')
  if (!mine) return
  // Weeks that ended go by how it was set then.
  const { now: _, past, ...rest } = await weekNow(mine, who.me.id, db, now)
  const next = await weekNow({ ...rest, now: { week: weekKey(now), done: 0, goal: 0 }, past, ...edit(mine) }, who.me.id, db, now)
  await change(key, { goal: next.goal, from: next.from, away: next.away, now: next.now, past: next.past }, db)
}

export const setWeekGoal = (goal: number, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> =>
  changeWeeks(() => ({ goal: goodGoal(goal) }), db, now)

/** Sitting it out costs the group nothing. The first full week back counts again. */
export const sitOut = (away: boolean, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> =>
  changeWeeks((part) => (away ? { away: true } : { away: undefined, from: part.away ? countsFrom(now) : part.from }), db, now)

export async function leaveWeeks(db: WigwamDb = defaultDb): Promise<void> {
  const who = await self(db)
  await db.challenges.delete(partId(who.realmId, WEEKS, who.account))
}

/** Brings someone's part of the group week up to date with what they've done. */
async function weekNow(part: WeekPart, profileId: string, db: WigwamDb, now: number): Promise<WeekPart> {
  const entries = await db.entries.where('profileId').equals(profileId).filter((e) => e.status === 'done' && !isExtraDay(e.dayId)).toArray()
  const starts = (await db.sessions.bulkGet(entries.map((e) => e.sessionId))).flatMap((s) => (s ? [s.startedAt] : []))
  const program = await loadProgram(profileId, db)
  const deloads = (await loadWeeks(profileId, db)).filter((w) => w.type === 'deload')
  const count = (from: number, to: number) => {
    // A deload can have fewer days, and following the plan is always enough.
    const days = deloads.filter((w) => w.startedAt < to && (w.endedAt ?? Infinity) > from).map((w) => (program ? programFor(program, w).days.length : 7))
    return { done: starts.filter((at) => at >= from && at < to).length, goal: Math.min(part.goal, ...days) }
  }
  return weekPartAt(part, count, now)
}

// Call your shot.

export interface Shots {
  /** They're in a group that can share them. */
  ready: boolean
  mine?: Owned<ShotPart>
  /** Everyone else's in this workout. */
  others: Array<Owned<ShotPart>>
}

const linkOf = (s: SessionRow) => ({ workout: s.id, joined: s.joined })

/** The shots called in the workout they're in. */
export async function loadShots(db: WigwamDb = defaultDb): Promise<Shots> {
  const place = await placeFor('challenges', db)
  const me = (await loadOwner(db)).me?.id
  const session = await activeSession(db)
  if (!place || !me || !session?.participants.includes(me)) return { ready: false, others: [] }
  const shots = partsOf(readable(await inGroup(place.realmId, db)), 'shot')
  const mine = shots.find((s) => s.account === place.account && s.workout === session.id)
  return {
    ready: true,
    ...(mine ? { mine } : {}),
    others: trainingWith(linkOf(session), shots.filter((s) => s.account !== place.account)),
  }
}

export type Call = Pick<ShotPart, 'slotId' | 'index' | 'exerciseId' | 'weight' | 'planned' | 'guess'>

/** Says how many reps they'll get, or says it again before the set is done. */
export async function callShot(call: Call, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const who = await self(db)
  const session = await activeSession(db)
  if (!session?.participants.includes(who.me.id)) throw new Error("You're not in a workout.")
  if (await calledSet(session.id, who.me.id, call, db)) throw new Error("That set's done already.")
  const lift = liftName(call.exerciseId)
  const part: ShotPart = { kind: 'shot', ...linkOf(session), ...call, ...(lift ? { lift } : {}), calledAt: now }
  if (!part.joined) delete part.joined
  await db.challenges.put(rowOf(who, SHOT + session.id, part, now))
}

/** Takes it back, as long as the set isn't done. */
export async function uncallShot(db: WigwamDb = defaultDb): Promise<void> {
  const who = await self(db)
  const { mine } = await loadShots(db)
  if (mine && mine.reps === undefined) await db.challenges.delete(partId(who.realmId, SHOT + mine.workout, who.account))
}

const calledSet = (sessionId: string, profileId: string, on: { slotId: string; index: number }, db: WigwamDb) =>
  db.sets
    .where('sessionId')
    .equals(sessionId)
    .filter((s) => s.profileId === profileId && s.slotId === on.slotId && s.index === on.index && !s.warmup)
    .first()

// ── Keeping it up to date ──────────────────────────────────────────────────

/** What there is to do, all of it about this phone's owner. */
export interface ChallengeWork {
  changes: Array<{ key: string; changes: Changes }>
  drop: string[]
  results: ResultRow[]
  /** Results that aren't after all, by id. */
  undone: string[]
  /** Others are waiting to see it. */
  urgent: boolean
  /** What to tell someone once it's saved. */
  news: Array<{ to: string; notice: Notice }>
}

const nothing = (): ChallengeWork => ({ changes: [], drop: [], results: [], undone: [], urgent: false, news: [] })
export const hasWork = (w: ChallengeWork): boolean => w.changes.length + w.drop.length + w.results.length + w.undone.length > 0

export async function challengeWork(db: WigwamDb = defaultDb, now = Date.now()): Promise<ChallengeWork> {
  const work = nothing()
  const place = await placeFor('challenges', db)
  const me = (await loadOwner(db)).me
  if (!place || !me) return work
  const rows = readable(await inGroup(place.realmId, db))
  if (!rows.some((r) => whosePart(r) === place.account)) return work
  const training = (await activeSession(db)) !== undefined
  await shotWork(work, partsOf(rows, 'shot'), place, me.id, db, now)
  // Every set would change these, and each change is a save to the server. They wait for the end of the workout.
  if (!training) {
    await duelWork(work, duelsIn(partsOf(rows, 'duel'), now), place, me.id, db, now)
    const mine = partsOf(rows, 'week').find((p) => p.account === place.account)
    if (mine) {
      const next = await weekNow(mine, me.id, db, now)
      if (!same({ now: mine.now, past: mine.past }, { now: next.now, past: next.past })) {
        work.changes.push({ key: partId(place.realmId, WEEKS, place.account), changes: { now: next.now, past: next.past } })
      }
    }
  }
  return work
}

/** Keeps a result, unless it's known already. */
async function keep(work: ChallengeWork, result: ResultRow, db: WigwamDb): Promise<void> {
  const old = await db.results.get(result.id)
  if (old?.fixed) return
  const { seen, ...before } = old ? ownFields(old) : { seen: undefined }
  if (same(before, result)) return
  // Being told once is enough, unless it turned out otherwise.
  work.results.push(seen && old?.outcome === result.outcome ? { ...result, seen } : result)
}

async function duelWork(work: ChallengeWork, duels: Duel[], { account, realmId }: Place, profileId: string, db: WigwamDb, now: number): Promise<void> {
  let deloads: Set<string> | undefined
  for (const duel of duels) {
    const { terms, startedAt, endsAt, state } = duel
    const asked = terms.from === account
    const [mine, theirs] = asked ? [duel.from, duel.to] : [duel.to, duel.from]
    if (!mine) continue
    const key = partId(realmId, DUEL + terms.id, account)
    if ((!isGoing(duel) && state !== 'asked' && now > endsAt + KEEP_MS) || (mine.declined && !theirs)) {
      work.drop.push(key)
      continue
    }
    const changes: Partial<DuelPart> = {}
    if (asked && state === 'asked') {
      // So whoever is deciding sees it as it is now.
      const start = await loadStand(profileId, terms.exerciseId, terms.endsAt, db, now)
      if (start && start.e1rm !== mine.start?.e1rm) changes.start = start
    }
    let best = bestOf(mine, endsAt)
    if (startedAt !== undefined && state !== 'off' && !duel.quitBy) {
      if (mine.start?.at !== startedAt) {
        const start = await loadStand(profileId, terms.exerciseId, terms.endsAt, db, startedAt)
        if (start) changes.start = start
      }
      if (asked && mine.startedAt === undefined) changes.startedAt = startedAt
      if (!mine.final || mine.final.at <= endsAt) {
        deloads ??= await loadDeloadWeekIds(profileId, db)
        const sets = await db.sets.where('[profileId+exerciseId]').equals([profileId, terms.exerciseId]).toArray()
        best = bestBetween(sets, terms.exerciseId, startedAt, endsAt, deloads)
        if (best !== mine.best) changes.best = best
        if (now > endsAt && state !== 'paused') changes.final = { ...(best !== undefined ? { best } : {}), at: now }
      }
    }
    if (Object.keys(changes).length) {
      // How it ended is worked out again once this is in.
      work.changes.push({ key, changes })
      // Only their own phone knows how they did, so without them it stays open.
      const alone = theirs && !(theirs.final && theirs.final.at > endsAt)
      if (changes.final && alone) {
        work.news.push({ to: theirs.account, notice: { kind: 'challenges', event: 'over', lift: liftFor(terms.exerciseId, terms.lift) } })
      }
      continue
    }
    if (state !== 'over' || !theirs) continue
    const theirBest = bestOf(theirs, endsAt)
    // Whoever's phone was the last to say settled it, and the other one hasn't seen that yet.
    const settled = mine.final && theirs.final && !duel.quitBy && mine.final.at > theirs.final.at
    if (settled && now - mine.final!.at < NEWS_FOR.challenges && !(await db.results.get(`${profileId}~${DUEL}${terms.id}`))) {
      const side = (best: number | undefined, goal = 0) => (best === undefined ? 'no sets' : `${best} of ${goal}`)
      const outcome = duel.winner === TIE ? 'tie' : duel.winner === account ? 'loss' : 'win'
      const lift = liftFor(terms.exerciseId, terms.lift)
      const notice: Notice = { kind: 'challenges', event: 'result', lift, outcome, yours: side(theirBest, theirs.goal), theirs: side(best, mine.goal) }
      work.news.push({ to: theirs.account, notice })
    }
    await keep(
      work,
      {
        id: `${profileId}~${DUEL}${terms.id}`,
        profileId,
        kind: 'duel',
        outcome: duel.winner === TIE ? 'tie' : duel.winner === account ? 'win' : 'loss',
        against: theirs.profileId,
        name: theirs.name,
        exerciseId: terms.exerciseId,
        ...(terms.lift ? { lift: terms.lift } : {}),
        mine: { aimed: mine.goal ?? 0, ...(best !== undefined ? { got: best } : {}) },
        theirs: { aimed: theirs.goal ?? 0, ...(theirBest !== undefined ? { got: theirBest } : {}) },
        ...(duel.quitBy ? { quit: duel.quitBy === account ? ('me' as const) : ('them' as const) } : {}),
        at: (duel.quitBy === account ? mine : theirs).quitAt ?? endsAt,
        ...(duel.fixed ? { fixed: true as const } : {}),
      },
      db,
    )
  }
}

async function shotWork(work: ChallengeWork, shots: Array<Owned<ShotPart>>, { account, realmId }: Place, profileId: string, db: WigwamDb, now: number): Promise<void> {
  const others = shots.filter((s) => s.account !== account)
  for (const mine of shots.filter((s) => s.account === account)) {
    const key = partId(realmId, SHOT + mine.workout, account)
    const session = await db.sessions.get(mine.workout)
    if (!session || now > mine.calledAt + KEEP_MS) {
      work.drop.push(key)
      continue
    }
    const over = session.status !== 'active'
    let shot: ShotPart = mine
    // Once the workout is over it stays as it was, whatever is corrected later.
    if (!over || (mine.reps === undefined && !mine.void)) {
      const { reps, void: dropped } = shotResult(mine, await calledSet(mine.workout, profileId, mine, db), over)
      if (reps !== mine.reps || dropped !== mine.void) {
        work.changes.push({ key, changes: { reps, void: dropped } })
        work.urgent = true
        shot = { ...mine, reps, void: dropped }
      }
    }
    if (!over) continue
    for (const theirs of trainingWith(mine, others)) {
      const outcome = compareShots(shot, theirs)
      const id = `${profileId}~${SHOT}${mine.workout}~${theirs.workout}`
      if (outcome === undefined) {
        if (await db.results.get(id)) work.undone.push(id)
        continue
      }
      await keep(
        work,
        {
          id,
          profileId,
          kind: 'shot',
          outcome,
          against: theirs.profileId,
          name: theirs.name,
          exerciseId: mine.exerciseId,
          ...(mine.lift ? { lift: mine.lift } : {}),
          mine: { aimed: mine.guess, got: shot.reps },
          theirs: { aimed: theirs.guess, got: theirs.reps },
          at: mine.calledAt,
        },
        db,
      )
    }
  }
}

/** A save for the group's and one for their own. If the server refuses the first, it's worked out again. */
export async function doChallengeWork(work: ChallengeWork, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  if (work.changes.length + work.drop.length) {
    await db.transaction('rw', db.challenges, async () => {
      if (work.changes.length) await db.challenges.bulkUpdate(work.changes.map(({ key, changes }) => ({ key, changes: changes as UpdateSpec<ChallengeRow> })))
      if (work.drop.length) await db.challenges.bulkDelete(work.drop)
    })
  }
  if (work.results.length + work.undone.length) {
    await db.transaction('rw', db.results, async () => {
      await db.results.bulkPut(work.results)
      await db.results.bulkDelete(work.undone)
    })
  }
  for (const { to, notice } of work.news) await tell(notice, { to }, db, now)
}

/** Opening the app comes first. */
const START = 1_500
/** Finishing a workout changes several things at once. They go out together. */
const SETTLE = 2_000
/** Duels and weeks end by the clock, with nothing saved to notice it by. */
const LOOK_AGAIN = 30 * 60_000

/** Keeps this person's parts up to date for as long as the app is open. */
export function keepChallenges(db: WigwamDb = defaultDb): void {
  if (!db.synced) return
  let watching: { unsubscribe: () => void } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let working = Promise.resolve()
  const watch = () => {
    watching?.unsubscribe()
    watching = liveQuery(live(() => challengeWork(db))).subscribe({
      next: (work) => {
        clearTimeout(timer)
        if (!hasWork(work)) return
        const go = () => {
          working = working.then(() => doChallengeWork(work, db)).catch((e: unknown) => console.error('Challenges failed', e))
        }
        if (work.urgent) go()
        else timer = setTimeout(go, SETTLE)
      },
      error: (e: unknown) => console.error('The challenges could not be read', e),
    })
  }
  setTimeout(() => {
    watch()
    setInterval(watch, LOOK_AGAIN)
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && watch())
  }, START)
}
