import { exportBackup, type BackupFile } from './backup.ts'
import { appTables, db as defaultDb, getSetting, newId, setSetting, type ProfileRow, type SessionRow, type WigwamDb } from './db.ts'
import { createProfile, detachFollower, loadEveryone, loadProgram, type NewProfile } from './profiles.ts'
import { activeSession } from './sessions.ts'

// Whose phone this is. The app keeps one person per phone, but it used to
// log a whole group on one, so a phone (or an old backup) can still hold
// several people. They pick who it belongs to once. The others stay in the
// database until their training has been moved to their own phone.

const OWNER = 'owner'
const HANDED_OVER = 'handedOver'
/** Settings that make sense on someone else's phone too. The rest describe this one. */
const SHARED_SETTINGS = ['restTimes', 'warmups']
/** Tables where every row belongs to one person, by profileId. */
const PERSONAL = ['trainingMaxes', 'bodyweights', 'ratings', 'restrictions', 'weeks', 'entries', 'sets', 'conditioning'] as const

export interface Owner {
  /** Undefined on a new phone, and on one with several people until it's been asked. */
  me?: ProfileRow
  /** Anyone else with training here, archived people included. */
  others: ProfileRow[]
  /** A workout is going, so whose phone it is has to wait. */
  training: boolean
}

export async function loadOwner(db: WigwamDb = defaultDb): Promise<Owner> {
  const everyone = await loadEveryone(db)
  const chosen = await getSetting<string | undefined>(OWNER, undefined, db)
  const current = everyone.filter((p) => !p.archived)
  const me = everyone.find((p) => p.id === chosen) ?? (current.length === 1 ? current[0] : undefined)
  return { me, others: everyone.filter((p) => p.id !== me?.id), training: (await activeSession(db)) !== undefined }
}

/**
 * Makes this someone's phone. Anyone following another person's program
 * gets a copy of what they were running, and workouts done together are
 * split into one each, so that changing or deleting your own can never
 * touch anyone else's.
 */
export async function claimPhone(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.settings, db.profiles, db.programs, db.sessions, db.entries, db.sets], async () => {
    if (!(await db.profiles.get(profileId))) throw new Error("That person isn't on this phone.")
    if (await activeSession(db)) throw new Error('Finish the workout first.')
    for (const p of await db.programs.toArray()) if (p.followsProfileId) await detachFollower(p.profileId, db, now)
    for (const s of await db.sessions.filter((x) => x.participants.length > 1).toArray()) await splitSession(s, profileId, db)
    await db.profiles.update(profileId, { archived: false })
    await setSetting(OWNER, profileId, db)
    // A file saved for them earlier won't have what they log from here on.
    await forgetHandover(profileId, db)
  })
}

/** First run: makes a profile, and the phone is theirs. */
export async function setUpPhone(input: NewProfile, db: WigwamDb = defaultDb, now = Date.now()): Promise<string> {
  if ((await loadOwner(db)).me) throw new Error('This phone is set up already.')
  const id = await createProfile(input, db, now)
  await claimPhone(id, db, now)
  return id
}

async function forgetHandover(profileId: string, db: WigwamDb): Promise<void> {
  const { [profileId]: _, ...rest } = await getSetting<Record<string, number>>(HANDED_OVER, {}, db)
  await setSetting(HANDED_OVER, rest, db)
}

/** Everyone's part of a workout becomes a workout of their own. `keeper` keeps the original, if they were in it. */
async function splitSession(session: SessionRow, keeper: string, db: WigwamDb): Promise<void> {
  const alone = (id: string) => ({ participants: [id], activeProfileId: id, rotate: false })
  const stays = session.participants.includes(keeper) ? keeper : session.participants[0]!
  for (const id of session.participants) {
    if (id === stays) continue
    const theirs = { sessionId: newId() }
    const moved = await db.entries.where('sessionId').equals(session.id).filter((e) => e.profileId === id).modify(theirs)
    await db.sets.where('sessionId').equals(session.id).filter((s) => s.profileId === id).modify(theirs)
    if (moved) await db.sessions.add({ ...session, ...alone(id), id: theirs.sessionId })
  }
  await db.sessions.update(session.id, alone(stays))
}

/** On launch, and after a restore: a phone with one person on it doesn't need asking. */
export async function settleOwner(db: WigwamDb = defaultDb): Promise<void> {
  if ((await getSetting<string | undefined>(OWNER, undefined, db)) !== undefined) return
  const { me, training } = await loadOwner(db)
  if (me && !training) await claimPhone(me.id, db)
}

export interface OtherPerson {
  profile: ProfileRow
  workouts: number
  /** When their file was last saved. */
  handedOverAt?: number
}

/** The people whose training is still on this phone, for Settings. */
export async function loadOthers(db: WigwamDb = defaultDb): Promise<OtherPerson[]> {
  const { me, others } = await loadOwner(db)
  // Until the phone has an owner, nobody on it is an "other".
  if (!me) return []
  const saved = await getSetting<Record<string, number>>(HANDED_OVER, {}, db)
  const out: OtherPerson[] = []
  for (const profile of others) {
    const workouts = await db.entries.where('profileId').equals(profile.id).filter((e) => e.status === 'done').count()
    out.push({ profile, workouts, ...(saved[profile.id] !== undefined ? { handedOverAt: saved[profile.id] } : {}) })
  }
  return out
}

/**
 * One person's training as an ordinary backup file, to restore on their own
 * phone. Nobody else is in it. Exercises, schemes, saved programs and the
 * garage's equipment go along, since their workouts use them.
 */
export async function exportPerson(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<BackupFile> {
  const profile = await db.profiles.get(profileId)
  if (!profile) throw new Error("That person isn't on this phone.")
  const file = await exportBackup(db, now)
  const rows = <T>(table: string) => (file.tables[table] ?? []) as T[]
  const program = await loadProgram(profileId, db)
  return {
    ...file,
    tables: {
      ...file.tables,
      ...Object.fromEntries(PERSONAL.map((t) => [t, rows<{ profileId: string }>(t).filter((r) => r.profileId === profileId)])),
      profiles: [{ ...profile, archived: false }],
      programs: program ? [{ profileId, program, updatedAt: now }] : [],
      sessions: rows<SessionRow>('sessions')
        .filter((s) => s.participants.includes(profileId))
        .map((s) => ({ ...s, participants: [profileId], activeProfileId: profileId, rotate: false })),
      settings: [
        { key: OWNER, value: profileId },
        ...rows<{ key: string }>('settings').filter((s) => SHARED_SETTINGS.includes(s.key)),
      ],
    },
  }
}

export async function markHandedOver(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const saved = await getSetting<Record<string, number>>(HANDED_OVER, {}, db)
    await setSetting(HANDED_OVER, { ...saved, [profileId]: now }, db)
  })
}

/** Takes someone off this phone for good. Refused while the only copy of their training is here. */
export async function removePerson(profileId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', appTables(db), async () => {
    const { me, training } = await loadOwner(db)
    if (!me || me.id === profileId) throw new Error("That's whose phone this is.")
    if (training) throw new Error('Finish the workout first.')
    const saved = await getSetting<Record<string, number>>(HANDED_OVER, {}, db)
    if (saved[profileId] === undefined && (await db.sets.where('profileId').equals(profileId).count())) {
      throw new Error('Save their file first. This phone has the only copy of their training.')
    }
    for (const table of PERSONAL) await db.table(table).where('profileId').equals(profileId).delete()
    // claimPhone gave everyone workouts of their own, so none of these is anyone else's.
    await db.sessions.filter((s) => s.participants.every((id) => id === profileId)).delete()
    await db.programs.delete(profileId)
    await db.profiles.delete(profileId)
    await forgetHandover(profileId, db)
  })
}
