import { isApart, weekDay } from '../engine/extra.ts'
import type { Program } from '../engine/program.ts'
import type { Gym } from '../engine/types.ts'
import { loadConditioning, type Conditioning } from './conditioning.ts'
import { db as defaultDb, type EntryRow, type ProfileRow, type SavedDayRow, type SessionRow, type SetRow, type WeekRow, type WigwamDb } from './db.ts'
import { loadDefaults } from './defaults.ts'
import { loadGym } from './gyms.ts'
import { loadPlans } from './plans.ts'
import { loadProgram, loadTms } from './profiles.ts'
import { loadReviewBlocks } from './review.ts'
import { loadSavedDays } from './savedDays.ts'
import { activeSession } from './sessions.ts'
import { canChangeDeload, expectedWave, loadTimeOff, loadWeekOverview, loadWeekReview, loadWeeks, type WeekOverview, type WeekReview } from './weeks.ts'
import type { WarmupPlan } from '../engine/defaults.ts'
import type { TimeOff } from '../engine/timeOff.ts'

// What the screens around a workout show: Home, Start workout, the week page
// and Start Week.

interface WeekAhead {
  overview: WeekOverview
  /** Days planned ahead this week, by day. */
  plans: Record<string, EntryRow>
  active?: SessionRow
}

async function loadAhead(profileId: string, db: WigwamDb): Promise<WeekAhead> {
  const overview = await loadWeekOverview(profileId, db)
  return {
    overview,
    plans: overview.week ? await loadPlans(profileId, overview.week.id, db) : {},
    active: await activeSession(db),
  }
}

export interface HomeData extends WeekAhead {
  conditioning?: Conditioning
  /** Weeks without lifting, in a week that isn't finished. */
  timeOff?: TimeOff
}

export async function loadHome(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<HomeData> {
  const ahead = await loadAhead(profileId, db)
  return { ...ahead, conditioning: await loadConditioning(profileId, db, now), timeOff: await loadTimeOff(ahead.overview, db, now) }
}

export interface StartData extends WeekAhead {
  saved: SavedDayRow[]
  /** For joining others partway: whether today's workout is just exercises of its own, and how many accessories are picked for it. */
  activeExtra: boolean
  activePicks: number
}

export async function loadStart(profileId: string, db: WigwamDb = defaultDb): Promise<StartData> {
  const ahead = await loadAhead(profileId, db)
  const entries = ahead.active ? await db.entries.where('sessionId').equals(ahead.active.id).toArray() : []
  const entry = entries.find((e) => e.profileId === profileId)
  return {
    ...ahead,
    saved: await loadSavedDays(db),
    activeExtra: entry !== undefined && isApart(entry),
    activePicks: entry?.accessories.filter((a) => !a.pinned).length ?? 0,
  }
}

interface WeekPage {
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
  /** The day of the workout that's going, if one is. */
  training?: string
  conditioning?: Conditioning
}

export async function loadWeekPage(profileId: string, db: WigwamDb = defaultDb): Promise<WeekPage | undefined> {
  const profile = await db.profiles.get(profileId)
  if (!profile) return undefined
  const overview = await loadWeekOverview(profileId, db)
  const { week } = overview
  const doneIn: Record<string, string> = {}
  const extras: EntryRow[] = []
  const active = await activeSession(db)
  const training = active && (await db.entries.where('sessionId').equals(active.id).toArray()).find((e) => e.profileId === profileId)
  for (const entry of week ? await db.entries.where('weekId').equals(week.id).toArray() : []) {
    const dayId = weekDay(entry)
    if (dayId === undefined) {
      if (entry.status === 'done' || entry.status === 'planned') extras.push(entry)
    } else if (entry.status === 'done') doneIn[dayId] = entry.sessionId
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
    ...(training ? { training: weekDay(training) ?? training.dayId } : {}),
    conditioning: await loadConditioning(profileId, db),
  }
}

export interface WeekToStart {
  overview: WeekOverview
  review: WeekReview
  /** The program as written: next week's days, whatever this week folded them into. */
  program?: Program
  /** The 5/3/1 week it would be: the next of the cycle, or its first after time off. */
  wave?: number
  conditioning?: Conditioning
  /** This week was the last of a cycle (or of four), so there's a review to read. */
  reviewReady: boolean
}

/** What Start Week looks over: the week that's ending, and the TMs it suggests. */
export async function loadWeekToStart(profileId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<WeekToStart | undefined> {
  const review = await loadWeekReview(profileId, db, now)
  if (!review) return undefined
  const program = await loadProgram(profileId, db)
  const wave = program && expectedWave(await loadWeeks(profileId, db), program)
  return {
    overview: await loadWeekOverview(profileId, db),
    review,
    program,
    ...(wave === undefined ? {} : { wave: review.timeOff ? 0 : wave }),
    conditioning: await loadConditioning(profileId, db),
    reviewReady: (await loadReviewBlocks(profileId, db)).at(-1)?.at(-1)?.id === review.week.id,
  }
}
