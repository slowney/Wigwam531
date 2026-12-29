import { liveQuery } from 'dexie'
import { describe, expect, it, vi } from 'vitest'
import { exportBackup, loadBackupState } from '../src/db/backup.ts'
import { live, setSetting, type WigwamDb } from '../src/db/db.ts'
import { loadChallenges, loadShots, loadStand } from '../src/db/challenges.ts'
import { loadNotices, setTellsBests, setWants } from '../src/db/notices.ts'
import { loadConditioning, saveConditioning } from '../src/db/conditioning.ts'
import { loadDefaults, saveRestTimes } from '../src/db/defaults.ts'
import { loadFollowDay } from '../src/db/followDay.ts'
import { followGroup, loadFollowed, loadFollowPreview, loadProgramNews } from '../src/db/following.ts'
import { loadGoals } from '../src/db/goals.ts'
import { acceptInvitation, createGroup, invite, loadGroupState, loadLeader, loadLostGroup } from '../src/db/group.ts'
import { loadCalendar, loadPastWorkout, loadPastWorkouts } from '../src/db/history.ts'
import { loadMilestones } from '../src/db/milestones.ts'
import { exerciseUse } from '../src/db/library.ts'
import { loadHome, loadStart, loadWeekPage, loadWeekToStart } from '../src/db/overview.ts'
import { exportPerson, loadOthers, loadOwner, markHandedOver } from '../src/db/owner.ts'
import { loadProgram } from '../src/db/profiles.ts'
import { loadLift, loadTraining } from '../src/db/progress.ts'
import { loadReview, loadReviewBlocks } from '../src/db/review.ts'
import { setActiveProfile } from '../src/db/screen.ts'
import { exportSets } from '../src/db/spreadsheet.ts'
import { loadTogether } from '../src/db/together.ts'
import { startSession } from '../src/db/sessions.ts'
import { loadWorkout } from '../src/db/workout.ts'
import { NSUNS_4DAY } from '../src/data/presets.ts'
import { findScheme } from '../src/data/schemes.ts'
import type { NowTraining } from '../src/engine/together.ts'
import { Garage } from './garage.ts'
import { addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

const theirDay: NowTraining = {
  version: 1, profileId: 'x', name: 'Ann', color: '#fff', workout: 'w', startedAt: 0, dayId: 'd4', day: 'Day 4', picks: [], supersets: [], exercises: [],
  plan: { of: { profileId: 'x', name: 'Ann' }, day: NSUNS_4DAY.days[3]!, schemes: ['nsuns-t1-deadlift', 'nsuns-t2-front-squat'].map((id) => findScheme(id)!), weekType: 'normal', waveIndex: 0, weeksRun: {} },
}

// A screen that doesn't notice a change is the worst kind of bug here: the
// set is saved, the screen says it isn't, and it gets logged again.
describe('what the screens load', () => {
  type Change = (db: WigwamDb, ids: { lead: string; past: string; now: string }) => Promise<unknown>
  const aSet: Change = async (db, { lead, now }) => {
    const set = (await db.sets.toCollection().first())!
    const entry = (await db.entries.where('sessionId').equals(now).first())!
    await db.sets.add({ ...set, id: 'new', profileId: lead, sessionId: now, entryId: entry.id, weekId: entry.weekId, exerciseId: 'squat', warmup: false })
  }
  const renamed: Change = (db, { lead }) => db.profiles.update(lead, { name: 'Renamed' })
  const skipped: Change = async (db) => db.weeks.toCollection().modify((w) => void (w.days = { ...w.days, d4: 'skipped' }))
  const rated: Change = async (db, { past }) => db.entries.where('sessionId').equals(past).modify({ rating: 5 })
  const relabelled: Change = async (db, { past }) => db.entries.where('sessionId').equals(past).modify({ label: 'Leg day' })
  const switched: Change = (db, { lead }) => db.programs.update(lead, { updatedAt: 99 })

  const walked: Change = (db, { lead }) => saveConditioning(lead, { id: 'c', activity: 'walk', effort: 'easy', minutes: 30, at: 5_000 }, db)

  const cases: Array<[string, (db: WigwamDb, ids: { lead: string; past: string }) => unknown, Change]> = [
    ['the workout, by a set', (db) => loadWorkout(undefined, db), aSet],
    ['the workout, by a setting', (db) => loadWorkout(undefined, db), (db) => saveRestTimes({ heavy: 200 }, db)],
    ['the workout, by what this phone shows', (db) => loadWorkout(undefined, db), (db, { now }) => setActiveProfile(now, 'someone', db)],
    ['Home', (db, { lead }) => loadHome(lead, db), skipped],
    ['conditioning', (db, { lead }) => loadConditioning(lead, db), walked],
    ['conditioning, by a finished day', (db, { lead }) => loadConditioning(lead, db), skipped],
    ['Home, by conditioning', (db, { lead }) => loadHome(lead, db), walked],
    ['Start workout', (db, { lead }) => loadStart(lead, db), skipped],
    ['someone else’s day', (db, { lead }) => loadFollowDay(lead, theirDay, db), skipped],
    ['someone else’s day, by a set', (db, { lead }) => loadFollowDay(lead, theirDay, db), aSet],
    ['the week page', (db, { lead }) => loadWeekPage(lead, db), skipped],
    ['the week page, by a set', (db, { lead }) => loadWeekPage(lead, db), aSet],
    ['Start Week', (db, { lead }) => loadWeekToStart(lead, db), skipped],
    ['Progress', (db, { lead }) => loadTraining(lead, db), aSet],
    ['an exercise', (db, { lead }) => loadLift(lead, 'squat', db), aSet],
    ['a finished workout', (db, { past }) => loadPastWorkout(past, db), rated],
    ['the list of workouts', (db, { lead }) => loadPastWorkouts(lead, 5, db), relabelled],
    ['the calendar', (db, { lead }) => loadCalendar(lead, db), relabelled],
    ['the calendar, by conditioning', (db, { lead }) => loadCalendar(lead, db), walked],
    ['milestones', (db, { lead }) => loadMilestones(lead, db), aSet],
    ['the review', (db, { lead }) => loadReview(lead, 0, db), skipped],
    ['what there is to review', (db, { lead }) => loadReviewBlocks(lead, db), skipped],
    ['the spreadsheet', (db, { lead }) => exportSets(lead, db), aSet],
    ['whose phone it is', (db) => loadOwner(db), renamed],
    ['who else is on it', (db) => loadOthers(db), (db, { lead }) => markHandedOver(lead, db, 5)],
    ['a program', (db, { lead }) => loadProgram(lead, db), switched],
    // A backup is made ready before it's asked for, so this one matters most.
    ['a backup', (db) => exportBackup(db), aSet],
    ['a file for one person', (db, { lead }) => exportPerson(lead, db), aSet],
    ['the backup reminder', (db) => loadBackupState(db), (db) => setSetting('lastBackupAt', 5, db)],
    ['goals', (db, { lead }) => loadGoals(lead, db), aSet],
    ['where a duel would start', (db, { lead }) => loadStand(lead, 'squat', Date.now() + 1e9, db), aSet],
    [
      'the record',
      (db, { lead }) => loadChallenges(lead, db),
      (db, { lead }) =>
        db.results.add({ id: 'r', profileId: lead, kind: 'duel', outcome: 'win', against: 'x', name: 'X', exerciseId: 'squat', mine: { aimed: 1 }, theirs: { aimed: 1 }, at: 1 }),
    ],
    ['where an exercise is used', (db) => exerciseUse('squat', db), aSet],
    ['the defaults', (db) => loadDefaults(db), (db) => saveRestTimes({ main: 45 }, db)],
  ]

  it.each(cases)('keeps up: %s', async (_, load, change) => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 300, 120, 400))
    const past = await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 3 }], 1_000)
    const now = await startSession([{ profileId: lead, dayId: 'd2' }], 'home', db, 2_000)
    let runs = 0
    const watching = liveQuery(live(() => load(db, { lead, past }))).subscribe(() => runs++)
    await vi.waitFor(() => expect(runs).toBe(1), 5_000)
    await change(db, { lead, past, now })
    await vi.waitFor(() => expect(runs).toBeGreaterThan(1), 2_000)
    watching.unsubscribe()
  })

  type GroupChange = (db: WigwamDb, ids: { me: string }) => Promise<unknown>
  const card: GroupChange = (db, { me }) => db.cards.filter((c) => c.profileId !== me).modify({ name: 'Anna' })
  const program: GroupChange = (db) => db.programs.toCollection().modify((p) => void (p.program = { ...p.program!, name: 'Another' }))
  const shared: GroupChange = (db) => db.sharedPrograms.toCollection().modify((p) => void (p.program = { ...p.program, name: 'Another' }))
  const inGroup: Array<[string, (db: WigwamDb, ids: { me: string; group: string }) => unknown, GroupChange]> = [
    ['the group', (db, { me }) => loadGroupState(me, db), card],
    ['the group, by who is in it', (db, { me }) => loadGroupState(me, db), (db) => db.table('members').toCollection().modify({ name: 'Someone' })],
    ["the leader's name", (db, { me }) => loadLeader(me, db), card],
    ['what the leader changed', (db, { me }) => loadProgramNews(me, db), program],
    ['a followed program', (db, { me }) => loadFollowed(me, db), shared],
    ['a look at the program before following it', (db, { me, group }) => loadFollowPreview(me, group, db), shared],
    [
      'who is training',
      (db) => loadTogether(db),
      async (db) => {
        const { realmId, profileId } = (await db.cards.toArray())[0]!
        const training = { realmId, profileId, name: 'Ann', color: '#fff', version: 1, workout: 'w', startedAt: Date.now(), dayId: 'd1', day: 'Day 1', picks: [], supersets: [], exercises: [] }
        await db.nowTraining.add({ ...training, id: 'x', at: Date.now() })
      },
    ],
    [
      'challenges',
      (db, { me }) => loadChallenges(me, db),
      async (db) => {
        const { realmId, profileId } = (await db.cards.toArray())[0]!
        const who = { realmId, profileId, name: 'Ann', color: '#fff', version: 1, at: 1 }
        const now = { week: '2026-06-01', done: 1, goal: 2 }
        await db.challenges.add({ ...who, id: `${realmId}/weeks/x`, kind: 'week', goal: 2, from: '2026-06-01', now, past: {} })
      },
    ],
    [
      'shots',
      (db) => loadShots(db),
      async (db, { me }) => startSession([{ profileId: me, dayId: 'd1' }], 'home', db, 5),
    ],
    ['notifications', (db, { me }) => loadNotices(me, db), (db, { me }) => setTellsBests(me, false, db)],
    ['notifications, by choosing them', (db, { me }) => loadNotices(me, db), (db) => setWants(['bests'], { id: 'x', endpoint: 'https://x.test', p256dh: 'p', auth: 'a' }, db)],
    ['a group that is gone', (db) => loadLostGroup(db), (db) => setSetting('lostGroup', true, db)],
  ]

  it.each(inGroup)('keeps up: %s', async (_, load, change) => {
    const garage = new Garage()
    const [ann, bo] = [await garage.person('Ann'), await garage.person('Bo')]
    const group = await createGroup('Garage', ann.db)
    await invite(group, { name: 'Bo', email: 'bo@example.com' }, ann.db)
    await garage.meet(1, ann, bo)
    await acceptInvitation(group, bo.db)
    await garage.meet(2, ann, bo)
    await followGroup(bo.me, group, false, bo.db, 3)
    let runs = 0
    const watching = liveQuery(live(() => load(bo.db, { me: bo.me, group }))).subscribe(() => runs++)
    await vi.waitFor(() => expect(runs).toBe(1), 5_000)
    await change(bo.db, { me: bo.me })
    await vi.waitFor(() => expect(runs).toBeGreaterThan(1), 2_000)
    watching.unsubscribe()
  })

  it('goes through useLive, which hands Dexie a function it can follow', () => {
    const files = import.meta.glob<string>('../src/ui/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
    const direct = Object.keys(files).filter((f) => files[f]!.includes('useLiveQuery'))
    expect(direct).toEqual(['../src/ui/hooks.ts'])
  })
})
