import { HOME_GYM } from '../data/gym.ts'
import { resolveProgram } from '../engine/program.ts'
import type { BackupFile } from './backup.ts'
import { hasOwnIds, ownId, plainId, type EntryRow, type GymRow, type ProfileRow, type ProgramRow, type SessionRow, type SetRow, type Setting } from './db.ts'
import { OLD_SETTING } from './defaults.ts'

// One person's training, taken out of a backup. That's what goes into a file
// for their own phone, and into their account on the server. Only files go
// in and come out, so what an account will hold can be checked before it does.

/** The setting that says whose phone this is. */
export const OWNER = 'owner'
/** Settings that make sense on someone else's phone too. The rest describe this one. */
const SHARED_SETTINGS: readonly string[] = Object.values(OLD_SETTING)
/** Tables where every row belongs to one person, by profileId. */
export const PERSONAL = ['trainingMaxes', 'bodyweights', 'ratings', 'restrictions', 'weeks', 'entries', 'sets', 'conditioning', 'results'] as const

const rowsOf = <T>(file: BackupFile, table: string) => (file.tables[table] ?? []) as T[]

/** A group is only followed from inside it. Anywhere else, they have a copy of what they were running. */
const withoutGroup = (row: ProgramRow): ProgramRow =>
  row.followsGroup && row.program
    ? { profileId: row.profileId, program: resolveProgram(row.program, row.overrides), updatedAt: row.updatedAt }
    : row

/** A file as it makes sense on a phone that isn't in anyone's group. */
export const onTheirOwn = (file: BackupFile): BackupFile => ({
  ...file,
  tables: { ...file.tables, programs: rowsOf<ProgramRow>(file, 'programs').map(withoutGroup) },
})

/** Their own program, or a copy of what they were running if they followed someone else's. */
function programOf(file: BackupFile, profileId: string, now: number): ProgramRow[] {
  const all = rowsOf<ProgramRow>(file, 'programs').map(withoutGroup)
  const row = all.find((p) => p.profileId === profileId)
  if (!row?.followsProfileId) return row ? [row] : []
  const leader = all.find((p) => p.profileId === row.followsProfileId)?.program
  return leader ? [{ profileId, program: resolveProgram(leader, row.overrides), updatedAt: now }] : []
}

/**
 * Only this person's training, as an ordinary backup. Exercises, schemes,
 * saved programs and the garage's equipment go along, since their workouts
 * use them.
 */
export function onePerson(file: BackupFile, profileId: string, now = Date.now()): BackupFile {
  const profile = rowsOf<ProfileRow>(file, 'profiles').find((p) => p.id === profileId)
  if (!profile) throw new Error("That person isn't in there.")
  return {
    ...file,
    tables: {
      ...file.tables,
      ...Object.fromEntries(PERSONAL.map((t) => [t, rowsOf<{ profileId: string }>(file, t).filter((r) => r.profileId === profileId)])),
      profiles: [{ ...profile, archived: false }],
      programs: programOf(file, profileId, now),
      sessions: rowsOf<SessionRow>(file, 'sessions')
        .filter((s) => s.participants.includes(profileId))
        .map((s) => ({ ...s, participants: [profileId], activeProfileId: profileId, rotate: false })),
      settings: [
        { key: OWNER, value: profileId },
        ...rowsOf<Setting>(file, 'settings').filter((s) => SHARED_SETTINGS.includes(s.key)),
      ],
    },
  }
}

/** Whose training a file is. Undefined if it has several people's and doesn't say. */
export function whoseFile(file: BackupFile): string | undefined {
  const profiles = rowsOf<ProfileRow>(file, 'profiles')
  const owner = rowsOf<Setting>(file, 'settings').find((s) => s.key === OWNER)?.value
  const current = profiles.filter((p) => !p.archived)
  return (profiles.find((p) => p.id === owner) ?? (current.length === 1 ? current[0] : undefined))?.id
}

/**
 * What goes into this person's account: only theirs, with no id that someone
 * else could have as well, because the server would refuse all of it over one.
 */
export function forAccount(file: BackupFile, profileId: string, now = Date.now()): BackupFile {
  const mine = onePerson(file, profileId, now)
  // Two phones set up from the same old backup of a group each have the workouts they did together.
  const tail = `-${profileId.slice(0, 8)}`
  const workout = (id: string) => (id === '' || id.endsWith(tail) ? id : id + tail)
  const setting = (key: string) => rowsOf<Setting>(mine, 'settings').find((s) => s.key === key)?.value
  const listed = rowsOf<GymRow>(mine, 'gyms')
  const gyms: GymRow[] = listed.some((g) => plainId(g.id) === HOME_GYM.id) ? listed : [...listed, structuredClone(HOME_GYM)]
  const tables: Record<string, unknown[]> = {
    ...mine.tables,
    settings: [{ key: OWNER, value: profileId }],
    sessions: rowsOf<SessionRow>(mine, 'sessions').map((s) => ({ ...s, id: workout(s.id) })),
    entries: rowsOf<EntryRow>(mine, 'entries').map((e) => ({ ...e, sessionId: workout(e.sessionId) })),
    sets: rowsOf<SetRow>(mine, 'sets').map((s) => ({ ...s, sessionId: workout(s.sessionId) })),
    // Settings stay on the phone, so anything kept there that belongs with the training moves out of them.
    gyms: gyms.map((g) => ({
      ...g,
      ...(plainId(g.id) === HOME_GYM.id
        ? Object.fromEntries(
            (['rest', 'warmups'] as const).flatMap((k) => {
              const value = g[k] ?? setting(OLD_SETTING[k])
              return value === undefined ? [] : [[k, value]]
            }),
          )
        : {}),
    })),
  }
  for (const name of Object.keys(tables)) {
    if (hasOwnIds(name)) tables[name] = (tables[name] as Array<{ id: string }>).map((row) => ({ ...row, id: ownId(row.id) }))
  }
  return { ...mine, tables }
}
