import { milestones, type Milestones } from '../engine/milestones.ts'
import { db as defaultDb, type SetRow, type WigwamDb } from './db.ts'
import { loadWeeks } from './weeks.ts'

/** Round numbers reached and what's next. Pass the sets along if they're already loaded. */
export async function loadMilestones(profileId: string, db: WigwamDb = defaultDb, now = Date.now(), sets?: SetRow[]): Promise<Milestones> {
  const entries = await db.entries.where('profileId').equals(profileId).filter((e) => e.status === 'done').toArray()
  const sessions = await db.sessions.bulkGet(entries.map((e) => e.sessionId))
  return milestones({
    sets: sets ?? (await db.sets.where('profileId').equals(profileId).toArray()),
    weeks: await loadWeeks(profileId, db),
    workouts: entries.flatMap((e, i) => {
      const s = sessions[i]
      return s ? [{ weekId: e.weekId, sessionId: s.id, at: s.startedAt, endedAt: s.endedAt ?? s.startedAt }] : []
    }),
    now,
  })
}
