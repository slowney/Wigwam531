import Dexie from 'dexie'
import { asText } from '../engine/same.ts'
import { exportBackup, importBackup, type BackupFile } from './backup.ts'
import { ACCOUNT_DB, accountToDelete, CONNECTED_AT, SERVER, SIGN_IN_DB, switchToAccount, switchToPhone } from './connection.ts'
import { appTables, db as defaultDb, getSetting, GROUP_TABLES, openAccountDb, openDb, setSetting, TABLES, UNSYNCED, type WigwamDb } from './db.ts'
import { leaveEveryGroup } from './group.ts'
import { loadOwner } from './owner.ts'
import { forAccount, onTheirOwn } from './person.ts'

// Automatic backup: a copy of this person's training in their account on the
// server. Read "Before a phone connects" in docs/SYNC.md before changing how one
// connects. The server takes a save whole or not at all, and the add-on
// then drops what was refused from the phone. So the account is filled and
// checked in a database of its own (connection.ts), and the phone only moves over
// to it once nothing is missing.

/** There's no server to connect to until there's an address for one. */
export const canConnect = SERVER !== ''

/** In the phone's own database once it has moved to the account's, in case the note of which to open is lost. */
const MOVED = 'movedToAccount'
/** When the server last had everything this phone does. */
const SAVED_AT = 'accountSavedAt'

// ── Signing in ─────────────────────────────────────────────────────────────

const CODE = 'wigwam531-code'
/** The server decides when a code is too old. This only stops one from last week being asked for. */
const CODE_LASTS = 30 * 60 * 1000

interface SentCode {
  email: string
  id: string
  at: number
}

/** The code that was asked for, kept because iOS can close the app while its owner is in Mail. */
export function sentCode(now = Date.now()): SentCode | undefined {
  try {
    const sent = JSON.parse(localStorage.getItem(CODE) ?? 'null') as SentCode | null
    return sent && now - sent.at < CODE_LASTS ? sent : undefined
  } catch {
    return undefined
  }
}

export const forgetCode = (): void => localStorage.removeItem(CODE)

/** Made-up people on the trial server. They have no inbox. */
const isDemo = (email: string) => import.meta.env.DEV && email.endsWith('@demo.local')

const OFFLINE = "Couldn't reach the server. Check the connection and try again."

/** Emails a one-time code. The same address always means the same account, however it's typed. */
export async function sendCode(address: string, now = Date.now()): Promise<void> {
  const email = address.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That doesn't look like an email address.")
  let id = 'demo'
  if (!isDemo(email)) {
    const res = await fetch(`${SERVER}/token`, {
      method: 'post',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, grant_type: 'otp', scopes: ['ACCESS_DB'] }),
    }).catch(() => {
      throw new Error(OFFLINE)
    })
    const answer = (await res.json().catch(() => undefined)) as { type?: string; otp_id?: string; message?: string } | undefined
    if (!res.ok || answer?.type !== 'otp-sent' || !answer.otp_id) {
      throw new Error(`The code couldn't be sent${answer?.message ? `: ${answer.message}` : ` (${res.status})`}.`)
    }
    id = answer.otp_id
  }
  localStorage.setItem(CODE, JSON.stringify({ email, id, at: now } satisfies SentCode))
}

/** What to tell someone whose sign-in failed. The server's own words are for programmers. */
export function signInProblem(e: unknown): Error {
  const { httpStatus: status, message = '' } = e as { httpStatus?: number; message?: string }
  if (e instanceof TypeError) return new Error(OFFLINE)
  // One that's wrong, used or too old. The server calls it a challenge.
  if (status === 401 || (status === 403 && /otp|challenge|expired/i.test(message))) {
    return new Error("That code didn't work, or it's too old. Check it, or send a new one.")
  }
  if (status !== undefined && status >= 500) return new Error('The server had a problem. Try again in a minute, or send a new code.')
  return new Error(`Signing in was refused${message ? `: ${message}` : ''}.`)
}

async function signIn(account: WigwamDb, code: string): Promise<void> {
  const sent = sentCode()
  if (!sent) throw new Error('That code has run out. Send a new one.')
  try {
    await account.cloud.login(
      isDemo(sent.email) ? { email: sent.email, grant_type: 'demo' } : { email: sent.email, otpId: sent.id, otp: code.trim() },
    )
  } catch (e) {
    throw signInProblem(e)
  }
  forgetCode()
}

// ── Connecting ─────────────────────────────────────────────────────────────

/** What has to happen first: a workout finished, or other people's training moved off this phone. */
export interface Blocked {
  training: boolean
  others: string[]
  /** Whether it's somebody's phone yet. A new one isn't, and nor is one that still has to ask whose it is. */
  owned: boolean
}

export async function whatBlocks(db: WigwamDb = defaultDb): Promise<Blocked> {
  const { me, others, training } = await loadOwner(db)
  return { training, others: others.map((p) => p.name), owned: me !== undefined }
}

export interface Training {
  profileId: string
  name: string
  workouts: number
  /** The start of the last workout. */
  lastAt?: number
}

export async function trainingIn(db: WigwamDb): Promise<Training | undefined> {
  const owner = await loadOwner(db)
  // Whoever is in there counts. An account is only empty if it has nobody.
  const me = owner.me ?? owner.others[0]
  if (!me) return undefined
  const workouts = await db.entries.where('profileId').equals(me.id).filter((e) => e.status === 'done').count()
  const starts = (await db.sessions.toArray()).map((s) => s.startedAt)
  return { profileId: me.id, name: me.name, workouts, ...(starts.length ? { lastAt: Math.max(...starts) } : {}) }
}

/**
 * How the account compares with the phone.
 * - `empty`: nothing in either, so this is a new person.
 * - `new`: the account has nothing yet, and the phone's training goes in.
 * - `ready`: everything on the phone is already there, or the phone has nothing.
 * - `both`: the same person, but not the same training. They have to say which to keep.
 * - `someoneElse`: a different person's training. Never mixed, and never replaced.
 */
export interface Found {
  kind: 'empty' | 'new' | 'ready' | 'both' | 'someoneElse'
  phone?: Training
  account?: Training
}

/** The tables that differ, whatever order their rows and fields are in. */
function differing(a: BackupFile, b: BackupFile): string[] {
  const table = (file: BackupFile, name: string) => (file.tables[name] ?? []).map(asText).sort().join('\n')
  // Settings are about the phone, not the training.
  return Object.keys(a.tables).filter((name) => name !== 'settings' && table(a, name) !== table(b, name))
}

export async function compare(phone: WigwamDb, account: WigwamDb): Promise<Found> {
  const [here, there] = [await trainingIn(phone), await trainingIn(account)]
  const both = { ...(here ? { phone: here } : {}), ...(there ? { account: there } : {}) }
  if (!there) return { kind: here ? 'new' : 'empty', ...both }
  if (!here) return { kind: 'ready', ...both }
  if (here.profileId !== there.profileId) return { kind: 'someoneElse', ...both }
  const [ours, theirs] = [forAccount(await exportBackup(phone), here.profileId), forAccount(await exportBackup(account), here.profileId)]
  return { kind: differing(ours, theirs).length ? 'both' : 'ready', ...both }
}

/** Sends what's waiting, and hears back. Throws if it can't. */
export type Sync = () => Promise<void>

/**
 * Puts the phone's training in the account, in place of whatever is there,
 * and makes sure all of it arrived. The phone's own isn't touched.
 */
export async function fillAccount(phone: WigwamDb, account: WigwamDb, sync: Sync): Promise<void> {
  const before = await exportBackup(phone)
  const { me } = await loadOwner(phone)
  if (!me) throw new Error("There's no training on this phone yet.")
  await importBackup(before, account)
  await sync()
  // What the server refused is gone from the account's database by now. That can be everything.
  const after = await exportBackup(account)
  const lost = differing(forAccount(before, me.id), after.tables['profiles']?.length ? forAccount(after, me.id) : after)
  if (lost.length) {
    throw new Error(`The server didn't take all of it (${lost.join(', ')}), so nothing was changed. Your training is still on this phone, as it was.`)
  }
  if (differing(before, await exportBackup(phone)).length) throw new Error('Something changed on this phone in the meantime. Try again.')
}

/** The phone uses the account's database from here on. Reload after it. */
export async function moveToAccount(phone: WigwamDb, account: WigwamDb, now = Date.now()): Promise<void> {
  await setSetting(CONNECTED_AT, now, account)
  await setSetting(SAVED_AT, now, account)
  // So the reminder to save a file starts from the last one, not from never.
  const last = await getSetting<number | null>('lastBackupAt', null, phone)
  if (last !== null) await setSetting('lastBackupAt', last, account)
  await setSetting(MOVED, true, phone)
  if (!switchToAccount()) {
    await phone.settings.delete(MOVED)
    throw new Error("This phone won't let the app remember that. Nothing was changed.")
  }
}

/** On launch: opens the account's database again if the phone has forgotten that it moved. True means reload. */
export async function rejoinAccount(db: WigwamDb = defaultDb): Promise<boolean> {
  if (db.synced) return false
  if (accountToDelete()) await Dexie.delete(ACCOUNT_DB)
  return (await getSetting(MOVED, false, db)) && switchToAccount()
}

// ── Leaving ────────────────────────────────────────────────────────────────

/** Empties the account, everywhere it is. Hears back first, so it never starts what it can't finish. */
async function eraseAccount(account: WigwamDb, copy: BackupFile, sync: Sync): Promise<void> {
  await sync()
  await leaveEveryGroup(account)
  const shared = appTables(account).filter((t) => t.name !== 'settings')
  await account.transaction('rw', shared, async () => {
    for (const table of shared) await table.clear()
  })
  try {
    await sync()
  } catch (e) {
    // Still in use, so it can't stay empty.
    await importBackup(copy, account)
    throw e
  }
}

/** Takes everything back into the phone's own database, and stops using the account's. Reload after it. */
export async function leaveAccount(account: WigwamDb, phone: WigwamDb, sync: Sync, erase = false): Promise<void> {
  if ((await loadOwner(account)).training) throw new Error('Finish the workout first.')
  const copy = onTheirOwn(await exportBackup(account))
  copy.tables['settings'] = (copy.tables['settings'] as Array<{ key: string }>).filter((s) => s.key !== CONNECTED_AT && s.key !== SAVED_AT)
  // Replaces the note that it moved along with the rest, in the one save.
  await importBackup(copy, phone)
  if (differing(copy, await exportBackup(phone)).length) throw new Error("Not everything came back to this phone, so nothing was turned off.")
  try {
    if (erase) await eraseAccount(account, copy, sync)
  } catch (e) {
    await setSetting(MOVED, true, phone)
    throw e
  }
  switchToPhone()
}

// ── This phone's two databases, and the real server ────────────────────────

/**
 * Whether an update added tables that haven't been fetched yet. Until they have, the add-on
 * thinks there's something to send, but sends nothing: a push that waits would wait for
 * good, and what others put there while this phone was a version behind wouldn't show.
 */
function hasNewTables(account: WigwamDb): boolean {
  const known = account.cloud.persistedSyncState.value?.syncedTables
  return known !== undefined && [...TABLES, ...GROUP_TABLES].some((name) => !UNSYNCED.includes(name) && !known.includes(name))
}

export const syncOf = (account: WigwamDb = defaultDb): Sync => async () => {
  try {
    if (hasNewTables(account)) await account.cloud.sync({ purpose: 'pull', wait: true })
    await account.cloud.sync({ purpose: 'push', wait: true })
    await account.cloud.sync({ purpose: 'pull', wait: true })
  } catch (e) {
    const { message } = e as Error
    throw new Error(!navigator.onLine || /fetch|network|load failed/i.test(message) ? OFFLINE : `The server had a problem. ${message}`)
  }
}

/** Deleting waits for whatever else has it open, which mustn't hold up the app. What's left is cleared by the next visit. */
const drop = (db: WigwamDb): Promise<void> =>
  Promise.race([db.delete({ disableAutoOpen: true }), new Promise<void>((done) => setTimeout(done, 3_000))])

let visiting: WigwamDb | undefined

/** An account signed in to but not in use yet. */
export interface Visit {
  email: string
  found: Found
  /** Puts this phone's training in it, then uses it. */
  keepPhones: () => Promise<void>
  /** Uses it as it is. */
  keepAccounts: () => Promise<void>
  /** Forgets it. */
  cancel: () => Promise<void>
}

/** Signs in with the emailed code and looks at what's in the account. Nothing on the phone changes. */
export async function visitAccount(code: string): Promise<Visit> {
  if (defaultDb.synced) throw new Error('This phone is connected already.')
  // Whatever is left of a visit that was given up on.
  if (visiting) await drop(visiting)
  await Dexie.delete(ACCOUNT_DB)
  const account = (visiting = openAccountDb())
  let used = false
  const cancel = async () => {
    if (!used) await drop(account)
  }
  try {
    await signIn(account, code)
    const sync = syncOf(account)
    await sync()
    const move = async () => {
      if ((await whatBlocks()).training) throw new Error('Finish the workout first.')
      // From here on it's the phone's training, and leaving the screen mustn't throw it away.
      used = true
      try {
        await moveToAccount(defaultDb, account)
      } catch (e) {
        used = false
        throw e
      }
    }
    return {
      email: account.cloud.currentUser.value.email ?? account.cloud.currentUserId,
      found: await compare(defaultDb, account),
      keepPhones: async () => {
        await fillAccount(defaultDb, account, sync)
        await move()
      },
      keepAccounts: move,
      cancel,
    }
  } catch (e) {
    await cancel()
    throw e
  }
}

/** Takes a sign-in from one database to another, if it's for the same account. */
export async function bringSignIn(from: WigwamDb, to: WigwamDb): Promise<void> {
  const fresh = ((await from.table('$logins').toArray()) as Login[]).find((l) => l.isLoggedIn)
  const userId = fresh?.userId
  if (!userId) throw new Error("Signing in didn't work. Try again.")
  await to.transaction('rw', to.table('$logins'), async () => {
    const old = (await to.table('$logins').get(userId)) as Login | undefined
    // The add-on would empty this phone for someone else's account.
    if (!old) throw new Error("That's a different account from the one this phone uses.")
    await to.table('$logins').put({ ...old, ...fresh })
  })
}

/**
 * For when the server no longer knows this phone. Reload after it, because the
 * add-on waits up to 15 minutes to try again after an error.
 *
 * It signs in next door and brings that over. The add-on won't sign in while
 * something is waiting to be sent, which it can't send without signing in. And
 * it doesn't keep track of what's logged while signed out, so this phone must
 * never look signed out, not even for a second.
 */
export async function signInAgain(code: string): Promise<void> {
  await Dexie.delete(SIGN_IN_DB)
  const door = openAccountDb(SIGN_IN_DB)
  try {
    await signIn(door, code)
    await bringSignIn(door, defaultDb)
  } finally {
    await drop(door)
  }
}

export async function turnOff(erase: boolean): Promise<void> {
  const phone = openDb()
  await leaveAccount(defaultDb, phone, syncOf(defaultDb), erase)
  phone.close()
}

// ── How it's going ─────────────────────────────────────────────────────────

export interface AccountStatus {
  email: string
  /** Changes the server hasn't got yet. */
  waiting: number
  /** When the server last had everything. */
  savedAt?: number
  /** Why nothing is being sent: signed out, or a trial that ran out. */
  stopped?: 'signedOut' | 'trialOver'
  /** Days left of the server's trial, for someone without a permanent place yet. */
  daysLeft?: number
}

interface Login {
  email?: string
  userId?: string
  isLoggedIn?: boolean
  license?: { type: string; status: string; evalDaysLeft?: number }
  refreshTokenExpiration?: Date
}

/** Null if this phone keeps its training to itself. */
export async function loadAccountStatus(db: WigwamDb = defaultDb, now = Date.now()): Promise<AccountStatus | null> {
  if (!db.synced) return null
  const logins = (await db.table('$logins').toArray()) as Login[]
  const login = logins.find((l) => l.isLoggedIn)
  const state = (await db.table('$syncState').get('syncState')) as { error?: string } | undefined
  const savedAt = await getSetting<number | undefined>(SAVED_AT, undefined, db)
  let waiting = 0
  for (const table of appTables(db)) {
    if (table.name === 'settings') continue
    const changes = (await db.table(`$${table.name}_mutations`).toArray()) as Array<{ keys?: unknown[] }>
    for (const change of changes) waiting += change.keys?.length ?? 1
  }
  const expired = login?.refreshTokenExpiration !== undefined && login.refreshTokenExpiration.getTime() < now
  const turnedAway = /refresh ?token/i.test(state?.error ?? '')
  const stopped = !login || expired || turnedAway ? 'signedOut' : (login.license?.status ?? 'ok') !== 'ok' ? 'trialOver' : undefined
  return {
    email: login?.email ?? login?.userId ?? logins[0]?.email ?? '',
    waiting,
    ...(savedAt !== undefined ? { savedAt } : {}),
    ...(stopped ? { stopped } : {}),
    ...(login?.license?.type === 'eval' && login.license.evalDaysLeft !== undefined ? { daysLeft: login.license.evalDaysLeft } : {}),
  }
}

const DAY = 24 * 60 * 60 * 1000
/** A weekend away without signal is nothing to mention. */
export const WAITING_TOO_LONG = 3 * DAY

/** Whether the backup needs its owner to do something. */
export const needsAttention = (s: AccountStatus, now: number): boolean =>
  s.stopped !== undefined || (s.waiting > 0 && s.savedAt !== undefined && now - s.savedAt > WAITING_TOO_LONG)

/** The add-on gives up after a few tries without signal, so coming back to the app is what gets it going again. */
export function keepSending(db: WigwamDb = defaultDb): void {
  if (!db.synced) return
  db.cloud.events.syncComplete.subscribe(() => void setSetting(SAVED_AT, Date.now(), db))
  const send = () => {
    if (document.visibilityState === 'visible' && navigator.onLine) void db.cloud.sync({ purpose: 'pull', wait: false }).catch(() => {})
  }
  document.addEventListener('visibilitychange', send)
  window.addEventListener('online', send)
  // Right after an update nothing else would.
  void db.open().then(() => hasNewTables(db) && send(), () => {})
}
