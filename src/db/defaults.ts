import { HOME_GYM } from '../data/gym.ts'
import { restTimes, warmupPlan, type RestTimes, type WarmupPlan } from '../engine/defaults.ts'
import { db as defaultDb, getSetting, items, ownTable, type GymRow, type WigwamDb } from './db.ts'

/** Where each was kept before the garage's row had them: where a phone or a backup from then still does. */
export const OLD_SETTING = { rest: 'restTimes', warmups: 'warmups' } as const

export interface Defaults {
  rest: RestTimes
  warmups: WarmupPlan
}

/** Rest times and warm-ups, as set in Settings. */
export async function loadDefaults(db: WigwamDb = defaultDb): Promise<Defaults> {
  const kept = await ownTable(db, 'gyms').get(HOME_GYM.id)
  return {
    rest: restTimes(kept?.rest ?? (await getSetting<unknown>(OLD_SETTING.rest, undefined, db))),
    warmups: warmupPlan(kept?.warmups ?? (await getSetting<unknown>(OLD_SETTING.warmups, undefined, db))),
  }
}

/** Undefined goes back to the app's own. */
async function keep(which: keyof typeof OLD_SETTING, change: (now: Defaults) => GymRow[typeof which], db: WigwamDb): Promise<void> {
  await db.transaction('rw', [db.gyms, db.settings], async () => {
    const gyms = ownTable(db, 'gyms')
    const value = change(await loadDefaults(db))
    if (!(await gyms.get(HOME_GYM.id))) await gyms.add(structuredClone(HOME_GYM))
    await gyms.update(HOME_GYM.id, { [which]: value } as Pick<GymRow, 'rest' | 'warmups'>)
    await db.settings.delete(OLD_SETTING[which])
  })
}

export async function saveRestTimes(changes: Partial<RestTimes>, db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', [db.gyms, db.settings], async () => {
    const gyms = ownTable(db, 'gyms')
    const next = restTimes({ ...(await loadDefaults(db)).rest, ...changes })
    // One at a time once there's a set of them, so two phones can each change one.
    if ((await gyms.get(HOME_GYM.id))?.rest) {
      await gyms.update(HOME_GYM.id, items('rest', Object.fromEntries(Object.entries(next).filter(([kind]) => kind in changes))))
    } else await keep('rest', () => next, db)
  })
}

/** Changes the warm-ups as stored, not as last shown, so quick taps each count. */
export async function saveWarmups(change: (now: WarmupPlan) => WarmupPlan, db: WigwamDb = defaultDb): Promise<void> {
  await keep('warmups', (now) => warmupPlan(change(now.warmups)), db)
}

/** Back to the app's own. */
export async function resetDefaults(which: 'rest' | 'warmups', db: WigwamDb = defaultDb): Promise<void> {
  await keep(which, () => undefined, db)
}
