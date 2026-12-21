import { restTimes, warmupPlan, type RestTimes, type WarmupPlan } from '../engine/defaults.ts'
import { db as defaultDb, getSetting, setSetting, type WigwamDb } from './db.ts'

export interface Defaults {
  rest: RestTimes
  warmups: WarmupPlan
}

/** Rest times and warm-ups, as set in Settings. */
export async function loadDefaults(db: WigwamDb = defaultDb): Promise<Defaults> {
  return {
    rest: restTimes(await getSetting<unknown>('restTimes', undefined, db)),
    warmups: warmupPlan(await getSetting<unknown>('warmups', undefined, db)),
  }
}

export async function saveRestTimes(changes: Partial<RestTimes>, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    await setSetting('restTimes', restTimes({ ...(await loadDefaults(db)).rest, ...changes }), db)
  })
}

/** Changes the warm-ups as stored, not as last shown, so quick taps each count. */
export async function saveWarmups(change: (now: WarmupPlan) => WarmupPlan, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    await setSetting('warmups', warmupPlan(change((await loadDefaults(db)).warmups)), db)
  })
}

/** Back to the app's own. */
export async function resetDefaults(which: 'restTimes' | 'warmups', db: WigwamDb = defaultDb): Promise<void> {
  await db.settings.delete(which)
}
