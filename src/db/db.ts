import Dexie, { type EntityTable, type Table, type UpdateSpec } from 'dexie'
import dexieCloud from 'dexie-cloud-addon'
import type { ConditioningPrefs, Effort } from '../engine/conditioning.ts'
import type { DeloadChoice } from '../engine/deload.ts'
import type { Card } from '../engine/card.ts'
import type { DuelPart, GameKind, Outcome, ShotPart, WeekPart } from '../engine/challenges.ts'
import type { Follow } from '../engine/follow.ts'
import type { AccessoryPick, WeekType } from '../engine/plan.ts'
import type { AccessoryGroup, Program, ProgramOverrides } from '../engine/program.ts'
import type { ProgressionTable } from '../engine/progression.ts'
import type { RestTimes, WarmupPlan } from '../engine/defaults.ts'
import type { Scheme } from '../engine/schemes.ts'
import type { Lighter } from '../engine/session.ts'
import type { Trim } from '../engine/time.ts'
import type { NowTraining } from '../engine/together.ts'
import type { NoticeKind } from '../engine/notices.ts'
import type { Sex } from '../engine/metrics.ts'
import type { Exercise, Focus, Gym, Muscle, Restriction, Stars } from '../engine/types.ts'
import type { DayStatus } from '../engine/week.ts'
import { ACCOUNT_DB, PHONE_DB, SERVER, usesAccount } from './connection.ts'

// The only module that touches IndexedDB. The engine never imports this;
// screens read through it and hand plain objects to the engine.

export interface Setting {
  key: string
  value: unknown
}

export interface ProfileRow {
  id: string
  name: string
  color: string
  createdAt: number
  /** Archived rather than deleted, so nothing logged against them is lost. */
  archived: boolean
  /** Per-lift changes to the default progression table, by TM exercise id. */
  progressionTables?: Record<string, ProgressionTable>
  /** Per-lift changes to what a finished 5/3/1 cycle adds, by TM exercise id. */
  cycleSteps?: Record<string, number>
  /** Changes to the default weekly sets per muscle. */
  muscleTargets?: Partial<Record<Muscle, number>>
  /** For DOTS only. Optional; DOTS stays hidden without it. */
  sex?: Sex
  /** Shows lift ÷ bodyweight, the estimated total and DOTS on Progress. */
  advanced?: boolean
  /** Muscles to bias accessories toward. Expired ones stay until removed. */
  focuses?: Focus[]
  /** Target e1RMs, by lift. */
  goals?: Record<string, number>
  /** What conditioning to plan. The defaults until it's changed (see conditioning.ts). */
  conditioning?: ConditioningPrefs
  /** Their group isn't sent notifications about their new bests. */
  quietBests?: true
  /** Their group doesn't see that they're training, unless they train together (see together.ts). */
  quietTraining?: true
}

export interface ProgramRow {
  profileId: string
  /** Set while this profile follows someone else on the same phone. */
  followsProfileId?: string
  /** Set while following a group's program from their own phone (see group.ts). */
  followsGroup?: string
  /**
   * Their own program. Absent while following someone on the same phone. While
   * following a group, the group's program as this phone last took it: a copy, so
   * a change can wait for a workout to finish, and nothing is lost with the group.
   */
  program?: Program
  /** A follower's per-slot changes to the leader's program. */
  overrides?: ProgramOverrides
  /** Which version of the group's program that copy is: its `at`. */
  takenAt?: number
  /** The copy from before the changes they haven't been shown yet. */
  seen?: Program
  updatedAt: number
}

export type TmChangeReason = 'start' | 'progression' | 'manual' | 'reset' | 'tmTest' | 'maxTest'

/** TM history. The latest row per lift is the current TM. */
export interface TrainingMaxRow {
  id: string
  profileId: string
  exerciseId: string
  lb: number
  at: number
  reason: TmChangeReason
}

export interface BodyweightRow {
  id: string
  profileId: string
  lb: number
  at: number
}

export interface RatingRow {
  profileId: string
  exerciseId: string
  stars?: Stars
  hidden: boolean
}

/**
 * The garage, and how long to rest and how to warm up in it. Those two are here
 * and not in settings so that an account has them: settings stay on the phone.
 * Backups from before they moved have them in settings (see defaults.ts).
 */
export interface GymRow extends Gym {
  rest?: RestTimes
  warmups?: WarmupPlan
}

/** Exercises added in the app. Built-ins ship in code, so fixes to them reach everyone. */
export interface CustomExerciseRow extends Exercise {
  createdAt: number
}

export interface RestrictionRow extends Restriction {
  profileId: string
  createdAt: number
}

/** A set scheme made in the app. Built-in ones ship in code. */
type CustomSchemeRow = Scheme & { createdAt: number }

/** A program saved to reuse ("My programs"). Applying one copies it with fresh ids. */
export interface TemplateRow extends Program {
  createdAt: number
}

/** An extra day's exercises, saved to use again. Shared by everyone on this phone. */
export interface SavedDayRow extends AccessoryGroup {
  createdAt: number
}

/** One pass through a profile's program. Not a calendar week. */
export interface WeekRow {
  id: string
  profileId: string
  number: number
  type: WeekType
  startedAt: number
  /** Set by End Week, or when the next week starts. */
  endedAt?: number
  /**
   * When the last day was done or skipped. Cleared if a day is unskipped.
   * A week finished since the last backup is what prompts the next one.
   */
  completedAt?: number
  /** Days missing from the map are pending. */
  days: Record<string, DayStatus>
  /** A 5/3/1 deload week's style and day count, picked at Start Week. */
  deload?: DeloadChoice
  /** Where in a 5/3/1 cycle this week was put by hand (see `waveIndex`). */
  wave?: number
  /**
   * Set aside by Restart this week. Its workouts stay in history, but the
   * week no longer counts: not for its place, its volume or its TM changes.
   */
  restartedAt?: number
}

export interface SessionRow {
  id: string
  status: 'active' | 'done'
  startedAt: number
  endedAt?: number
  gymId: string
  /** Profile ids in tab order. */
  participants: string[]
  /** The tab it opened on. Where this phone has gone since is in screen.ts. */
  activeProfileId: string
  /** Whether it started by jumping to the next lifter after each set. Changes are in screen.ts too. */
  rotate: boolean
  /** Someone else's workout, on their own phone, that this one is part of (see engine/together.ts). */
  joined?: string
}

/**
 * One person's part of a session. A day planned ahead is an entry too, with
 * status 'planned' and no session yet: starting that day picks it up.
 */
export interface EntryRow {
  id: string
  /** Empty while the entry is only a plan. */
  sessionId: string
  profileId: string
  weekId: string
  /** A program day, or an extra day's own id (see extra.ts). */
  dayId: string
  /** "Day 2: Squat/Sumo", kept when the workout's finished: the program may change after. */
  label?: string
  /** An extra day's name, and the saved day it came from. */
  extra?: { name?: string; savedId?: string }
  /** Someone else's day, done at their own weights. The `dayId` is an extra day's, whether or not it counts as one of theirs. */
  follow?: Follow
  /** Today-only swaps: main slot id → exercise id. */
  swaps: Record<string, string>
  accessories: AccessoryPick[]
  /** Their own rest countdown, saved so it survives the app being killed. */
  restEndsAt?: number
  restSeconds?: number
  /**
   * Rep-range work whose weight was nudged with ± before the next set, by
   * slot id. Logging a set at it clears it again: the logged weight carries on.
   */
  weights?: Record<string, number>
  /** Accessory groups used today, by id: what their ranking reads back. */
  groups?: string[]
  /** Sets left out today, by slot id: set indexes. Plans stay whole; these are just not done. */
  skips?: Record<string, number[]>
  /** Accessories done back to back today: lists of pick ids, in round order (see `setOrder`). */
  supersets?: string[][]
  /** Accessories picked for everyone they're training with, by pick id. */
  offered?: string[]
  /** Other people's picks already dealt with, taken or not, so each is only looked at once. */
  taken?: string[]
  /** They joined with accessories of their own, so changes the others made to sets and reps up to then aren't for them. */
  sizesSince?: number
  /** Main lifts made a 1RM day today, by slot id, with the lifter's goal if they set one (see maxout.ts). */
  maxOut?: Record<string, { goal?: number }>
  /** Main lifts brought down for the rest of today after a missed set, by slot id (see `lighterFrom`). */
  lighter?: Record<string, Lighter>
  /** What "Short on time" took out of today, so it can be put back. The skips and supersets themselves are above. */
  trim?: Trim & { minutes: number }
  /** Exercises folded or opened by hand, on workouts from before that moved to screen.ts. */
  collapsed?: Record<string, boolean>
  notes?: string
  /** How the whole workout felt, asked for at the end. */
  rating?: Stars
  status: 'active' | 'done' | 'empty' | 'planned'
  /** When it was planned ahead, if it was: cancelling the workout makes it a plan again. */
  plannedAt?: number
}

/**
 * A logged set. The prescription is copied in at logging time, so history
 * stays true however the program changes later.
 */
export interface SetRow {
  id: string
  profileId: string
  sessionId: string
  entryId: string
  weekId: string
  dayId: string
  /** Main slot id or accessory pick id. */
  slotId: string
  /** Set number within the slot, from 0. */
  index: number
  role: 'main' | 'accessory'
  exerciseId: string
  warmup: boolean
  /** The scheme it was planned from. Missing on sets logged before the BBB build-up came in. */
  schemeId?: string
  prescribedWeight?: number
  prescribedReps: number
  prescribedRepsMax?: number
  pct?: number
  amrap: boolean
  progression: boolean
  tmTest: boolean
  /** A 1RM day's set: the build-up or an attempt. */
  maxOut?: 'build' | 'attempt'
  tmExerciseId?: string
  tm?: number
  /** From someone else's day, and it doesn't count for the TM. */
  holdsTm?: true
  /** From someone else's day, off a number that was only for that day. */
  offTm?: true
  /** The day of their own program that someone else's day was done instead of. */
  countsAs?: string
  weight: number
  reps: number
  rpe?: number
  note?: string
  at: number
}

/** A conditioning session that was done. The plan itself is never stored. */
export interface ConditioningRow {
  id: string
  profileId: string
  weekId: string
  /** An activity's id, or 'other'. */
  activity: string
  effort: Effort
  minutes: number
  note?: string
  at: number
}

/**
 * What someone's group sees of them, worked out on their own phone (see
 * engine/card.ts). `realmId` is what the sync service goes by: everyone in that
 * group gets the row, and only its owner can change it.
 */
export interface CardRow extends Card {
  /** Worked out from the group and the account, so joining twice is one card. */
  id: string
  realmId: string
  at: number
}

/** What someone in the group is training right now. Only their own phone writes it. */
export interface NowTrainingRow extends NowTraining {
  /** Worked out from the group and the account, like a card's: each person has one. */
  id: string
  realmId: string
  at: number
}

/** Someone's part of a challenge in the group: a duel, the group week or a shot. Only their own phone writes it. */
export type ChallengeRow = {
  /** Worked out from the group, the challenge and the account, so there's one for each person (see `partId`). */
  id: string
  realmId: string
  at: number
  version: number
  profileId: string
  name: string
  color: string
} & (DuelPart | WeekPart | ShotPart)

/**
 * A phone in the group that wants notifications: where to send them, and which.
 * Only that phone writes it. With the address someone can send to it, and nothing else.
 */
export interface PhoneRow {
  /** Worked out from the group, the address and the account (see `partId`). */
  id: string
  realmId: string
  /** Freshened now and then while the phone is in use. */
  at: number
  version: number
  endpoint: string
  /** What scrambles a message so that only this phone can read it. */
  p256dh: string
  auth: string
  wants: NoticeKind[]
}

/** How a challenge ended for this person. Theirs alone, so it stays when the group is gone. */
export interface ResultRow {
  /** Worked out from the person and the challenge, so two phones of theirs save one. */
  id: string
  profileId: string
  kind: GameKind
  outcome: Outcome
  /** The other one's profile, and their name then. */
  against: string
  name: string
  exerciseId: string
  /** For a lift that isn't built in. */
  lift?: string
  /** The goal and the best e1RM, or the reps called and the reps done. */
  mine: { aimed: number; got?: number }
  theirs: { aimed: number; got?: number }
  /** Who gave a duel up, if someone did. */
  quit?: 'me' | 'them'
  at: number
  /** Nothing can change it any more. Until then it's what's known so far. */
  fixed?: true
  /** They've been told. */
  seen?: true
}

/** A group's program, with whatever in it isn't built in. Only the leader can change it. */
export interface SharedProgramRow {
  /** The group's. */
  id: string
  realmId: string
  program: Program
  exercises: Exercise[]
  schemes: Scheme[]
  at: number
}

export type WigwamDb = Dexie & {
  settings: EntityTable<Setting, 'key'>
  profiles: EntityTable<ProfileRow, 'id'>
  programs: EntityTable<ProgramRow, 'profileId'>
  trainingMaxes: EntityTable<TrainingMaxRow, 'id'>
  bodyweights: EntityTable<BodyweightRow, 'id'>
  gyms: EntityTable<GymRow, 'id'>
  exercises: EntityTable<CustomExerciseRow, 'id'>
  ratings: Table<RatingRow, [string, string]>
  weeks: EntityTable<WeekRow, 'id'>
  sessions: EntityTable<SessionRow, 'id'>
  entries: EntityTable<EntryRow, 'id'>
  sets: EntityTable<SetRow, 'id'>
  restrictions: EntityTable<RestrictionRow, 'id'>
  schemes: EntityTable<CustomSchemeRow, 'id'>
  templates: EntityTable<TemplateRow, 'id'>
  savedDays: EntityTable<SavedDayRow, 'id'>
  conditioning: EntityTable<ConditioningRow, 'id'>
  cards: EntityTable<CardRow, 'id'>
  sharedPrograms: EntityTable<SharedProgramRow, 'id'>
  nowTraining: EntityTable<NowTrainingRow, 'id'>
  challenges: Table<ChallengeRow, string>
  phones: EntityTable<PhoneRow, 'id'>
  results: EntityTable<ResultRow, 'id'>
  /** Whether it's kept in an account too. If it is, whatever it saves goes to the server. */
  synced: boolean
}

/** The latest db.version() below. Backups carry it so old ones can be upgraded. */
export const SCHEMA_VERSION = 11

/**
 * The app's own tables. A connected phone's database has more in it: the sync
 * service's, one of which holds its sign-in. So nothing that copies or clears
 * "every table" may ask Dexie what there is.
 */
export const TABLES = [
  'settings',
  'profiles',
  'programs',
  'trainingMaxes',
  'bodyweights',
  'gyms',
  'exercises',
  'ratings',
  'weeks',
  'sessions',
  'entries',
  'sets',
  'restrictions',
  'schemes',
  'templates',
  'savedDays',
  'conditioning',
  'results',
] as const

/**
 * What a group shares. Other people's rows are in these, so they're never part of
 * a backup, and restoring one or leaving an account doesn't touch them. A phone
 * that isn't in a group has nothing in them.
 */
export const GROUP_TABLES = ['cards', 'sharedPrograms', 'nowTraining', 'challenges', 'phones'] as const

/** About this phone, so they never leave it. */
export const UNSYNCED: string[] = ['settings']

export const appTables = (db: WigwamDb): Table[] => TABLES.map((name) => db.table(name))

/** `account` is for the one that's kept on a server too. */
export function openDb(name = PHONE_DB, account?: { addons: Array<(db: Dexie) => void> }): WigwamDb {
  const db = new Dexie(name, account ? { addons: account.addons } : {}) as WigwamDb
  db.synced = account !== undefined
  // Versions only ever add tables or indexes. Never edit a version that has
  // shipped; add a new one below it.
  db.version(1).stores({ settings: 'key' })
  db.version(2)
    .stores({
      profiles: 'id',
      programs: 'profileId, followsProfileId',
      trainingMaxes: 'id, profileId, [profileId+exerciseId]',
      bodyweights: 'id, profileId',
      gyms: 'id',
      exercises: 'id',
      ratings: '[profileId+exerciseId], profileId',
    })
    // Phase 0's tap counter has done its job.
    .upgrade((tx) => tx.table('settings').delete('phase0.counter'))
  db.version(3).stores({
    weeks: 'id, profileId, [profileId+number]',
    sessions: 'id, status',
    entries: 'id, sessionId, profileId, weekId',
    sets: 'id, entryId, sessionId, profileId, weekId, [profileId+exerciseId]',
  })
  db.version(4).stores({ restrictions: 'id, profileId' })
  db.version(5).stores({ schemes: 'id', templates: 'id' })
  db.version(6).stores({ savedDays: 'id' })
  db.version(7).stores({ conditioning: 'id, profileId, weekId' })
  db.version(8).stores({ cards: 'id', sharedPrograms: 'id' })
  db.version(9).stores({ nowTraining: 'id' })
  db.version(10).stores({ challenges: 'id', results: 'id, profileId' })
  db.version(11).stores({ phones: 'id' })
  return db
}

/** The one that's kept in the person's account too. The add-on sends what's saved and brings back the rest. */
export function openAccountDb(name = ACCOUNT_DB): WigwamDb {
  const db = openDb(name, { addons: [dexieCloud] })
  db.cloud.configure({
    databaseUrl: SERVER,
    requireAuth: false,
    nameSuffix: false,
    // Settings say what this phone is showing, and whose it is.
    unsyncedTables: UNSYNCED,
    socialAuth: false,
    customLoginGui: true,
  })
  // The app asks for the email and code itself (account.ts). The add-on waits
  // for an answer to anything it asks, so it always gets one.
  db.cloud.userInteraction.subscribe((question) => {
    if (question) queueMicrotask(() => (question.type === 'message-alert' ? question.onSubmit({}) : question.onCancel()))
  })
  return db
}

export const db = usesAccount() ? openAccountDb() : openDb()

/** String ids, so rows stay unique if two phones' data ever meet. */
export function newId(): string {
  return crypto.randomUUID()
}

/**
 * Tables with ids that somebody else's phone has too: every garage is `home`,
 * and exercises, schemes, saved programs and saved days travel in a file
 * from one phone to another. An id on the server belongs to one person, and
 * the server refuses a whole save over one that's taken. Those starting with #
 * are the exception: everyone has their own. So these rows get one there.
 */
const OWN_IDS = ['gyms', 'exercises', 'schemes', 'templates', 'savedDays'] as const
interface OwnRows {
  gyms: GymRow
  exercises: CustomExerciseRow
  schemes: CustomSchemeRow
  templates: TemplateRow
  savedDays: SavedDayRow
}

/** Fields the sync service adds to a row: whose account it's in, which is an email address. */
const SYNC_FIELDS = ['owner', 'realmId']

/**
 * A row as the app wrote it. One that says it's someone else's is refused by
 * the server and then removed from the phone, so nothing copied out of a table
 * may carry that: not a backup, and not what's shared with a group. Always a
 * copy, because the service writes those fields on the row it's given to save.
 */
export function ownFields<T>(row: T): T {
  if (typeof row !== 'object' || row === null) return row
  return Object.fromEntries(Object.entries(row).filter(([key]) => !SYNC_FIELDS.includes(key))) as T
}

export const hasOwnIds = (table: string): boolean => (OWN_IDS as readonly string[]).includes(table)
export const ownId = (id: string): string => (id.startsWith('#') ? id : `#${id}`)
export const plainId = (id: string): string => id.replace(/^#/, '')
const plain = <T extends { id: string }>(row: T): T => ({ ...row, id: plainId(row.id) })

/**
 * One of those tables, by the ids the rest of the app knows. They're never read
 * or written any other way, or an id without its # could reach the server.
 */
export function ownTable<Name extends keyof OwnRows>(db: WigwamDb, name: Name) {
  type Row = OwnRows[Name]
  const table = db.table(name) as Table<Row, string>
  const stored = (id: string) => (db.synced ? ownId(id) : id)
  return {
    toArray: async (): Promise<Row[]> => (await table.toArray()).map(plain),
    get: async (id: string): Promise<Row | undefined> => {
      const row = await table.get(stored(id))
      return row && plain(row)
    },
    add: (row: Row) => table.add({ ...row, id: stored(row.id) }),
    put: (row: Row) => table.put({ ...row, id: stored(row.id) }),
    update: (id: string, changes: UpdateSpec<Row>) => table.update(stored(id), changes),
    delete: (id: string) => table.delete(stored(id)),
  }
}

/**
 * A change to some items of a map field and no others: `items('days', { d1: 'done' })`.
 * Undefined removes one. Writing the whole map back would undo what another
 * phone changed in it meanwhile. Ids used as keys can't have a dot in them.
 */
export function items<Field extends string, Value>(
  field: Field,
  changes: Record<string, Value>,
): Record<`${Field}.${string}`, Value> {
  return Object.fromEntries(Object.entries(changes).map(([key, value]) => [`${field}.${key}`, value])) as Record<`${Field}.${string}`, Value>
}

/**
 * What a live query should be handed. Dexie notes what a query reads so it
 * can run it again when that changes, but it only keeps track across a chain
 * of awaits if the function it's given is itself async. Without this, a
 * loader made of smaller loaders can go stale and never say so.
 */
export function live<T>(load: () => T | Promise<T>): () => Promise<T> {
  return async () => load()
}

export async function getSetting<T>(key: string, fallback: T, from: WigwamDb = db): Promise<T> {
  const row = await from.settings.get(key)
  return row === undefined ? fallback : (row.value as T)
}

export async function setSetting(key: string, value: unknown, to: WigwamDb = db): Promise<void> {
  await to.settings.put({ key, value })
}

// iOS can evict storage for sites it thinks are unused. A home-screen app
// is usually granted persistence; this asks, and reports what it got.
export async function requestPersistence(): Promise<boolean | undefined> {
  if (!navigator.storage?.persist) return undefined
  if (await navigator.storage.persisted()) return true
  return navigator.storage.persist()
}

export async function isPersisted(): Promise<boolean | undefined> {
  if (!navigator.storage?.persisted) return undefined
  return navigator.storage.persisted()
}
