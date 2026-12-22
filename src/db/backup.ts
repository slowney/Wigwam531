import {
  appTables,
  db as defaultDb,
  getSetting,
  hasOwnIds,
  ownFields,
  plainId,
  SCHEMA_VERSION,
  type BodyweightRow,
  type ConditioningRow,
  type CustomExerciseRow,
  type EntryRow,
  type ProfileRow,
  type ProgramRow,
  type RatingRow,
  type RestrictionRow,
  type ResultRow,
  type SavedDayRow,
  type SessionRow,
  type SetRow,
  type Setting,
  type TemplateRow,
  type TrainingMaxRow,
  type WeekRow,
  type WigwamDb,
} from './db.ts'
import type { Gym } from '../engine/types.ts'
import { CONNECTED_AT } from './connection.ts'
import { forAccount, onTheirOwn, whoseFile } from './person.ts'

// A backup is every table, verbatim. Restoring replaces everything on the
// phone, all or nothing: there is no merge, so there's nothing to get wrong.

export const BACKUP_APP = 'wigwam531'

export interface BackupFile {
  app: typeof BACKUP_APP
  schemaVersion: number
  exportedAt: string
  tables: Record<string, unknown[]>
}

export async function exportBackup(db: WigwamDb = defaultDb, now = Date.now()): Promise<BackupFile> {
  const tables: Record<string, unknown[]> = {}
  await db.transaction('r', appTables(db), async () => {
    for (const table of appTables(db)) {
      const rows: unknown[] = (await table.toArray()).map(ownFields)
      // The ids the app knows, not an account's, so the file opens on any phone.
      tables[table.name] = hasOwnIds(table.name) ? (rows as Array<{ id: string }>).map((r) => ({ ...r, id: plainId(r.id) })) : rows
    }
  })
  return { app: BACKUP_APP, schemaVersion: SCHEMA_VERSION, exportedAt: new Date(now).toISOString(), tables }
}

function isBackup(x: unknown): x is BackupFile {
  if (typeof x !== 'object' || x === null) return false
  const f = x as Partial<BackupFile>
  return (
    f.app === BACKUP_APP &&
    typeof f.schemaVersion === 'number' &&
    typeof f.exportedAt === 'string' &&
    typeof f.tables === 'object' &&
    f.tables !== null &&
    Object.values(f.tables).every(Array.isArray)
  )
}

/** Throws an error worth showing to the person holding the phone. */
export function parseBackup(text: string): BackupFile {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error("That file isn't a Wigwam531 backup.")
  }
  if (!isBackup(data)) throw new Error("That file isn't a Wigwam531 backup.")
  if (data.schemaVersion > SCHEMA_VERSION) {
    throw new Error('That backup came from a newer version of the app. Close and reopen the app to update it, then try again.')
  }
  return upgradeBackup(data)
}

/** Older backups are brought up to date here, one schema version at a time. */
function upgradeBackup(file: BackupFile): BackupFile {
  // Versions 2 to 10 only added tables, so older files restore as they are
  // and the new tables start empty.
  return { ...file, schemaVersion: SCHEMA_VERSION }
}

type Test = (value: unknown) => boolean
const text: Test = (v) => typeof v === 'string' && v !== ''
const anyText: Test = (v) => typeof v === 'string'
const number: Test = (v) => typeof v === 'number' && Number.isFinite(v)
const list: Test = Array.isArray
const map: Test = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const programDays: Test = (v) =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every((d: unknown) => {
    const day = d as Record<string, unknown> | null
    return map(day) && text(day?.id) && list(day?.mains) && list(day?.accessories)
  })
const program: Test = (v) => map(v) && programDays((v as Record<string, unknown>).days)

interface Shape {
  one: string
  many: string
  fields: Record<string, Test>
}
/** The row type is only there to catch a misspelt field. */
const shape = <Row>(one: string, many: string, fields: { [K in keyof Row]?: Test }): Shape => ({
  one,
  many,
  fields: fields as Record<string, Test>,
})

// What each row can't do without. Only what a screen would fail on belongs
// here: a field that's merely new or optional must never make an old backup
// look damaged.
const SHAPES: Record<string, Shape> = {
  settings: shape<Setting>('setting', 'settings', { key: text }),
  profiles: shape<ProfileRow>('profile', 'profiles', { id: text, name: anyText }),
  programs: shape<ProgramRow>('program', 'programs', {
    profileId: text,
    program: (v) => v === undefined || program(v),
    overrides: (v) => v === undefined || (map(v) && map((v as Record<string, unknown>).slots)),
  }),
  trainingMaxes: shape<TrainingMaxRow>('training max', 'training maxes', {
    id: text,
    profileId: text,
    exerciseId: text,
    lb: number,
    at: number,
  }),
  bodyweights: shape<BodyweightRow>('bodyweight', 'bodyweights', { id: text, profileId: text, lb: number, at: number }),
  gyms: shape<Gym>('gym', 'gyms', { id: text, bars: map, plates: list, dumbbells: list, kettlebells: list }),
  exercises: shape<CustomExerciseRow>('exercise', 'exercises', {
    id: text,
    name: anyText,
    equipment: list,
    muscles: map,
    reps: list,
  }),
  ratings: shape<RatingRow>('rating', 'ratings', { profileId: text, exerciseId: text }),
  weeks: shape<WeekRow>('week', 'weeks', { id: text, profileId: text, number, startedAt: number, days: map }),
  sessions: shape<SessionRow>('workout', 'workouts', { id: text, status: text, startedAt: number, participants: list }),
  entries: shape<EntryRow>("person's workout", "people's workouts", {
    id: text,
    // Empty for a day planned ahead.
    sessionId: anyText,
    profileId: text,
    weekId: text,
    dayId: text,
    swaps: map,
    accessories: list,
  }),
  sets: shape<SetRow>('logged set', 'logged sets', {
    id: text,
    profileId: text,
    sessionId: text,
    entryId: text,
    weekId: text,
    slotId: text,
    exerciseId: text,
    index: number,
    weight: number,
    reps: number,
    at: number,
  }),
  restrictions: shape<RestrictionRow>('restriction', 'restrictions', {
    id: text,
    profileId: text,
    name: text,
    muscles: list,
    patterns: list,
    tags: list,
  }),
  schemes: { one: 'scheme', many: 'schemes', fields: { id: text, name: anyText, kind: text } },
  templates: shape<TemplateRow>('saved program', 'saved programs', { id: text, days: programDays }),
  savedDays: shape<SavedDayRow>('saved day', 'saved days', { id: text, items: list }),
  conditioning: shape<ConditioningRow>('conditioning session', 'conditioning sessions', {
    id: text,
    profileId: text,
    weekId: text,
    activity: text,
    minutes: number,
    at: number,
  }),
  results: shape<ResultRow>('challenge result', 'challenge results', {
    id: text,
    profileId: text,
    kind: text,
    outcome: text,
    against: text,
    exerciseId: text,
    mine: map,
    theirs: map,
    at: number,
  }),
}

/**
 * Rows in a backup that don't look right, as "2 logged sets". A warning, not
 * a refusal: a slightly damaged backup may be the only copy there is.
 */
export function damagedRows(file: BackupFile): string[] {
  return Object.entries(SHAPES).flatMap(([table, { one, many, fields }]) => {
    const bad = (file.tables[table] ?? []).filter(
      (row) => !map(row) || Object.entries(fields).some(([key, test]) => !test((row as Record<string, unknown>)[key])),
    ).length
    return bad ? [`${bad} ${bad === 1 ? one : many}`] : []
  })
}

/**
 * An account is one person's, and this phone's other copies of it follow. So
 * a backup restored into one has to be theirs, and only their part goes in.
 */
async function fileForAccount(file: BackupFile, db: WigwamDb): Promise<BackupFile> {
  const names = describeBackup(file).profiles.join(', ')
  const [me] = await db.profiles.toArray()
  if (!me) {
    const whose = whoseFile(file)
    if (whose === undefined) throw new Error(`That backup has several people in it (${names}). Turn off automatic backup to restore it.`)
    return forAccount(file, whose)
  }
  if (!(file.tables['profiles'] as ProfileRow[] | undefined)?.some((p) => p.id === me.id)) {
    throw new Error(`That's not ${me.name}'s training${names ? `, it's ${names}'s` : ''}. Turn off automatic backup to restore it anyway.`)
  }
  const mine = forAccount(file, me.id)
  // Still in the group whose program they followed then? They carry on following it.
  const row = (file.tables['programs'] as ProgramRow[] | undefined)?.find((p) => p.profileId === me.id)
  if (!row?.followsGroup || !(await db.sharedPrograms.get(row.followsGroup))) return mine
  return { ...mine, tables: { ...mine.tables, programs: [row] } }
}

export async function importBackup(file: BackupFile, db: WigwamDb = defaultDb): Promise<void> {
  // Without an account there's no group to follow.
  const { tables } = db.synced ? await fileForAccount(file, db) : onTheirOwn(file)
  await db.transaction('rw', appTables(db), async () => {
    for (const table of appTables(db)) {
      await table.clear()
      const rows = tables[table.name]?.map(ownFields)
      if (rows?.length) await table.bulkAdd(rows)
    }
  })
}

export function describeBackup(file: BackupFile): { exportedAt: Date; profiles: string[] } {
  const profiles = (file.tables['profiles'] ?? []) as Array<{ name?: unknown; archived?: unknown; createdAt?: unknown }>
  return {
    exportedAt: new Date(file.exportedAt),
    // Rows come back in id order, and ids are random; creation order reads better.
    profiles: profiles
      .filter((p) => !p.archived && typeof p.name === 'string')
      .sort((a, b) => Number(a.createdAt) - Number(b.createdAt))
      .map((p) => p.name as string),
  }
}

const DAY = 24 * 60 * 60 * 1000
export const BACKUP_EVERY_DAYS = 7

export type BackupReason = 'weekDone' | 'never' | 'stale' | 'monthly'

export interface BackupState {
  lastBackupAt: number | null
  /** "Not now" on a week-finished prompt. */
  dismissedAt: number | null
  /** Everything is in an account as well (see account.ts), and since when. */
  inAccountSince?: number
  /** The most recent week finished, by anyone whose training is on this phone: a backup holds them all. */
  lastWeekDoneAt: number | null
  hasProfiles: boolean
}

/** With an account, a file is only for undoing a mistake: whatever is deleted on the phone goes from the account too. */
export const FILE_EVERY_DAYS = 30

/**
 * Why a backup should be offered right now, if at all. A week finished since
 * the last backup comes first, and "Not now" holds that prompt until the next
 * week finishes. "Never backed up" and "over a week old" stay until a backup
 * is saved.
 */
export function backupReminder(state: BackupState, now: number): BackupReason | undefined {
  if (!state.hasProfiles) return undefined
  if (state.inAccountSince !== undefined) {
    const since = Math.max(state.lastBackupAt ?? 0, state.inAccountSince)
    return now - since > FILE_EVERY_DAYS * DAY ? 'monthly' : undefined
  }
  const handled = Math.max(state.lastBackupAt ?? 0, state.dismissedAt ?? 0)
  if (state.lastWeekDoneAt !== null && state.lastWeekDoneAt > handled) return 'weekDone'
  if (state.lastBackupAt === null) return 'never'
  if (now - state.lastBackupAt > BACKUP_EVERY_DAYS * DAY) return 'stale'
  return undefined
}

export async function loadBackupState(db: WigwamDb = defaultDb): Promise<BackupState> {
  const profiles = (await db.profiles.toArray()).filter((p) => !p.archived)
  const finished = (await db.weeks.toArray()).flatMap((w) => (w.completedAt === undefined ? [] : [w.completedAt]))
  return {
    lastBackupAt: await getSetting<number | null>('lastBackupAt', null, db),
    dismissedAt: await getSetting<number | null>('backupDismissedAt', null, db),
    lastWeekDoneAt: finished.length ? Math.max(...finished) : null,
    hasProfiles: profiles.length > 0,
    ...(db.synced ? { inAccountSince: await getSetting(CONNECTED_AT, 0, db) } : {}),
  }
}

/** `whose` is for a file with one other person's training in it. */
export function backupFileName(now: Date, whose?: string): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const label = whose?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'backup'
  return `wigwam531-${label}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`
}
