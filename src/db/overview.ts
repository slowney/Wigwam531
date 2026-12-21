import { isExtraDay } from '../engine/extra.ts'
import type { Program } from '../engine/program.ts'
import type { Gym } from '../engine/types.ts'
import { db as defaultDb, type EntryRow, type ProfileRow, type SavedDayRow, type SessionRow, type SetRow, type WeekRow, type WigwamDb } from './db.ts'
import { loadDefaults } from './defaults.ts'
import { loadGym } from './gyms.ts'
import { loadPlans } from './plans.ts'
import { loadProfiles, loadProgram, loadTms } from './profiles.ts'
import { loadSavedDays } from './savedDays.ts'
import { activeSession } from './sessions.ts'
import { canChangeDeload, loadWeekOverview, loadWeekReview, loadWeeks, type WeekOverview, type WeekReview } from './weeks.ts'
import type { WarmupPlan } from '../engine/defaults.ts'

// What the screens around a workout show: Home, Start workout, a person's
// week, and Start Week.

export interface HomeData {
  profiles: ProfileRow[]
  overviews: Record<string, WeekOverview>
  /** Days planned ahead, by person then day. */
  plans: Record<string, Record<string, EntryRow>>
  active?: SessionRow
}

export async function loadHome(db: WigwamDb = defaultDb): Promise<HomeData> {
  const profiles = await loadProfiles(db)
  const overviews: HomeData['overviews'] = {}
  const plans: HomeData['plans'] = {}
  for (const p of profiles) {
    const o = (overviews[p.id] = await loadWeekOverview(p.id, db))
    plans[p.id] = o.week ? await loadPlans(p.id, o.week.id, db) : {}
  }
  return { profiles, overviews, plans, active: await activeSession(db) }
}

export interface StartData extends HomeData {
  saved: SavedDayRow[]
  /** Who trained last time. */
  lastGroup: string[]
}

export async function loadStart(db: WigwamDb = defaultDb): Promise<StartData> {
  const last = (await db.sessions.toArray()).sort((a, b) => b.startedAt - a.startedAt)[0]
  return { ...(await loadHome(db)), saved: await loadSavedDays(db), lastGroup: last?.participants ?? [] }
}

export interface WeekPage {
  profile: ProfileRow
  overview: WeekOverview
  /** The program as written, whatever this week folded its days into. */
  written?: Program
  /** Which workout did each day this week. */
  doneIn: Record<string, string>
  /** Extra days done or planned this week, the done ones first. */
  extras: EntryRow[]
  plans: Record<string, EntryRow>
  tms: Record<string, number>
  weeks: WeekRow[]
  history: SetRow[]
  gym: Gym
  warmups: WarmupPlan
  canChangeDeload: boolean
  inWorkout: boolean
}

export async function loadWeekPage(profileId: string, db: WigwamDb = defaultDb): Promise<WeekPage | undefined> {
  const profile = await db.profiles.get(profileId)
  if (!profile) return undefined
  const overview = await loadWeekOverview(profileId, db)
  const { week } = overview
  const doneIn: Record<string, string> = {}
  const extras: EntryRow[] = []
  for (const entry of week ? await db.entries.where('weekId').equals(week.id).toArray() : []) {
    if (isExtraDay(entry.dayId)) {
      if (entry.status === 'done' || entry.status === 'planned') extras.push(entry)
    } else if (entry.status === 'done') doneIn[entry.dayId] = entry.sessionId
  }
  return {
    profile,
    overview,
    written: await loadProgram(profileId, db),
    doneIn,
    extras: extras.sort((a, b) => Number(a.status === 'planned') - Number(b.status === 'planned')),
    plans: week ? await loadPlans(profileId, week.id, db) : {},
    tms: await loadTms(profileId, db),
    // Restarted weeks too: the planner needs them to know which sets were a deload's.
    weeks: await db.weeks.where('profileId').equals(profileId).toArray(),
    history: await db.sets.where('profileId').equals(profileId).toArray(),
    gym: await loadGym(undefined, db),
    warmups: (await loadDefaults(db)).warmups,
    canChangeDeload: week ? await canChangeDeload(week, db) : false,
    inWorkout: (await activeSession(db))?.participants.includes(profileId) ?? false,
  }
}

export interface WeekToStart {
  profile: ProfileRow
  overview: WeekOverview
  review: WeekReview
  /** The program as written: next week's days, whatever this week folded them into. */
  program?: Program
  weeks: WeekRow[]
}

/** Who Start Week is for: the people named, or everyone whose week is finished. */
export async function loadWeeksToStart(ids?: ReadonlyArray<string>, db: WigwamDb = defaultDb): Promise<WeekToStart[]> {
  const out: WeekToStart[] = []
  for (const profile of await loadProfiles(db)) {
    if (ids && !ids.includes(profile.id)) continue
    const overview = await loadWeekOverview(profile.id, db)
    if (!ids && !overview.complete) continue
    const review = await loadWeekReview(profile.id, db)
    if (review) {
      out.push({ profile, overview, review, program: await loadProgram(profile.id, db), weeks: await loadWeeks(profile.id, db) })
    }
  }
  return out
}
