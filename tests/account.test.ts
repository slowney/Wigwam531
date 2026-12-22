import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOME_GYM } from '../src/data/gym.ts'
import { findScheme } from '../src/data/schemes.ts'
import {
  bringSignIn,
  compare,
  fillAccount,
  leaveAccount,
  loadAccountStatus,
  moveToAccount,
  needsAttention,
  rejoinAccount,
  signInProblem,
  syncOf,
  trainingIn,
  whatBlocks,
  type AccountStatus,
} from '../src/db/account.ts'
import { backupReminder, exportBackup, importBackup, loadBackupState, type BackupFile } from '../src/db/backup.ts'
import { accountToDelete, usesAccount } from '../src/db/connection.ts'
import { getSetting, GROUP_TABLES, hasOwnIds, setSetting, TABLES, UNSYNCED, type WigwamDb } from '../src/db/db.ts'
import { loadDefaults, resetDefaults, saveRestTimes, saveWarmups } from '../src/db/defaults.ts'
import { loadGym, resetGym, setPlates } from '../src/db/gyms.ts'
import { addCustomExercise, deleteCustomExercise, loadCustomExercises, updateCustomExercise, type NewExercise } from '../src/db/library.ts'
import { claimPhone, loadOwner } from '../src/db/owner.ts'
import { forAccount, whoseFile } from '../src/db/person.ts'
import { planExtraDay } from '../src/db/plans.ts'
import { addBodyweight, loadProgram, loadTms } from '../src/db/profiles.ts'
import { deleteTemplate, loadTemplates, overrideSlot, renameTemplate, saveTemplate } from '../src/db/programs.ts'
import { deleteSavedDay, loadSavedDays, saveDay } from '../src/db/savedDays.ts'
import { deleteScheme, loadCustomSchemes, saveScheme } from '../src/db/schemes.ts'
import { ensureSeeded } from '../src/db/seed.ts'
import { startSession } from '../src/db/sessions.ts'
import { addFollower, addLeader, doWorkout, freshDb, lifts } from './helpers.ts'
import { freshAccount } from './phones.ts'

const DAY = 86_400_000
const online = async () => {}

const RAISE: NewExercise = {
  name: 'Y raise',
  load: 'cable',
  extraEquipment: [],
  pattern: 'isolation',
  primary: ['sideDelts'],
  secondary: [],
  sets: 3,
  reps: [12, 15],
  seconds: false,
  tags: [],
  lowerBack: false,
}

/** Someone's phone, with a bit of everything that could be on it. */
async function aPhone(name = 'Lead') {
  const db = freshDb()
  const me = await addLeader(db, name, lifts(200, 250, 120, 300))
  await ensureSeeded(db)
  await doWorkout(db, [{ profileId: me, dayId: 'd1', star: 4 }], DAY)
  await doWorkout(db, [{ profileId: me, dayId: 'd2', star: 3 }], 2 * DAY)
  await addBodyweight(me, 150, db, DAY)
  const exercise = await addCustomExercise(RAISE, db, 5)
  const scheme = await saveScheme({ name: 'Triples', kind: 'range', sets: 4, reps: [3, 5] }, db, 5)
  const template = await saveTemplate((await loadProgram(me, db))!, 'Mine', db, 5)
  const saved = await saveDay(await planExtraDay(me, db, 3 * DAY), { name: 'Arms', items: [{ exerciseId: exercise.id, sets: 3, reps: [10, 12] }] }, db, 5)
  await saveRestTimes({ heavy: 240 }, db)
  await setPlates(45, 3, db)
  return { db, me, exercise: exercise.id, scheme, template, saved }
}

const text = async (db: WigwamDb, but: string[] = ['settings']) => {
  const { tables } = await exportBackup(db, 0)
  return Object.fromEntries(Object.entries(tables).filter(([name]) => !but.includes(name)))
}

/** Every id the server would see, by table. Those with a # are each person's own there. */
function idsOf(file: BackupFile): Set<string> {
  return new Set(
    TABLES.filter((t) => t !== 'settings').flatMap((t) =>
      (file.tables[t] as Array<Record<string, string>>).map((r) => `${t} ${t === 'programs' ? r['profileId'] : t === 'ratings' ? `${r['profileId']} ${r['exerciseId']}` : r['id']}`),
    ),
  )
}

/** A garage that all logged on one phone. */
async function aGroup() {
  const db = freshDb()
  const ann = await addLeader(db, 'Ann', lifts(200, 250, 120, 300))
  const bo = await addFollower(db, 'Bo', ann, lifts(150, 200, 90, 250))
  await ensureSeeded(db)
  await doWorkout(db, [{ profileId: ann, dayId: 'd1', star: 4 }, { profileId: bo, dayId: 'd1', star: 5 }], DAY)
  await addCustomExercise(RAISE, db, 5)
  return { db, ann, bo }
}

describe('what goes into an account', () => {
  it('has no id that someone else could have too', async () => {
    const { db, ann, bo } = await aGroup()
    const old = await exportBackup(db)
    // The same old backup on two phones, and each of them says whose it is.
    const files: BackupFile[] = []
    for (const me of [ann, bo]) {
      const phone = freshDb()
      await importBackup(old, phone)
      await claimPhone(me, phone)
      files.push(forAccount(await exportBackup(phone), me))
    }
    const [anns, bos] = files.map(idsOf)
    const shared = [...anns!].filter((id) => bos!.has(id))
    expect(shared.length).toBeGreaterThan(1)
    expect(shared.filter((id) => !id.split(' ')[1]!.startsWith('#'))).toEqual([])
    // The workout they did together really is on both.
    expect(files[0]!.tables['sessions']).toHaveLength(1)
    expect(files[1]!.tables['sessions']).toHaveLength(1)
  })

  it('is only theirs, and a follower brings the program they were running', async () => {
    const { db, ann, bo } = await aGroup()
    await overrideSlot(bo, 'd1-t1', { schemeId: 'nsuns-t1-bench' }, db).catch(() => {})
    const running = await loadProgram(bo, db)
    const file = forAccount(await exportBackup(db), bo)
    expect(JSON.stringify(file.tables)).not.toContain(ann)
    const account = freshAccount()
    await importBackup(await exportBackup(db).then((f) => ({ ...f, tables: { ...f.tables, settings: [{ key: 'owner', value: bo }] } })), account)
    expect(await loadProgram(bo, account)).toEqual(running)
    expect((await loadOwner(account)).me?.name).toBe('Bo')
    expect((await loadOwner(account)).others).toEqual([])
  })

  it('is the same however often it goes round', async () => {
    const { db, me } = await aPhone()
    const once = forAccount(await exportBackup(db), me)
    expect(forAccount(once, me).tables).toEqual(once.tables)
  })

  it('takes rest times and warm-ups from where older versions kept them', async () => {
    const { db } = await aPhone()
    await db.gyms.update('home', { rest: undefined })
    await setSetting('restTimes', { heavy: 300, main: 100, accessory: 50 }, db)
    await setSetting('warmups', { barReps: 0, steps: [] }, db)
    const account = freshAccount()
    await fillAccount(db, account, online)
    expect(await loadDefaults(account)).toEqual({ rest: { heavy: 300, main: 100, accessory: 50 }, warmups: { barReps: 0, steps: [] } })
    // Settings never leave the phone, so they can't be what holds them.
    expect((await account.settings.toArray()).map((s) => s.key)).toEqual(['owner'])
  })
})

describe('an account in use', () => {
  it('keeps to its own ids whatever is added, changed or deleted', async () => {
    const db = freshAccount()
    await importBackup(await exportBackup((await aPhone()).db), db)
    await ensureSeeded(db)
    const me = (await loadOwner(db)).me!.id
    const raw = async () =>
      (await Promise.all(TABLES.filter(hasOwnIds).map(async (t) => (await db.table(t).toCollection().primaryKeys()).map(String)))).flat()
    const wrong = async () => (await raw()).filter((id) => !id.startsWith('#') || id.startsWith('##'))
    const before = (await raw()).length

    const exercise = await addCustomExercise({ ...RAISE, name: 'Curl' }, db)
    await updateCustomExercise(exercise.id, { ...RAISE, name: 'Curls' }, db)
    const scheme = await saveScheme({ name: 'Fives', kind: 'range', sets: 5, reps: [5, 5] }, db)
    await saveScheme({ id: scheme, name: 'Fives again', kind: 'range', sets: 5, reps: [5, 5] }, db)
    const template = await saveTemplate((await loadProgram(me, db))!, 'Copy', db)
    await renameTemplate(template, 'Renamed', db)
    const day = await saveDay(await planExtraDay(me, db), { name: 'Legs', items: [{ exerciseId: 'squat', sets: 3, reps: [5, 5] }] }, db)
    await setPlates(45, 2, db)
    await saveWarmups((w) => ({ ...w, barReps: 5 }), db)
    expect(await wrong()).toEqual([])
    expect(await raw()).toHaveLength(before + 4)

    // The app only ever sees the ids it gave out.
    expect(exercise.id).toMatch(/^custom-/)
    expect((await loadCustomExercises(db)).find((e) => e.id === exercise.id)?.name).toBe('Curls')
    expect((await loadCustomSchemes(db)).find((s) => s.id === scheme)?.name).toBe('Fives again')
    expect(findScheme(scheme)?.name).toBe('Fives again')
    expect((await loadTemplates(db)).find((t) => t.id === template)?.name).toBe('Renamed')
    expect((await loadSavedDays(db)).map((d) => d.id)).toContain(day)
    expect((await loadGym(undefined, db)).plates.find((p) => p.weight === 45)?.pairs).toBe(2)

    await deleteCustomExercise(exercise.id, db)
    await deleteScheme(scheme, db)
    await deleteTemplate(template, db)
    await deleteSavedDay(day, db)
    expect(await raw()).toHaveLength(before)
  })

  it('never reads or writes those tables without going through ownTable', () => {
    const files = import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
    const direct = Object.keys(files).filter((f) => /\.(gyms|exercises|schemes|templates|savedDays)\.(get|add|put|update|delete|toArray|where|filter|bulk\w+|clear|toCollection)\(/.test(files[f]!))
    expect(direct).toEqual([])
  })

  it('saves files that open on any phone', async () => {
    const { db } = await aPhone()
    const account = freshAccount()
    await fillAccount(db, account, online)
    const file = await exportBackup(account)
    expect(JSON.stringify(file)).not.toContain('"id":"#')
    const plain = freshDb()
    await importBackup(file, plain)
    expect(await loadGym(undefined, plain)).toEqual(await loadGym(undefined, db))
    expect(await loadDefaults(plain)).toEqual(await loadDefaults(db))
    expect(await loadCustomExercises(plain)).toEqual(await loadCustomExercises(db))
  })

  it("takes only its owner's part of an old backup, and nobody else's backup", async () => {
    const { db, ann, bo } = await aGroup()
    const old = await exportBackup(db)
    const account = freshAccount()
    // A new account can't tell whose this is.
    expect(whoseFile(old)).toBeUndefined()
    await expect(importBackup(old, account)).rejects.toThrow('several people')

    await claimPhone(bo, db)
    await importBackup(await exportBackup(db), account)
    await importBackup(old, account)
    expect((await account.profiles.toArray()).map((p) => p.name)).toEqual(['Bo'])
    expect(new Set((await account.sets.toArray()).map((s) => s.profileId))).toEqual(new Set([bo]))

    const before = await text(account)
    await claimPhone(ann, db)
    const { db: other } = await aPhone('Cy')
    await expect(importBackup(await exportBackup(other), account)).rejects.toThrow("That's not Bo's training, it's Cy's")
    expect(await text(account)).toEqual(before)
  })
})

describe('connecting', () => {
  it('changes nothing on the phone, and leaves nothing behind', async () => {
    const { db, me } = await aPhone()
    const before = await exportBackup(db, 0)
    const account = freshAccount()
    expect((await compare(db, account)).kind).toBe('new')
    await fillAccount(db, account, online)
    expect(await exportBackup(db, 0)).toEqual(before)
    expect(await compare(db, account)).toMatchObject({ kind: 'ready', phone: { workouts: 2, lastAt: 2 * DAY }, account: { workouts: 2, lastAt: 2 * DAY } })
    expect(await loadTms(me, account)).toEqual(await loadTms(me, db))
    expect(await account.sets.count()).toBe(await db.sets.count())
    // Every set still finds its workout.
    const sessions = new Set((await account.sessions.toArray()).map((s) => s.id))
    expect((await account.sets.toArray()).every((s) => sessions.has(s.sessionId))).toBe(true)
  })

  it('stops if the server turns any of it down', async () => {
    const { db } = await aPhone()
    const before = await exportBackup(db, 0)
    const account = freshAccount()
    // The add-on takes what was refused off the phone, and says nothing.
    const dropsAll = async () => account.transaction('rw', account.tables, async () => void (await Promise.all(account.tables.map((t) => t.clear()))))
    await expect(fillAccount(db, account, dropsAll)).rejects.toThrow('Your training is still on this phone')
    const dropsOne = async () => void (await account.sets.limit(1).delete())
    await expect(fillAccount(db, account, dropsOne)).rejects.toThrow('(sets)')
    expect(await exportBackup(db, 0)).toEqual(before)
  })

  it('stops if something was logged meanwhile', async () => {
    const { db, me } = await aPhone()
    await expect(fillAccount(db, freshAccount(), async () => void (await addBodyweight(me, 151, db)))).rejects.toThrow('changed')
  })

  it('knows what it found', async () => {
    const { db, me } = await aPhone()
    const account = freshAccount()
    const nobody = freshDb()
    await ensureSeeded(nobody)
    expect(await compare(nobody, account)).toEqual({ kind: 'empty' })
    await fillAccount(db, account, online)
    expect((await compare(nobody, account)).kind).toBe('ready')
    await addBodyweight(me, 151, db, 9 * DAY)
    expect((await compare(db, account)).kind).toBe('both')
    // A change to a row counts, not only a new one.
    await fillAccount(db, account, online)
    expect((await compare(db, account)).kind).toBe('ready')
    await db.profiles.update(me, { goals: { squat: 400 } })
    expect((await compare(db, account)).kind).toBe('both')
    expect((await compare((await aPhone('Cy')).db, account)).kind).toBe('someoneElse')
  })

  it("won't mistake an account it can't make sense of for an empty one", async () => {
    const { db } = await aPhone()
    const { db: group } = await aGroup()
    const account = freshAccount()
    // Two people in one account can't happen through the app.
    for (const p of await group.profiles.toArray()) await account.profiles.add(p)
    expect(await trainingIn(account)).toBeDefined()
    expect((await compare(db, account)).kind).toBe('someoneElse')
  })

  it('waits for a workout, and for other people to move out', async () => {
    const { db, me } = await aPhone()
    expect(await whatBlocks(db)).toEqual({ training: false, others: [], owned: true })
    await startSession([{ profileId: me, dayId: 'd3' }], 'home', db, 4 * DAY)
    expect((await whatBlocks(db)).training).toBe(true)
    const { db: group } = await aGroup()
    expect(await whatBlocks(group)).toMatchObject({ owned: false, others: ['Ann', 'Bo'] })
    expect(await whatBlocks(freshDb())).toEqual({ training: false, others: [], owned: false })
  })
})

describe('which database the phone opens', () => {
  const kept = new Map<string, string>()
  beforeEach(() => {
    kept.clear()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => kept.get(k) ?? null,
        setItem: (k: string, v: string) => void kept.set(k, v),
        removeItem: (k: string) => void kept.delete(k),
      },
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  async function connected() {
    const phone = (await aPhone()).db
    await setSetting('lastBackupAt', 77, phone)
    const account = freshAccount()
    await fillAccount(phone, account, online)
    await moveToAccount(phone, account, 100)
    return { phone, account }
  }

  it("is its own until it has moved, and finds its way back if that's forgotten", async () => {
    expect(usesAccount()).toBe(false)
    const { phone, account } = await connected()
    expect(usesAccount()).toBe(true)
    expect(await getSetting('lastBackupAt', null, account)).toBe(77)
    kept.clear()
    expect(await rejoinAccount(account)).toBe(false)
    expect(usesAccount()).toBe(false)
    expect(await rejoinAccount(phone)).toBe(true)
    expect(usesAccount()).toBe(true)
    // Nobody else's launch does that.
    kept.clear()
    expect(await rejoinAccount(freshDb())).toBe(false)
  })

  it('takes everything back when it leaves, the copy left as it was', async () => {
    const { phone, account } = await connected()
    const me = (await loadOwner(account)).me!.id
    await doWorkout(account, [{ profileId: me, dayId: 'd3', star: 2 }], 5 * DAY)
    const [all, copy] = [await text(account), await exportBackup(account, 0)]
    await leaveAccount(account, phone, online)
    expect(await text(phone)).toEqual(all)
    expect(await exportBackup(account, 0)).toEqual(copy)
    expect(usesAccount()).toBe(false)
    expect((await phone.settings.toArray()).map((s) => s.key).sort()).toEqual(['lastBackupAt', 'owner'])
    // It stays left, and the account's database is cleared up once.
    expect(accountToDelete()).toBe(true)
    expect(accountToDelete()).toBe(false)
    expect(await rejoinAccount(phone)).toBe(false)
  })

  it('can empty the account on the way out', async () => {
    const { phone, account } = await connected()
    const all = await text(account)
    await leaveAccount(account, phone, online, true)
    expect(await text(phone)).toEqual(all)
    expect(await trainingIn(account)).toBeUndefined()
    expect(await account.sets.count()).toBe(0)
  })

  it.each([1, 2])('stays connected, with everything in it, if emptying fails at sync %i', async (at) => {
    const { phone, account } = await connected()
    const all = await text(account)
    let calls = 0
    const flaky = async () => {
      if (++calls === at) throw new Error('No connection')
    }
    await expect(leaveAccount(account, phone, flaky, true)).rejects.toThrow('No connection')
    expect(await text(account)).toEqual(all)
    expect(usesAccount()).toBe(true)
    kept.clear()
    expect(await rejoinAccount(phone)).toBe(true)
  })

  it("won't leave in the middle of a workout", async () => {
    const { phone, account } = await connected()
    await startSession([{ profileId: (await loadOwner(account)).me!.id, dayId: 'd3' }], 'home', account, 5 * DAY)
    await expect(leaveAccount(account, phone, online)).rejects.toThrow('Finish the workout')
    expect(usesAccount()).toBe(true)
  })
})

describe('a sign-in that fails', () => {
  const http = (httpStatus: number, message: string) => Object.assign(new Error(message), { httpStatus })
  it.each([
    // What the server really answers to a code it doesn't know.
    [http(403, 'OTP challenge not found or is expired'), "didn't work"],
    [http(401, 'Unauthorized'), "didn't work"],
    [http(500, 'invalid input syntax for type integer: "x"'), 'The server had a problem'],
    [new TypeError('Failed to fetch'), 'Check the connection'],
    [http(403, 'Too many users'), 'refused: Too many users'],
  ])('says so in plain words: %s', (e, words) => {
    expect(signInProblem(e).message).toContain(words)
    expect(signInProblem(e).message).not.toMatch(/OTP|syntax|fetch/)
  })
})

describe('how the backup is doing', () => {
  it('counts what is waiting, and says why nothing is moving', async () => {
    const db = freshAccount()
    expect(await loadAccountStatus(freshDb())).toBeNull()
    expect(await loadAccountStatus(db)).toMatchObject({ stopped: 'signedOut', waiting: 0 })
    const login = { userId: 'a@example.com', email: 'a@example.com', isLoggedIn: true }
    await db.table('$logins').put({ ...login, license: { type: 'eval', status: 'ok', evalDaysLeft: 12 } })
    await db.table('$sets_mutations').bulkAdd([{ keys: ['a', 'b'] }, { keys: ['c'] }])
    await setSetting('accountSavedAt', 50, db)
    expect(await loadAccountStatus(db)).toEqual({ email: 'a@example.com', waiting: 3, savedAt: 50, daysLeft: 12 })
    await db.table('$logins').put({ ...login, license: { type: 'eval', status: 'expired' } })
    expect((await loadAccountStatus(db))?.stopped).toBe('trialOver')
    await db.table('$logins').put({ ...login, refreshTokenExpiration: new Date(1_000) })
    expect((await loadAccountStatus(db, 999))?.stopped).toBeUndefined()
    expect((await loadAccountStatus(db, 1_001))?.stopped).toBe('signedOut')
    await db.table('$logins').put(login)
    await db.table('$syncState').put({ error: 'Error: RefreshToken: Status 401 from somewhere' }, 'syncState')
    expect((await loadAccountStatus(db))?.stopped).toBe('signedOut')
  })

  it('signs in again without ever looking signed out, and only to the same account', async () => {
    const [db, door] = [freshAccount(), freshAccount()]
    const mine = { userId: 'a@example.com', email: 'a@example.com', isLoggedIn: true }
    await db.table('$logins').put({ ...mine, refreshToken: 'dead' })
    await db.table('$sets_mutations').add({ keys: ['a'] })
    await expect(bringSignIn(door, db)).rejects.toThrow('Try again')

    await door.table('$logins').put({ ...mine, userId: 'b@example.com', refreshToken: 'theirs' })
    await expect(bringSignIn(door, db)).rejects.toThrow('different account')
    expect(await db.table('$logins').toArray()).toEqual([{ ...mine, refreshToken: 'dead' }])

    await door.table('$logins').clear()
    await door.table('$logins').put({ ...mine, refreshToken: 'fresh' })
    await bringSignIn(door, db)
    expect(await db.table('$logins').toArray()).toEqual([{ ...mine, refreshToken: 'fresh' }])
    // Still waiting to go up.
    expect((await loadAccountStatus(db))?.waiting).toBe(1)
  })

  it('only asks for attention when there is something to do', () => {
    const fine: AccountStatus = { email: '', waiting: 0, savedAt: 0 }
    expect(needsAttention(fine, 30 * DAY)).toBe(false)
    expect(needsAttention({ ...fine, waiting: 5 }, 2 * DAY)).toBe(false)
    expect(needsAttention({ ...fine, waiting: 5 }, 4 * DAY)).toBe(true)
    expect(needsAttention({ ...fine, stopped: 'trialOver' }, 0)).toBe(true)
  })

  it('asks for a file once a month instead of every week', async () => {
    const { db } = await aPhone()
    const account = freshAccount()
    await fillAccount(db, account, online)
    await setSetting('connectedAt', 10 * DAY, account)
    const state = await loadBackupState(account)
    expect(state.inAccountSince).toBe(10 * DAY)
    expect(backupReminder({ ...state, lastWeekDoneAt: 11 * DAY }, 12 * DAY)).toBeUndefined()
    expect(backupReminder(state, 39 * DAY)).toBeUndefined()
    expect(backupReminder(state, 41 * DAY)).toBe('monthly')
    expect(backupReminder({ ...state, lastBackupAt: 30 * DAY }, 41 * DAY)).toBeUndefined()
    expect((await loadBackupState(db)).inAccountSince).toBeUndefined()
  })
})

describe('rest times and warm-ups', () => {
  it('live on the garage, apart from its equipment', async () => {
    const db = freshDb()
    await setSetting('restTimes', { heavy: 200 }, db)
    await saveRestTimes({ main: 100 }, db)
    expect((await loadDefaults(db)).rest).toMatchObject({ heavy: 200, main: 100 })
    expect(await db.settings.get('restTimes')).toBeUndefined()
    await saveWarmups((w) => ({ ...w, barReps: 3 }), db)
    await setPlates(45, 4, db)
    await resetGym(db)
    expect(await loadGym(undefined, db)).toMatchObject({ plates: HOME_GYM.plates, edited: true })
    expect(await loadDefaults(db)).toMatchObject({ rest: { heavy: 200, main: 100 }, warmups: { barReps: 3 } })
    await resetDefaults('rest', db)
    expect((await loadDefaults(db)).rest.heavy).toBe(180)
    expect((await loadDefaults(db)).warmups.barReps).toBe(3)
  })
})

describe('after an update that adds tables', () => {
  const all = [...TABLES, ...GROUP_TABLES].filter((name) => !UNSYNCED.includes(name))

  /** The add-on's part of it: with a table it hasn't fetched yet, a push that waits never comes back. */
  function pretend(syncedTables: string[] | undefined) {
    const asked: string[] = []
    const persistedSyncState = { value: syncedTables && { syncedTables } }
    const sync = ({ purpose }: { purpose: string }) => {
      asked.push(purpose)
      if (purpose === 'pull') persistedSyncState.value = { syncedTables: all }
      return purpose === 'push' && all.some((t) => syncedTables && !persistedSyncState.value!.syncedTables.includes(t)) ? new Promise(() => {}) : Promise.resolve()
    }
    return { asked, db: { cloud: { persistedSyncState, sync } } as unknown as WigwamDb }
  }

  it('fetches them first, so sending never waits for good', async () => {
    const { asked, db } = pretend(all.filter((t) => t !== 'challenges'))
    await syncOf(db)()
    expect(asked).toEqual(['pull', 'push', 'pull'])
  })

  it('asks for nothing extra once it has them, or before the first time', async () => {
    for (const known of [all, undefined]) {
      const { asked, db } = pretend(known)
      await syncOf(db)()
      expect(asked).toEqual(['push', 'pull'])
    }
  })
})
