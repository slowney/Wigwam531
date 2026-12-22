import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exportBackup } from '../src/db/backup.ts'
import {
  acceptDuel,
  askDuel,
  callShot,
  clearDuel,
  declineDuel,
  joinWeeks,
  leaveWeeks,
  loadChallenges,
  loadShots,
  loadStand,
  pauseDuel,
  quitDuel,
  seeResults,
  setWeekGoal,
  sitOut,
  uncallShot,
} from '../src/db/challenges.ts'
import type { SetRow } from '../src/db/db.ts'
import { acceptInvitation, createGroup, endGroup, invite, leaveGroup } from '../src/db/group.ts'
import { deleteSets, logSet, setFromPlan } from '../src/db/logging.ts'
import { activeSession, finishSession, startSession } from '../src/db/sessions.ts'
import { joinWorkout, loadTogether } from '../src/db/together.ts'
import {
  bestBetween,
  compareShots,
  countsFrom,
  duelOf,
  goalAt,
  GRACE_MS,
  harder,
  KEEP_MS,
  lowestGoal,
  PAUSE_LIMIT_MS,
  shotResult,
  spanOf,
  standFor,
  streakOf,
  stretchOf,
  tallyOf,
  thisWeek,
  weekAfter,
  weekKey,
  weekPartAt,
  type DuelPart,
  type Owned,
  type ShotPart,
  type WeekPart,
} from '../src/engine/challenges.ts'
import { expectedGain } from '../src/engine/goals.ts'
import { Garage, type GaragePhone } from './garage.ts'
import { doWorkout, lifts, planFor } from './helpers.ts'

const DAY = 86_400_000
const terms = { id: 'x', exerciseId: 'bench-press', from: 'ann', to: 'bo', endsAt: 100 * DAY }
const part = (account: string, more: Partial<DuelPart> = {}): Owned<DuelPart> => ({
  kind: 'duel',
  account,
  profileId: account,
  name: account,
  color: '#fff',
  terms,
  goal: 200,
  ...more,
})
const ann1 = (more: Partial<DuelPart> = {}) => part('ann', more)
const bo1 = (more: Partial<DuelPart> = {}) => part('bo', { acceptedAt: 10 * DAY, ...more })

describe('how a duel stands', () => {
  it('starts when the one who was asked says yes', () => {
    expect(duelOf([ann1()], 20 * DAY)).toMatchObject({ state: 'asked' })
    expect(duelOf([ann1()], 95 * DAY)).toMatchObject({ state: 'lapsed' })
    expect(duelOf([ann1(), part('bo', { declined: true })], 20 * DAY)).toMatchObject({ state: 'declined' })
    expect(duelOf([ann1(), bo1()], 20 * DAY)).toMatchObject({ state: 'running', startedAt: 10 * DAY, endsAt: 100 * DAY })
  })

  it.each([
    [205, 190, 'ann'],
    [190, 200, 'bo'],
    [205, 230, 'tie'],
    [190, undefined, 'tie'],
  ])('ends as it should: %s and %s after a goal of 200', (a, b, winner) => {
    const at = 101 * DAY
    const duel = duelOf([ann1({ final: { best: a, at } }), bo1({ final: { best: b, at } })], at)
    expect(duel).toMatchObject({ state: 'over', winner, fixed: true })
  })

  it('does not end early for someone who gets there first', () => {
    expect(duelOf([ann1({ best: 210 }), bo1({ best: 150 })], 50 * DAY)?.state).toBe('running')
  })

  it('waits a week for the other phone, then goes by the last it said', () => {
    const parts = [ann1({ final: { best: 205, at: 101 * DAY } }), bo1({ best: 190 })]
    expect(duelOf(parts, 101 * DAY)?.state).toBe('waiting')
    expect(duelOf(parts, 100 * DAY + GRACE_MS + 1)).toMatchObject({ state: 'over', winner: 'ann', fixed: false })
  })

  it('goes to the other one when someone quits, whatever the goals', () => {
    const duel = duelOf([ann1({ best: 250, quitAt: 50 * DAY }), bo1()], 51 * DAY)
    expect(duel).toMatchObject({ state: 'over', winner: 'bo', quitBy: 'ann', fixed: true })
    // Both, before hearing of each other: the first one did.
    expect(duelOf([ann1({ quitAt: 50 * DAY }), bo1({ quitAt: 49 * DAY })], 51 * DAY)?.winner).toBe('ann')
  })

  it('moves the end back by a pause, counting two at once only once', () => {
    const paused = [ann1({ pauses: [{ from: 20 * DAY, to: 30 * DAY }] }), bo1({ pauses: [{ from: 25 * DAY, to: 35 * DAY }] })]
    expect(duelOf(paused, 40 * DAY)?.endsAt).toBe(115 * DAY)
    expect(duelOf([ann1({ pauses: [{ from: 20 * DAY }] }), bo1()], 40 * DAY)).toMatchObject({ state: 'paused', pausedBy: ['ann'] })
  })

  it('does not count a last word given before the end moved', () => {
    const early = { final: { best: 190, at: 101 * DAY }, best: 205 }
    const moved = bo1({ pauses: [{ from: 95 * DAY, to: 105 * DAY }], final: { best: 150, at: 111 * DAY } })
    expect(duelOf([ann1(early), moved], 111 * DAY)?.state).toBe('waiting')
  })

  it('is off with no result when it is paused for too long, or someone is gone', () => {
    expect(duelOf([ann1({ pauses: [{ from: 20 * DAY }] }), bo1()], 20 * DAY + PAUSE_LIMIT_MS + 1)?.state).toBe('off')
    expect(duelOf([bo1()], 40 * DAY)).toMatchObject({ state: 'off', fixed: false })
    expect(duelOf([bo1()], 40 * DAY)?.winner).toBeUndefined()
  })
})

describe('how hard a goal is', () => {
  const start = { e1rm: 200, gain: 10, at: 0 }

  it('is the gain it asks for against the gain to expect', () => {
    expect(stretchOf(210, start)).toBe(1)
    expect(stretchOf(220, start)).toBe(2)
    expect(stretchOf(220, { e1rm: 200, at: 0 })).toBeUndefined()
  })

  it('finds the goal that asks as much of someone else', () => {
    expect(goalAt({ e1rm: 300, gain: 24, at: 0 }, 1)).toBe(325)
    expect(goalAt({ e1rm: 203, gain: 1, at: 0 }, 0)).toBe(205)
    expect(lowestGoal({ e1rm: 200, at: 0 })).toBe(205)
  })

  it('calls close goals even', () => {
    expect(harder(1, 1.3)).toBe('even')
    expect(harder(2, 1)).toBe('a')
    expect(harder(0.5, 1.2)).toBe('b')
    expect(harder(0, 0.1)).toBe('even')
  })

  it('goes by their own pace, within reason, and by the plan without one', () => {
    expect(expectedGain({ planPerDay: 1, pacePerDay: 0.8 }, 10)).toEqual({ gain: 8, rough: false })
    expect(expectedGain({ planPerDay: 1, pacePerDay: 9 }, 10)).toEqual({ gain: 20, rough: false })
    expect(expectedGain({ planPerDay: 1, pacePerDay: 0.01 }, 10)).toEqual({ gain: 5, rough: false })
    expect(expectedGain({ planPerDay: 1, pacePerDay: 'stalled' }, 10)).toEqual({ gain: 10, rough: true })
    expect(expectedGain({}, 10)).toBeUndefined()
    expect(standFor({ current: 199.6, planPerDay: 1 }, 20 * DAY, 10 * DAY)).toEqual({ e1rm: 200, gain: 10, rough: true, at: 10 * DAY })
  })

  it('counts planned main lifts only: no extra days, deloads, accessories or warm-ups', () => {
    const set = { exerciseId: 'squat', role: 'main' as const, dayId: 'd1', weekId: 'w', warmup: false, weight: 200, reps: 1, at: 5 }
    const best = (...more: Array<Partial<Omit<typeof set, 'role'>> & { role?: 'main' | 'accessory' }>) =>
      bestBetween([set, ...more.map((m) => ({ ...set, weight: 300, ...m }))], 'squat', 0, 10, new Set(['light']))
    expect(best()).toBe(200)
    expect(best({ dayId: 'extra:1' }, { weekId: 'light' }, { role: 'accessory' }, { warmup: true }, { at: 11 }, { exerciseId: 'plank' })).toBe(200)
    expect(best({})).toBe(300)
  })
})

describe('the group week', () => {
  // A Wednesday.
  const now = new Date(2026, 11, 23, 12).getTime()
  const thisKey = '2026-12-21'
  const week = (more: Partial<WeekPart> = {}): WeekPart => ({ kind: 'week', goal: 4, from: '2026-01-05', now: { week: thisKey, done: 0, goal: 4 }, past: {}, ...more })

  it('runs Monday to Sunday, clock changes and all', () => {
    expect(weekKey(now)).toBe(thisKey)
    expect(weekKey(new Date(2026, 11, 21).getTime())).toBe(thisKey)
    expect(weekKey(new Date(2026, 11, 20, 23, 59).getTime())).toBe('2026-12-14')
    expect(weekAfter('2026-12-28')).toBe('2027-01-04')
    for (let key = '2026-01-05', i = 0; i < 60; i++) {
      const next = weekAfter(key)
      expect(spanOf(key)[1]).toBe(spanOf(next)[0])
      expect(weekKey(spanOf(key)[0])).toBe(key)
      key = next
    }
  })

  it('closes the weeks that ended, once', () => {
    const before = week({ now: { week: '2026-12-07', done: 1, goal: 4 } })
    const after = weekPartAt(before, (from) => ({ done: from === spanOf('2026-12-07')[0] ? 4 : 1, goal: 4 }), now)
    expect(after.past).toEqual({ '2026-12-07': 'made', '2026-12-14': 'missed' })
    expect(after.now).toEqual({ week: thisKey, done: 1, goal: 4 })
    // Whatever turns up later, those stay.
    expect(weekPartAt(after, () => ({ done: 9, goal: 4 }), now).past).toEqual(after.past)
  })

  it('costs nothing to join late or sit out', () => {
    const old = { week: '2026-12-14', done: 0, goal: 4 }
    const none = () => ({ done: 0, goal: 4 })
    expect(weekPartAt(week({ now: old, away: true }), none, now).past).toEqual({ '2026-12-14': 'out' })
    expect(weekPartAt(week({ now: old, from: thisKey }), none, now).past).toEqual({ '2026-12-14': 'out' })
    expect(countsFrom(now)).toBe('2026-12-28')
    expect(countsFrom(new Date(2026, 11, 21, 8).getTime())).toBe(thisKey)
  })

  it('says how this week is going', () => {
    expect(thisWeek(week(), now)).toBe('going')
    expect(thisWeek(week({ now: { week: thisKey, done: 4, goal: 4 }, away: true }), now)).toBe('made')
    expect(thisWeek(week({ away: true }), now)).toBe('out')
    expect(thisWeek(week({ now: { week: '2026-12-14', done: 4, goal: 4 } }), now)).toBe('unheard')
  })

  it('counts weeks everyone made in a row', () => {
    const all = { '2026-11-30': 'missed', '2026-12-07': 'made', '2026-12-14': 'made' } as const
    expect(streakOf([week({ past: all }), week({ past: { ...all } })], now)).toBe(2)
    expect(streakOf([week({ past: all }), week({ past: { ...all, '2026-12-14': 'missed' } })], now)).toBe(0)
    // Sitting one out doesn't break it.
    expect(streakOf([week({ past: all }), week({ past: { ...all, '2026-12-14': 'out' } })], now)).toBe(2)
    // Nor does a week everyone sat out, or a phone that hasn't said.
    expect(streakOf([week({ past: { ...all, '2026-12-14': 'out' } }), week({ past: { ...all, '2026-12-14': 'out' } })], now)).toBe(1)
    expect(streakOf([week({ past: all }), week({ past: { '2026-12-07': 'made' } })], now)).toBe(1)
  })

  it('adds this week as soon as everyone is done, and takes two', () => {
    const done = { week: thisKey, done: 4, goal: 4 }
    const past = { '2026-12-14': 'made' } as const
    expect(streakOf([week({ past, now: done }), week({ past, now: done })], now)).toBe(2)
    expect(streakOf([week({ past, now: done }), week({ past })], now)).toBe(1)
    expect(streakOf([week({ past, now: done })], now)).toBe(0)
    expect(streakOf([], now)).toBe(0)
  })

  it('does not hold weeks from before someone joined against anyone', () => {
    const past = { '2026-12-07': 'made', '2026-12-14': 'made' } as const
    expect(streakOf([week({ past }), week({ past }), week({ past: { '2026-12-14': 'made' } })], now)).toBe(2)
  })
})

describe('calling a shot', () => {
  const shot = (guess: number, reps?: number): ShotPart => ({ kind: 'shot', workout: 'w', slotId: 's', index: 2, exerciseId: 'squat', weight: 200, planned: 1, guess, calledAt: 0, ...(reps !== undefined ? { reps } : {}) })

  it('goes to the closest, then to more reps', () => {
    expect(compareShots(shot(4, 4), shot(5, 3))).toBe('win')
    expect(compareShots(shot(2, 5), shot(5, 4))).toBe('loss')
    expect(compareShots(shot(5, 5), shot(1, 1))).toBe('win')
    expect(compareShots(shot(5, 4), shot(3, 4))).toBe('tie')
    expect(compareShots(shot(5, 4), shot(3))).toBeUndefined()
  })

  it('counts at the weight they called, or more', () => {
    expect(shotResult(shot(3), { weight: 200, reps: 3 }, false)).toEqual({ reps: 3, void: undefined })
    expect(shotResult(shot(3), { weight: 195, reps: 3 }, false)).toEqual({ reps: undefined, void: true })
    expect(shotResult(shot(3), undefined, false)).toEqual({ reps: undefined, void: undefined })
    expect(shotResult(shot(3), undefined, true)).toEqual({ reps: undefined, void: true })
  })
})

it('adds up a record, duels and shots apart, under the latest name', () => {
  const r = (kind: 'duel' | 'shot', outcome: 'win' | 'loss' | 'tie', against: string, name: string, at: number) => ({ kind, outcome, against, name, at })
  const { total, people } = tallyOf([r('duel', 'win', 'b', 'Bobby', 2), r('duel', 'loss', 'b', 'Bo', 1), r('shot', 'tie', 'c', 'Cy', 3)])
  expect(total).toEqual({ duel: { win: 1, loss: 1, tie: 0 }, shot: { win: 0, loss: 0, tie: 1 } })
  expect(people.map((p) => [p.name, p.duel.win])).toEqual([
    ['Bobby', 1],
    ['Cy', 0],
  ])
})

// ── On phones, against the pretend server ──────────────────────────────────

/** A Monday morning. */
const NOW = new Date(2026, 5, 1, 9).getTime()
let garage: Garage
let ann: GaragePhone
let bo: GaragePhone
let cy: GaragePhone
let group: string
let clock: number

const meet = (...phones: GaragePhone[]) => garage.meet(++clock, ...(phones.length ? phones : [ann, bo, cy]))
const look = (p: GaragePhone) => loadChallenges(p.me, p.db, clock)
const duelOn = async (p: GaragePhone) => (await look(p)).duels[0]
const results = async (p: GaragePhone) => (await look(p)).results
const bench = async (p: GaragePhone, reps: number, dayId = 'd1') => {
  await doWorkout(p.db, [{ profileId: p.me, dayId, star: reps }], (clock += 1_000))
  clock += 1_000
}

beforeEach(async () => {
  clock = NOW
  garage = new Garage()
  ann = await garage.person('Ann')
  bo = await garage.person('Bo', lifts(150, 200, 90, 250))
  cy = await garage.person('Cy', lifts(100, 150, 60, 200))
  group = await createGroup('Garage', ann.db)
  await invite(group, { name: 'Bo', email: 'bo@example.com' }, ann.db)
  await invite(group, { name: 'Cy', email: 'cy@example.com' }, ann.db)
  await meet()
  for (const p of [bo, cy]) await acceptInvitation(group, p.db)
  await meet()
  garage.refused = 0
})
afterEach(() => expect(garage.refused).toBe(0))

describe('a duel between two phones', () => {
  const endsAt = NOW + 60 * DAY
  const ask = (goal = 240) => askDuel({ to: bo.account, exerciseId: 'bench-press', goal, endsAt }, ann.db, ++clock)

  it('starts when they say yes, each with a goal of their own, and everyone sees it', async () => {
    const id = await ask()
    await meet()
    expect(await duelOn(bo)).toMatchObject({ state: 'asked', from: { name: 'Ann', goal: 240, start: { e1rm: 222 } } })
    await acceptDuel(id, 180, bo.db, ++clock)
    const accepted = clock
    await meet()
    for (const p of [ann, bo, cy]) {
      expect(await duelOn(p)).toMatchObject({ state: 'running', from: { start: { at: accepted } }, to: { goal: 180, start: { e1rm: 167, at: accepted } } })
    }
  })

  it('needs a goal above where they are, time to train, and one at a time', async () => {
    await expect(ask(220)).rejects.toThrow('Aim for 225 or more')
    await expect(askDuel({ to: bo.account, exerciseId: 'bench-press', goal: 240, endsAt: NOW + DAY }, ann.db, clock)).rejects.toThrow('two weeks')
    await expect(askDuel({ to: bo.account, exerciseId: 'plank', goal: 240, endsAt }, ann.db, clock)).rejects.toThrow('nothing to go by')
    await ask()
    await expect(ask()).rejects.toThrow('already')
    await meet()
    await expect(askDuel({ to: ann.account, exerciseId: 'bench-press', goal: 200, endsAt }, bo.db, clock)).rejects.toThrow('already')
  })

  it('can be turned down, and cleared away', async () => {
    const id = await ask()
    await meet()
    await declineDuel(id, bo.db, ++clock)
    await meet()
    expect((await duelOn(ann))?.state).toBe('declined')
    await clearDuel(id, ann.db, clock)
    await meet()
    expect(garage.rows('challenges')).toEqual([])
  })

  it('follows training after each workout, not during one, and ends on its own', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await meet()
    const session = await startSession([{ profileId: ann.me, dayId: 'd1' }], 'home', ann.db, ++clock)
    const entry = (await ann.db.entries.where('sessionId').equals(session).first())!
    const slot = (await planFor(ann.db, ann.me, entry.id)).slots[0]!
    const [index, set] = [...slot.sets.entries()].find(([, s]) => s.progression)!
    await logSet(setFromPlan(entry, slot, index, set, { weight: set.weight!, reps: 10 }), undefined, ann.db, ++clock)
    await meet()
    expect((await duelOn(bo))?.from?.best).toBeUndefined()
    await finishSession(session, ann.db, ++clock)
    await meet()
    expect((await duelOn(bo))?.from?.best).toBeGreaterThanOrEqual(240)

    clock = endsAt + 1
    await meet(ann, cy)
    // Bo's phone was off that day.
    expect((await duelOn(cy))?.state).toBe('waiting')
    expect(await results(ann)).toEqual([])
    await meet()
    expect(await results(ann)).toMatchObject([{ outcome: 'win', name: 'Bo', mine: { aimed: 240 }, theirs: { aimed: 180 }, fixed: true }])
    expect(await results(bo)).toMatchObject([{ outcome: 'loss', name: 'Ann' }])
    expect(await results(cy)).toEqual([])
  })

  it('stays decided when an old set is corrected after', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await meet()
    await bench(ann, 10)
    clock = endsAt + 1
    await meet()
    await seeResults((await results(ann)).map((r) => r.id), ann.db)
    await ann.db.sets.toCollection().modify((s: SetRow) => void (s.reps = 1))
    clock += DAY
    await meet()
    expect(await results(ann)).toMatchObject([{ outcome: 'win', seen: true }])
    expect(await results(bo)).toMatchObject([{ outcome: 'loss' }])
  })

  it('counts quitting as a loss, on both phones', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await meet()
    await quitDuel(id, bo.db, ++clock)
    await meet()
    expect(await results(ann)).toMatchObject([{ outcome: 'win', quit: 'them' }])
    expect(await results(bo)).toMatchObject([{ outcome: 'loss', quit: 'me' }])
  })

  it('can be paused by either, and only taken up again by whoever did', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await meet()
    const from = ++clock
    await pauseDuel(id, true, bo.db, from)
    await meet()
    expect(await duelOn(ann)).toMatchObject({ state: 'paused', pausedBy: [bo.account] })
    await pauseDuel(id, false, ann.db, clock)
    await meet()
    expect((await duelOn(ann))?.state).toBe('paused')
    clock = from + 20 * DAY
    await pauseDuel(id, false, bo.db, clock)
    await meet()
    expect(await duelOn(ann)).toMatchObject({ state: 'running', endsAt: endsAt + 20 * DAY })
  })

  it('has no result when someone leaves the group, but keeps the ones there are', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await meet()
    await quitDuel(id, bo.db, ++clock)
    await meet()
    const again = await askDuel({ to: bo.account, exerciseId: 'squat', goal: 300, endsAt }, ann.db, ++clock)
    await meet()
    await acceptDuel(again, 250, bo.db, ++clock)
    await meet()
    await leaveGroup(group, bo.db)
    await meet()
    const squat = (await look(ann)).duels.find((d) => d.terms.id === again)
    expect(squat?.state).toBe('off')
    expect(await results(ann)).toHaveLength(1)
    expect(await results(bo)).toHaveLength(1)
    expect(garage.rows('challenges').every((r) => r['owner'] === ann.account)).toBe(true)
    await endGroup(group, ann.db)
    await meet()
    expect(garage.rows('challenges')).toEqual([])
    expect(await look(ann)).toMatchObject({ state: 'none', results: [{ outcome: 'win' }] })
  })

  it('clears old ones out of the group, and keeps the record', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await meet()
    clock = endsAt + 1
    await meet()
    clock = endsAt + KEEP_MS + DAY
    await meet()
    expect(garage.rows('challenges')).toEqual([])
    expect(await results(ann)).toMatchObject([{ outcome: 'tie' }])
  })

  it('shares nothing but the goal, the start and how far along they are', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await bench(bo, 5)
    await meet()
    const mine = garage.rows('challenges').find((r) => r['owner'] === bo.account)!
    expect(Object.keys(mine).sort()).toEqual(
      ['acceptedAt', 'at', 'best', 'color', 'goal', 'id', 'kind', 'name', 'owner', 'profileId', 'realmId', 'start', 'terms', 'version'].sort(),
    )
  })

  it('is in a backup once it is over, and only their own side of the group', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await quitDuel(id, bo.db, ++clock)
    await meet()
    const file = await exportBackup(ann.db)
    expect(file.tables['results']).toHaveLength(1)
    expect(file.tables['challenges']).toBeUndefined()
    expect(JSON.stringify(file.tables['results'])).not.toContain(bo.account)
  })

  it('knows where someone would start from', async () => {
    expect(await loadStand(ann.me, 'bench-press', endsAt, ann.db, clock)).toMatchObject({ e1rm: 222, rough: true })
  })
})

describe('the group week on phones', () => {
  it('counts planned workouts, and closes the week on its own', async () => {
    await joinWeeks(2, ann.db, ++clock)
    await joinWeeks(1, bo.db, clock)
    await bench(ann, 2)
    await bench(bo, 2)
    await meet()
    const [mine, theirs] = (await look(ann)).weeks
    expect(mine).toMatchObject({ name: 'Ann', now: { done: 1, goal: 2 } })
    expect(theirs).toMatchObject({ name: 'Bo', now: { done: 1, goal: 1 } })
    await bench(ann, 2, 'd2')
    await meet()
    expect(streakOf((await look(cy)).weeks, clock)).toBe(1)
    clock += 7 * DAY
    await meet()
    expect((await look(cy)).weeks.map((w) => Object.values(w.past))).toEqual([['made'], ['made']])
    expect(streakOf((await look(cy)).weeks, clock)).toBe(1)
    clock += 7 * DAY
    await meet()
    expect(streakOf((await look(cy)).weeks, clock)).toBe(0)
  })

  it('leaves out an extra day', async () => {
    await joinWeeks(1, ann.db, ++clock)
    const id = await startSession([{ profileId: ann.me, extra: {} }], 'home', ann.db, ++clock)
    await finishSession(id, ann.db, ++clock)
    await meet()
    expect((await look(ann)).weeks[0]?.now.done).toBe(0)
  })

  it('can be sat out, taken up again, changed and left', async () => {
    await joinWeeks(4, ann.db, ++clock)
    await sitOut(true, ann.db, ++clock)
    clock += 7 * DAY + DAY
    await meet()
    expect((await look(bo)).weeks[0]).toMatchObject({ away: true, past: { '2026-06-01': 'out' } })
    await sitOut(false, ann.db, ++clock)
    await setWeekGoal(3, ann.db, ++clock)
    await meet()
    const [back] = (await look(bo)).weeks
    expect(back).toMatchObject({ goal: 3, from: '2026-06-15', now: { goal: 3 } })
    expect(back?.away).toBeUndefined()
    await leaveWeeks(ann.db)
    await meet()
    expect((await look(bo)).weeks).toEqual([])
  })
})

describe('shots in a workout together', () => {
  const start = async () => {
    await startSession([{ profileId: ann.me, dayId: 'd1' }], 'home', ann.db, ++clock)
    await meet()
    await joinWorkout({ profileId: bo.me, dayId: 'd1' }, (await loadTogether(bo.db, clock)).joinable[0]!, true, bo.db, ++clock)
    await meet()
  }
  const star = async (p: GaragePhone) => {
    const session = (await activeSession(p.db))!
    const entry = (await p.db.entries.where('sessionId').equals(session.id).first())!
    const slot = (await planFor(p.db, p.me, entry.id)).slots[0]!
    const index = slot.sets.findIndex((s) => s.progression)
    return { session, entry, slot, index, set: slot.sets[index]! }
  }
  const call = async (p: GaragePhone, guess: number) => {
    const { slot, index, set } = await star(p)
    await callShot({ slotId: slot.slotId, index, exerciseId: slot.exerciseId, weight: set.weight!, planned: set.reps, guess }, p.db, ++clock)
  }
  const lift = async (p: GaragePhone, reps: number, lighter = 0) => {
    const { entry, slot, index, set } = await star(p)
    return (await logSet(setFromPlan(entry, slot, index, set, { weight: set.weight! - lighter, reps }), undefined, p.db, ++clock))!
  }
  const finish = async (p: GaragePhone) => finishSession((await activeSession(p.db))!.id, p.db, ++clock)

  it('is decided once both are done, and goes on both records', async () => {
    await start()
    await call(ann, 4)
    await meet()
    expect((await loadShots(bo.db)).others).toMatchObject([{ name: 'Ann', guess: 4 }])
    await call(bo, 2)
    await lift(ann, 4)
    await meet()
    expect((await loadShots(bo.db)).others).toMatchObject([{ reps: 4 }])
    await lift(bo, 3)
    await finish(ann)
    await meet()
    await finish(bo)
    await meet()
    expect(await results(ann)).toMatchObject([{ kind: 'shot', outcome: 'win', mine: { aimed: 4, got: 4 }, theirs: { aimed: 2, got: 3 } }])
    expect(await results(bo)).toMatchObject([{ kind: 'shot', outcome: 'loss' }])
    expect(await results(cy)).toEqual([])
  })

  it('follows an Undo, and is locked once the set is done', async () => {
    await start()
    await call(ann, 4)
    await call(ann, 5)
    const set = await lift(ann, 5)
    await meet()
    await expect(call(ann, 6)).rejects.toThrow('done already')
    await uncallShot(ann.db)
    expect((await loadShots(ann.db)).mine).toMatchObject({ guess: 5, reps: 5 })
    await deleteSets([set], ann.db)
    await meet()
    expect((await loadShots(ann.db)).mine?.reps).toBeUndefined()
    await uncallShot(ann.db)
    await meet()
    expect(garage.rows('challenges')).toEqual([])
  })

  it('does not count when it is never done, or done lighter', async () => {
    await start()
    await call(ann, 4)
    await call(bo, 2)
    await lift(bo, 2, 10)
    await finish(ann)
    await finish(bo)
    await meet()
    expect(garage.rows('challenges').map((r) => r['void'])).toEqual([true, true])
    expect(await results(ann)).toEqual([])
  })
})
