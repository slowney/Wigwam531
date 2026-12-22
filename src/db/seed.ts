import { HOME_GYM } from '../data/gym.ts'
import { keepWorkoutNames } from './history.ts'
import { settleOwner } from './owner.ts'
import { db as defaultDb, ownTable, type WigwamDb } from './db.ts'

const OLD_CABLE_STEP = 10

/**
 * First-run data, and what older versions didn't store. Runs on every launch
 * and after a restore, and only fills gaps, because a phone upgrading from an
 * older version never gets Dexie's populate event.
 */
export async function ensureSeeded(db: WigwamDb = defaultDb): Promise<void> {
  await db.transaction('rw', db.gyms, async () => {
    const gyms = ownTable(db, 'gyms')
    const home = await gyms.get(HOME_GYM.id)
    if (!home) await gyms.add(structuredClone(HOME_GYM))
    // The cable stack moves in 5s, not the 10s first shipped. A 10 is that
    // old default, unless the equipment has been set by hand since.
    else if (home.cableStep === OLD_CABLE_STEP && !home.edited) await gyms.update(HOME_GYM.id, { cableStep: HOME_GYM.cableStep })
  })
  await keepWorkoutNames(db)
  await settleOwner(db)
}
