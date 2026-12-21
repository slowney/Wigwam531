import { findExercise } from '../data/exercises.ts'
import { findDay } from '../engine/deload.ts'
import { isExtraDay } from '../engine/extra.ts'
import { dayLabel } from '../engine/program.ts'
import type { Stars } from '../engine/types.ts'
import { db as defaultDb, newId, type SessionRow, type WigwamDb } from './db.ts'
import { freshEntry, freshExtra, openDay, plannedEntry } from './plans.ts'
import { loadProgram } from './profiles.ts'
import { completedAtFor, currentWeek, ensureFirstWeek, loadWeekProgram } from './weeks.ts'

// A workout from start to finish: who's in it, whose tab is open, and the
// ways out of it. Everything about one in progress is written the moment it
// happens, here and in logging.ts and accessories.ts. Killing the app loses nothing.

export async function activeSession(db: WigwamDb = defaultDb): Promise<SessionRow | undefined> {
  return db.sessions.where('status').equals('active').first()
}

export interface Participant {
  profileId: string
  /** A program day, or the id of an extra day they've planned. */
  dayId?: string
  /** Instead of a day: a new extra one, filled from a saved day if one's given. */
  extra?: { savedId?: string }
}

export async function startSession(
  participants: Participant[],
  gymId = 'home',
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<string> {
  const first = participants[0]
  if (!first) throw new Error('Pick at least one person.')
  const sessionId = newId()
  await db.transaction('rw', [db.sessions, db.entries, db.weeks, db.programs, db.profiles, db.savedDays], async () => {
    if (await activeSession(db)) throw new Error('A workout is already going. Finish it first.')
    for (const p of participants) {
      if (p.extra) {
        await db.entries.add(await freshExtra(p.profileId, p.extra.savedId, sessionId, 'active', db, now))
        continue
      }
      if (p.dayId === undefined) throw new Error('Pick a day.')
      if (isExtraDay(p.dayId)) {
        const week = await ensureFirstWeek(p.profileId, db, now)
        const plan = await plannedEntry(p.profileId, week.id, p.dayId, db)
        if (!plan) throw new Error('That extra day has been started or thrown away.')
        await db.entries.update(plan.id, { sessionId, status: 'active' })
        continue
      }
      const { week, day } = await openDay(p.profileId, p.dayId, db, now)
      // A day planned earlier starts as planned: its accessories, swaps and all.
      const plan = await plannedEntry(p.profileId, week.id, p.dayId, db)
      if (plan) await db.entries.update(plan.id, { sessionId, status: 'active' })
      else await db.entries.add(await freshEntry(p.profileId, week, day, sessionId, 'active', db))
    }
    await db.sessions.add({
      id: sessionId,
      status: 'active',
      startedAt: now,
      gymId,
      participants: participants.map((p) => p.profileId),
      activeProfileId: first.profileId,
      rotate: participants.length > 1,
    })
  })
  return sessionId
}

export async function setActiveProfile(sessionId: string, profileId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.sessions.update(sessionId, { activeProfileId: profileId })
}

export async function setRotate(sessionId: string, rotate: boolean, db: WigwamDb = defaultDb): Promise<void> {
  await db.sessions.update(sessionId, { rotate })
}

export async function setEntryNotes(entryId: string, notes: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.entries.update(entryId, { notes })
}

/** Remembers an exercise folded or opened by hand, so it stays that way through a reload. */
export async function setCollapsed(
  entryId: string,
  slotId: string,
  collapsed: boolean,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    const entry = await db.entries.get(entryId)
    if (entry) await db.entries.update(entryId, { collapsed: { ...entry.collapsed, [slotId]: collapsed } })
  })
}

/** How the whole workout felt. Undefined clears it. */
export async function rateEntry(entryId: string, rating: Stars | undefined, db: WigwamDb = defaultDb): Promise<void> {
  await db.entries.update(entryId, { rating })
}

/**
 * Marks each person's day done if they logged at least one working set.
 * Someone who logged nothing keeps the day pending to do another time.
 */
export async function finishSession(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.sets, db.weeks, db.programs], async () => {
    for (const entry of await db.entries.where('sessionId').equals(sessionId).toArray()) {
      const worked = await db.sets
        .where('entryId')
        .equals(entry.id)
        .filter((s) => !s.warmup)
        .count()
      // An extra day is on top of the week, so it finishes nothing in it.
      const week = worked > 0 && !isExtraDay(entry.dayId) ? await db.weeks.get(entry.weekId) : undefined
      if (week) {
        const days = { ...week.days, [entry.dayId]: 'done' as const }
        const program = await loadProgram(entry.profileId, db)
        await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
      }
      const day = isExtraDay(entry.dayId)
        ? undefined
        : findDay(await loadWeekProgram(entry.profileId, await db.weeks.get(entry.weekId), db), entry.dayId)
      await db.entries.update(entry.id, {
        ...(day ? { label: dayLabel(day, findExercise) } : {}),
        status: worked > 0 ? 'done' : 'empty',
        restEndsAt: undefined,
        restSeconds: undefined,
      })
    }
    await db.sessions.update(sessionId, { status: 'done', endedAt: now })
  })
}

/**
 * Skips one person's day from inside a workout: the day is marked skipped
 * (its lifts keep their TMs) and they leave the workout. Refused once they've
 * logged a working set; warm-ups alone go with them. An extra day just goes:
 * there's no day in the week to skip. Returns whether the
 * workout is still going, since it ends when nobody's left.
 */
export async function skipEntry(entryId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<'continues' | 'ended'> {
  return db.transaction('rw', [db.sessions, db.entries, db.sets, db.weeks, db.programs], async () => {
    const entry = await db.entries.get(entryId)
    if (!entry) return 'continues'
    const sets = await db.sets.where('entryId').equals(entryId).toArray()
    if (sets.some((s) => !s.warmup)) throw new Error('Sets are logged for this day. Finish the workout instead.')
    await db.sets.bulkDelete(sets.map((s) => s.id))
    const week = isExtraDay(entry.dayId) ? undefined : await db.weeks.get(entry.weekId)
    if (week) {
      const days = { ...week.days, [entry.dayId]: 'skipped' as const }
      const program = await loadProgram(entry.profileId, db)
      await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
    }
    await db.entries.delete(entryId)
    const session = await db.sessions.get(entry.sessionId)
    if (!session) return 'ended'
    const participants = session.participants.filter((id) => id !== entry.profileId)
    if (participants.length === 0) {
      await db.sessions.delete(session.id)
      return 'ended'
    }
    await db.sessions.update(session.id, {
      participants,
      activeProfileId: participants.includes(session.activeProfileId) ? session.activeProfileId : participants[0]!,
      rotate: session.rotate && participants.length > 1,
    })
    return 'continues'
  })
}

/**
 * For a workout started by mistake. Refuses once anything has been logged.
 * A day that was planned ahead goes back to being a plan, picks and all.
 */
export async function discardSession(sessionId: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.sets], async () => {
    if (await db.sets.where('sessionId').equals(sessionId).count()) {
      throw new Error('Sets are logged in this workout. Finish it instead.')
    }
    for (const entry of await db.entries.where('sessionId').equals(sessionId).toArray()) {
      if (entry.plannedAt === undefined) await db.entries.delete(entry.id)
      else await db.entries.update(entry.id, { sessionId: '', status: 'planned', restEndsAt: undefined, restSeconds: undefined })
    }
    await db.sessions.delete(sessionId)
  })
}

/**
 * Removes a finished workout and every set logged in it: a dummy run, or
 * one logged by mistake. Its days go back to to-do while their week is
 * still going. In a week that has ended they count as skipped, since
 * nothing is logged for them any more. A TM Start Week already moved
 * because of it stays where it is.
 */
export async function deleteSession(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.sets, db.weeks, db.programs], async () => {
    const session = await db.sessions.get(sessionId)
    if (!session) return
    if (session.status === 'active') throw new Error('This workout is still going. Finish or discard it instead.')
    for (const entry of await db.entries.where('sessionId').equals(sessionId).toArray()) {
      const week = entry.status === 'done' && !isExtraDay(entry.dayId) ? await db.weeks.get(entry.weekId) : undefined
      if (!week) continue
      const days = { ...week.days }
      if (week.endedAt === undefined) {
        delete days[entry.dayId]
        const program = await loadProgram(entry.profileId, db)
        await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
      } else {
        await db.weeks.update(week.id, { days: { ...days, [entry.dayId]: 'skipped' } })
      }
    }
    await db.sets.where('sessionId').equals(sessionId).delete()
    await db.entries.where('sessionId').equals(sessionId).delete()
    await db.sessions.delete(sessionId)
  })
}

/**
 * Puts a finished workout back in progress with everything logged kept,
 * for one finished too early. Its days go back to to-do until it's
 * finished again. Not once anyone in it has moved on to a later week, and
 * not while another workout is going.
 */
export async function reopenSession(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.weeks, db.programs, db.profiles], async () => {
    const session = await db.sessions.get(sessionId)
    if (!session || session.status === 'active') return
    if (await activeSession(db)) throw new Error('A workout is already going. Finish it first.')
    const entries = await db.entries.where('sessionId').equals(sessionId).toArray()
    for (const entry of entries) {
      const name = (await db.profiles.get(entry.profileId))?.name ?? 'Someone'
      const week = await currentWeek(entry.profileId, db)
      const extra = isExtraDay(entry.dayId)
      // An extra day can be done after End week, so only a new week closes it.
      if (week?.id !== entry.weekId || (week.endedAt !== undefined && !extra)) {
        throw new Error(`${name}'s week has ended since, so this workout can't be reopened.`)
      }
      if (extra) continue
      if (!(await loadWeekProgram(entry.profileId, week, db))?.days.some((d) => d.id === entry.dayId)) {
        throw new Error(`That day isn't in ${name}'s program any more.`)
      }
      // Logged nothing here, then did the day in another workout since.
      if (entry.status === 'empty' && week.days[entry.dayId] === 'done') {
        throw new Error(`${name} has done that day in another workout since.`)
      }
    }
    for (const entry of entries) {
      const week = entry.status === 'done' && !isExtraDay(entry.dayId) ? await db.weeks.get(entry.weekId) : undefined
      if (week) {
        const days = { ...week.days }
        delete days[entry.dayId]
        const program = await loadProgram(entry.profileId, db)
        await db.weeks.update(week.id, { days, completedAt: completedAtFor(week, days, program, now) })
      }
      await db.entries.update(entry.id, { status: 'active' })
    }
    await db.sessions.update(sessionId, { status: 'active', endedAt: undefined })
  })
}
