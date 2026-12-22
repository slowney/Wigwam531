import { describe, expect, it } from 'vitest'
import { exportBackup, importBackup, parseBackup } from '../src/db/backup.ts'
import { getSetting, setSetting, type WigwamDb } from '../src/db/db.ts'
import { saveRestTimes, loadDefaults } from '../src/db/defaults.ts'
import { loadPastWorkout, loadPastWorkouts } from '../src/db/history.ts'
import {
  claimPhone,
  exportPerson,
  loadOthers,
  loadOwner,
  markHandedOver,
  removePerson,
  setUpPhone,
  settleOwner,
} from '../src/db/owner.ts'
import { loadHome } from '../src/db/overview.ts'
import { planDay } from '../src/db/plans.ts'
import { loadProgram, loadTms } from '../src/db/profiles.ts'
import { editProgram, overrideSlot } from '../src/db/programs.ts'
import { ensureSeeded } from '../src/db/seed.ts'
import { activeSession, deleteSession, finishSession, startSession } from '../src/db/sessions.ts'
import { renameProgram } from '../src/engine/programEdit.ts'
import { addFollower, addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

const MINE = lifts(200, 300, 120, 400)
const THEIRS = lifts(150, 200, 90, 250)

/** A phone from before: a leader and a follower, a workout together, and one each of their own. */
async function sharedPhone() {
  const db = freshDb()
  const lead = await addLeader(db, 'Lead', MINE)
  const pat = await addFollower(db, 'Pat', lead, THEIRS)
  const together = await doWorkout(
    db,
    [
      { profileId: lead, dayId: 'd1', star: 3, accessories: ['db-curl'] },
      { profileId: pat, dayId: 'd1', star: 2 },
    ],
    1_000,
  )
  const alone = await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 3 }], 100_000)
  const patAlone = await doWorkout(db, [{ profileId: pat, dayId: 'd2', star: 1 }], 200_000)
  return { db, lead, pat, together, alone, patAlone }
}

const setsOf = async (db: WigwamDb, id: string) =>
  (await db.sets.where('profileId').equals(id).toArray())
    .sort((a, b) => a.at - b.at)
    .map(({ exerciseId, weight, reps, at }) => ({ exerciseId, weight, reps, at }))

describe('whose phone it is', () => {
  it('is nobody’s at first, then whoever sets it up', async () => {
    const db = freshDb()
    expect(await loadOwner(db)).toEqual({ me: undefined, others: [], training: false })
    const input = { name: 'Me', color: '#f2a33a', program: { kind: 'preset' as const, presetId: 'nsuns-4day' }, tms: MINE, ratingPreset: 'blank' as const }
    const id = await setUpPhone(input, db)
    expect((await loadOwner(db)).me?.id).toBe(id)
    await expect(setUpPhone(input, db)).rejects.toThrow('set up already')
    expect(await db.profiles.count()).toBe(1)
  })

  it('needs no asking with one person on it, whoever was archived', async () => {
    const db = freshDb()
    const gone = await addLeader(db, 'Gone', THEIRS)
    const lead = await addLeader(db, 'Lead', MINE)
    await db.profiles.update(gone, { archived: true })
    await ensureSeeded(db)
    const owner = await loadOwner(db)
    expect(owner.me?.id).toBe(lead)
    expect(owner.others.map((p) => p.name)).toEqual(['Gone'])
  })

  it('is asked with several people on it, and launching settles nothing by itself', async () => {
    const { db } = await sharedPhone()
    const before = await exportBackup(db, 0)
    await settleOwner(db)
    expect((await loadOwner(db)).me).toBeUndefined()
    expect((await loadOwner(db)).others.map((p) => p.name)).toEqual(['Lead', 'Pat'])
    expect(await loadOthers(db)).toEqual([])
    expect((await exportBackup(db, 0)).tables).toEqual(before.tables)
  })

  it('waits for a workout to finish, which carries on for everyone in it', async () => {
    const { db, lead, pat } = await sharedPhone()
    const now = await startSession([{ profileId: lead, dayId: 'd3' }, { profileId: pat, dayId: 'd3' }], 'home', db, 300_000)
    expect((await loadOwner(db)).training).toBe(true)
    await expect(claimPhone(lead, db)).rejects.toThrow('Finish the workout')
    await ensureSeeded(db)
    expect((await activeSession(db))?.participants).toEqual([lead, pat])
    await finishSession(now, db, 300_100)
    await claimPhone(lead, db)
    expect((await loadOwner(db)).me?.id).toBe(lead)
  })

  it('goes back to asking when an old backup of several people is restored', async () => {
    const old = await sharedPhone()
    const file = parseBackup(JSON.stringify(await exportBackup(old.db)))
    const { db, lead } = await sharedPhone()
    await claimPhone(lead, db)
    await importBackup(file, db)
    await ensureSeeded(db)
    expect((await loadOwner(db)).me).toBeUndefined()
  })
})

describe('making it one person’s phone', () => {
  it('changes nobody’s sets, and gives each their own workouts', async () => {
    const { db, lead, pat, together } = await sharedPhone()
    const [mine, theirs] = [await setsOf(db, lead), await setsOf(db, pat)]
    await claimPhone(lead, db)

    expect(await setsOf(db, lead)).toEqual(mine)
    expect(await setsOf(db, pat)).toEqual(theirs)
    for (const s of await db.sessions.toArray()) {
      expect(s.participants).toHaveLength(1)
      expect(s.activeProfileId).toBe(s.participants[0])
    }
    // Every set, entry and workout still agree on who and where.
    const entries = new Map((await db.entries.toArray()).map((e) => [e.id, e]))
    const sessions = new Map((await db.sessions.toArray()).map((s) => [s.id, s]))
    for (const set of await db.sets.toArray()) {
      const entry = entries.get(set.entryId)!
      expect([set.sessionId, set.profileId]).toEqual([entry.sessionId, entry.profileId])
      expect(sessions.get(set.sessionId)!.participants).toEqual([set.profileId])
    }
    // Mine keeps its address, and both lists are as long as before.
    expect((await loadPastWorkout(together, db)).people.map((p) => p.profile.name)).toEqual(['Lead'])
    expect((await loadPastWorkouts(lead, 9, db)).total).toBe(2)
    expect((await loadPastWorkouts(pat, 9, db)).total).toBe(2)
  })

  it('is safe to do again, for either of them', async () => {
    const { db, lead, pat } = await sharedPhone()
    await claimPhone(lead, db)
    const once = await exportBackup(db, 0)
    await claimPhone(lead, db)
    expect((await exportBackup(db, 0)).tables).toEqual(once.tables)
    await claimPhone(pat, db)
    expect((await loadOwner(db)).me?.id).toBe(pat)
    expect((await db.sets.count())).toBe(once.tables['sets']!.length)
  })

  it('leaves a follower with the program they were running, their own changes included', async () => {
    const { db, lead, pat } = await sharedPhone()
    await overrideSlot(pat, 'd4-t1', { exerciseId: 'trap-bar-deadlift' }, db)
    const running = await loadProgram(pat, db)
    await claimPhone(pat, db)
    expect(await loadProgram(pat, db)).toEqual(running)
    await editProgram(lead, (p) => renameProgram(p, 'Changed since'), db)
    expect(await loadProgram(pat, db)).toEqual(running)
    // Theirs to restructure now, which a follower's never was.
    await editProgram(pat, (p) => renameProgram(p, 'Mine'), db)
    expect((await loadProgram(pat, db))?.name).toBe('Mine')
  })

  it('means deleting your part of a workout leaves everyone else’s', async () => {
    const { db, lead, pat, together } = await sharedPhone()
    const theirs = await setsOf(db, pat)
    await claimPhone(lead, db)
    await deleteSession(together, db)
    expect(await setsOf(db, pat)).toEqual(theirs)
    expect((await loadHome(pat, db)).overview.pending.map((d) => d.id)).toEqual(['d3', 'd4'])
    expect((await loadHome(lead, db)).overview.pending.map((d) => d.id)).toEqual(['d1', 'd3', 'd4'])
  })
})

describe('moving someone to their own phone', () => {
  it('takes all of their training and nothing of anyone else’s', async () => {
    const { db, lead, pat, patAlone } = await sharedPhone()
    await saveRestTimes({ heavy: 240 }, db)
    await setSetting('lastBackupAt', 5, db)
    await planDay(pat, 'd3', db, 250_000)
    await claimPhone(lead, db)
    const file = parseBackup(JSON.stringify(await exportPerson(pat, db)))
    expect(JSON.stringify(file)).not.toContain(lead)
    expect(JSON.stringify(file)).not.toContain('Lead')

    const phone = freshDb()
    await importBackup(file, phone)
    await ensureSeeded(phone)
    const owner = await loadOwner(phone)
    expect(owner.me?.name).toBe('Pat')
    expect(owner.others).toEqual([])
    expect(await setsOf(phone, pat)).toEqual(await setsOf(db, pat))
    expect(await loadTms(pat, phone)).toEqual(await loadTms(pat, db))
    expect(await loadProgram(pat, phone)).toEqual(await loadProgram(pat, db))
    expect(await loadHome(pat, phone, 300_000)).toEqual(await loadHome(pat, db, 300_000))
    expect(Object.keys((await loadHome(pat, phone)).plans)).toEqual(['d3'])
    expect((await loadPastWorkout(patAlone, phone)).people).toHaveLength(1)
    // The garage's settings go along; this phone's own don't.
    expect((await loadDefaults(phone)).rest.heavy).toBe(240)
    expect(await getSetting('lastBackupAt', null, phone)).toBeNull()
    // And it carries on from there.
    await doWorkout(phone, [{ profileId: pat, dayId: 'd3', star: 2 }], 400_000)
    expect((await loadPastWorkouts(pat, 9, phone)).total).toBe(3)
  })

  it('only removes them once their file has been saved', async () => {
    const { db, lead, pat } = await sharedPhone()
    await claimPhone(lead, db)
    const mine = await setsOf(db, lead)
    await expect(removePerson(pat, db)).rejects.toThrow('Save their file first')
    await expect(removePerson(lead, db)).rejects.toThrow('whose phone this is')
    expect(await loadOthers(db)).toMatchObject([{ profile: { name: 'Pat' }, workouts: 2 }])

    await markHandedOver(pat, db, 9)
    expect((await loadOthers(db))[0]!.handedOverAt).toBe(9)
    await removePerson(pat, db)
    expect(await loadOthers(db)).toEqual([])
    const left = JSON.stringify(await exportBackup(db))
    expect(left).not.toContain(pat)
    expect(await setsOf(db, lead)).toEqual(mine)
    expect((await loadPastWorkouts(lead, 9, db)).total).toBe(2)
  })

  it('needs a new file if the phone has been theirs since the last one', async () => {
    const { db, lead, pat } = await sharedPhone()
    await claimPhone(lead, db)
    await markHandedOver(pat, db, 9)
    await claimPhone(pat, db)
    await doWorkout(db, [{ profileId: pat, dayId: 'd3', star: 2 }], 400_000)
    await claimPhone(lead, db)
    await expect(removePerson(pat, db)).rejects.toThrow('Save their file first')
  })
})

describe('every table with people in it', () => {
  it('goes into a file for one person, and off the phone with them', async () => {
    const { db, lead, pat } = await sharedPhone()
    await claimPhone(lead, db)
    // A row for each person in every table that has them. A new table fails here until owner.ts knows about it.
    const personal = db.tables.filter((t) => t.schema.idxByName['profileId'] !== undefined || t.schema.primKey.keyPath === 'profileId')
    expect(personal.map((t) => t.name)).toContain('conditioning')
    for (const table of personal) {
      if (table.name === 'programs') continue
      for (const profileId of [lead, pat]) await table.put({ id: `${table.name}-${profileId}`, profileId, exerciseId: 'squat', days: {} })
    }
    const file = await exportPerson(pat, db)
    for (const { name } of personal) {
      const rows = file.tables[name] as Array<{ profileId: string }>
      expect(rows.length, name).toBeGreaterThan(0)
      expect(new Set(rows.map((r) => r.profileId)), name).toEqual(new Set([pat]))
    }
    await markHandedOver(pat, db)
    await removePerson(pat, db)
    for (const table of personal) {
      expect(new Set((await table.toArray()).map((r) => (r as { profileId: string }).profileId)), table.name).toEqual(new Set([lead]))
    }
  })
})
