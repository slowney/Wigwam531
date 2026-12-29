import { ACTIVITIES } from '../data/conditioning.ts'
import { findExercise } from '../data/exercises.ts'
import {
  activitiesFor,
  DEFAULT_CONDITIONING,
  doneToday,
  matchConditioning,
  nextConditioning,
  planConditioning,
  withSuggestions,
  type Activity,
  type ConditioningPrefs,
  type ConditioningSlot,
  type Effort,
  type WeekSoFar,
} from '../engine/conditioning.ts'
import { weekDay } from '../engine/extra.ts'
import { activeRestrictions } from '../engine/suggest.ts'
import { db as defaultDb, type ConditioningRow, type WigwamDb } from './db.ts'
import { loadGym } from './gyms.ts'
import { loadRestrictions } from './restrictions.ts'
import { ensureFirstWeek, loadWeekOverview } from './weeks.ts'

interface ConditioningEntry {
  /** Made when the sheet opens, so saving twice is still one session. */
  id: string
  activity: string
  effort: Effort
  minutes: number
  at: number
  note?: string
}

/** Logs a session to this week, or saves changes to one already logged. */
export async function saveConditioning(profileId: string, entry: ConditioningEntry, db: WigwamDb = defaultDb): Promise<void> {
  if (!(Number.isFinite(entry.minutes) && entry.minutes > 0)) throw new Error('How many minutes was it?')
  await ensureFirstWeek(profileId, db, entry.at)
  await db.transaction('rw', [db.conditioning, db.weeks], async () => {
    const before = await db.conditioning.get(entry.id)
    const weekId = before?.weekId ?? (await ensureFirstWeek(profileId, db, entry.at)).id
    const { note, ...rest } = entry
    await db.conditioning.put({ ...rest, profileId, weekId, ...(note?.trim() ? { note: note.trim() } : {}) })
  })
}

export async function deleteConditioning(id: string, db: WigwamDb = defaultDb): Promise<void> {
  await db.conditioning.delete(id)
}

export async function setConditioningPrefs(profileId: string, changes: Partial<ConditioningPrefs>, db: WigwamDb = defaultDb): Promise<void> {
  const { kinds, easy, hard } = changes
  // Only what changed: whatever's missing is the app's own (see `loadConditioning`).
  await db.profiles.update(profileId, {
    ...(kinds ? { 'conditioning.kinds': kinds } : {}),
    ...(easy !== undefined ? { 'conditioning.easy': easy } : {}),
    ...(hard !== undefined ? { 'conditioning.hard': hard } : {}),
  })
}

export interface Conditioning {
  prefs: ConditioningPrefs
  slots: ConditioningSlot<ConditioningRow>[]
  /** Done this week on top of the plan. */
  extra: ConditioningRow[]
  next?: ConditioningSlot<ConditioningRow>
  today?: ConditioningRow
  week: WeekSoFar
  /** What fits, by effort, the one left longest first. */
  options: Record<Effort, Activity[]>
  /** How long each activity took last time. */
  usual: Record<string, number>
}

/** This week's conditioning: what's planned, what's done and what's next. */
export async function loadConditioning(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<Conditioning | undefined> {
  const profile = await db.profiles.get(profileId)
  if (!profile) return undefined
  const prefs = { ...DEFAULT_CONDITIONING, ...profile.conditioning }
  const { week, program } = await loadWeekOverview(profileId, db)
  const rows = (await db.conditioning.where('profileId').equals(profileId).toArray()).sort((a, b) => a.at - b.at)

  const dayDoneAt: Record<string, number> = {}
  for (const entry of week ? await db.entries.where('weekId').equals(week.id).toArray() : []) {
    if (entry.status !== 'done') continue
    const session = await db.sessions.get(entry.sessionId)
    if (session) dayDoneAt[weekDay(entry) ?? entry.dayId] = session.endedAt ?? session.startedAt
  }

  const input = {
    kinds: prefs.kinds,
    equipment: new Set((await loadGym(undefined, db)).equipment),
    restrictions: activeRestrictions(await loadRestrictions(profileId, db), now),
    lastDone: new Map(rows.map((r) => [r.activity, r.at])),
  }
  const options = { easy: activitiesFor('easy', ACTIVITIES, input), hard: activitiesFor('hard', ACTIVITIES, input) }

  const days = program?.days ?? []
  const thisWeek = week ? rows.filter((r) => r.weekId === week.id) : []
  const { slots, extra } = matchConditioning(planConditioning(days, week?.type ?? 'normal', prefs, findExercise), thisWeek, dayDoneAt)
  const suggested = withSuggestions(slots, options)
  const soFar: WeekSoFar = {
    days,
    statuses: week?.days ?? {},
    dayDoneAt,
    now,
    lookup: findExercise,
  }
  return {
    prefs,
    slots: suggested,
    extra,
    next: nextConditioning(suggested, soFar),
    today: doneToday(thisWeek, now),
    week: soFar,
    options,
    usual: Object.fromEntries(rows.map((r) => [r.activity, r.minutes])),
  }
}
