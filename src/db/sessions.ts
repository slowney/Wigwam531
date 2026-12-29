import { findExercise } from '../data/exercises.ts'
import { findDay } from '../engine/deload.ts'
import { isExtraDay, weekDay } from '../engine/extra.ts'
import { dayLabel, type ProgramDay } from '../engine/program.ts'
import type { Stars } from '../engine/types.ts'
import { db as defaultDb, items, newId, type EntryRow, type SessionRow, type SetRow, type WigwamDb } from './db.ts'
import { freshFollow, type FollowChoice } from './followDay.ts'
import { freshEntry, freshExtra, openDay, plannedEntry } from './plans.ts'
import { changeDays, currentWeek, ensureFirstWeek, loadWeekProgram } from './weeks.ts'

// A workout from start to finish: who's in it, and the ways out of it.
// Everything about one in progress is written the moment it happens, here and
// in logging.ts and accessories.ts. Killing the app loses nothing. What this
// phone is showing of it is in screen.ts.

export async function activeSession(db: WigwamDb = defaultDb): Promise<SessionRow | undefined> {
  return db.sessions.where('status').equals('active').first()
}

/** What ties a workout to the ones others joined it from. */
export const linkOf = (s: SessionRow) => ({ workout: s.id, joined: s.joined })

export interface Participant {
  profileId: string
  /** A program day, or the id of an extra day they've planned. */
  dayId?: string
  /** Instead of a day: a new extra one, filled from a saved day if one's given. */
  extra?: { savedId?: string }
  /** Instead of a day: someone else's, at this person's weights. */
  follow?: FollowChoice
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
  for (const p of participants) await ensureFirstWeek(p.profileId, db, now)
  const tables = [db.sessions, db.entries, db.weeks, db.programs, db.profiles, db.savedDays, db.trainingMaxes, db.ratings, db.restrictions]
  await db.transaction('rw', tables, async () => {
    if (await activeSession(db)) throw new Error('A workout is already going. Finish it first.')
    for (const p of participants) {
      if (p.follow) {
        await db.entries.add(await freshFollow(p.profileId, p.follow, sessionId, db, now))
        continue
      }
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

export async function setEntryNotes(entryId: string, notes: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.entries.update(entryId, { notes })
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
      const dayId = weekDay(entry)
      const week = dayId === undefined ? undefined : await db.weeks.get(entry.weekId)
      const inWeek = dayId === undefined ? undefined : findDay(await loadWeekProgram(entry.profileId, week, db), dayId)
      // The day someone else's was done instead of may have left the program since.
      if (worked > 0 && week && dayId !== undefined && (inWeek || !entry.follow)) await changeDays(week, { [dayId]: 'done' }, db, now)
      const day = entry.follow ? undefined : inWeek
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
    if (week) await changeDays(week, { [entry.dayId]: 'skipped' }, db, now)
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
      const dayId = weekDay(entry)
      const week = entry.status === 'done' && dayId !== undefined ? await db.weeks.get(entry.weekId) : undefined
      if (!week || dayId === undefined || (entry.follow && week.days[dayId] !== 'done')) continue
      if (week.endedAt === undefined) await changeDays(week, { [dayId]: undefined }, db, now)
      else await db.weeks.update(week.id, items('days', { [dayId]: 'skipped' as const }))
    }
    await db.sets.where('sessionId').equals(sessionId).delete()
    await db.entries.where('sessionId').equals(sessionId).delete()
    await db.sessions.delete(sessionId)
  })
}

/** Whether the lifts these sets were logged on are still in the day, with the same sets and reps. */
function stillFits(day: ProgramDay, entry: EntryRow, sets: ReadonlyArray<SetRow>): boolean {
  return sets.every((s) => {
    if (s.warmup || s.role !== 'main') return true
    const slot = day.mains.find((m) => m.id === s.slotId)
    if (!slot || entry.swaps[s.slotId] !== undefined) return slot !== undefined
    return slot.exerciseId === s.exerciseId && (s.schemeId === undefined || s.schemeId === slot.schemeId)
  })
}

/**
 * Puts a finished workout back in progress with everything logged kept,
 * for one finished too early. Its days go back to to-do until it's
 * finished again. Not once anyone in it has moved on to a later week, or
 * changed a lift they did in it, and not while another workout is going.
 */
export async function reopenSession(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.sessions, db.entries, db.sets, db.weeks, db.programs, db.profiles], async () => {
    const session = await db.sessions.get(sessionId)
    if (!session || session.status === 'active') return
    if (await activeSession(db)) throw new Error('A workout is already going. Finish it first.')
    const entries = await db.entries.where('sessionId').equals(sessionId).toArray()
    for (const entry of entries) {
      const name = (await db.profiles.get(entry.profileId))?.name ?? 'Someone'
      const week = await currentWeek(entry.profileId, db)
      const dayId = weekDay(entry)
      // An extra day can be done after End week, so only a new week closes it.
      if (week?.id !== entry.weekId || (week.endedAt !== undefined && dayId !== undefined)) {
        throw new Error(`${name}'s week has ended since, so this workout can't be reopened.`)
      }
      if (dayId === undefined) continue
      // As it'll be once the day is open again.
      const program = await loadWeekProgram(entry.profileId, { ...week, days: { ...week.days, [dayId]: 'pending' } }, db)
      const day = program?.days.find((d) => d.id === dayId)
      // Someone else's day is kept whole in the workout, so nothing in their own program can change it.
      if (!entry.follow && !day) throw new Error(`That day isn't in ${name}'s program any more.`)
      if (!entry.follow && day && !stillFits(day, entry, await db.sets.where('entryId').equals(entry.id).toArray())) {
        throw new Error(`A lift from this workout has changed in ${name}'s program since, so it can't be reopened. Its sets can still be corrected.`)
      }
      // Logged nothing here, then did the day in another workout since.
      if (entry.status === 'empty' && week.days[dayId] === 'done') {
        throw new Error(`${name} has done that day in another workout since.`)
      }
    }
    for (const entry of entries) {
      const dayId = weekDay(entry)
      const week = entry.status === 'done' && dayId !== undefined ? await db.weeks.get(entry.weekId) : undefined
      if (week && dayId !== undefined) await changeDays(week, { [dayId]: undefined }, db, now)
      await db.entries.update(entry.id, { status: 'active' })
    }
    await db.sessions.update(sessionId, { status: 'active', endedAt: undefined })
  })
}
