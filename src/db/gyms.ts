import { HOME_GYM } from '../data/gym.ts'
import type { Equipment, Gym } from '../engine/types.ts'
import { db as defaultDb, ownTable, type WigwamDb } from './db.ts'

/** A gym's equipment. The row is seeded on launch; the built-in one covers the gap if it's ever missing. */
export async function loadGym(id: string = HOME_GYM.id, db: WigwamDb = defaultDb): Promise<Gym> {
  return (await ownTable(db, 'gyms').get(id)) ?? HOME_GYM
}

const weights = (list: ReadonlyArray<number>) =>
  [...new Set(list.filter((w) => Number.isFinite(w) && w > 0))].sort((a, b) => a - b)

/**
 * Changes the garage's equipment. Prescribed weights, plate maths and the
 * next step up all follow straight away, since plans are never stored.
 */
export async function updateGym(change: (gym: Gym) => Partial<Gym>, db: WigwamDb = defaultDb, id = HOME_GYM.id): Promise<void> {
  await db.transaction('rw', db.gyms, async () => {
    const gyms = ownTable(db, 'gyms')
    const kept = await gyms.get(id)
    const gym = kept ?? HOME_GYM
    const { id: _, ...changes } = change(gym)
    if (changes.bars && !(changes.bars.barbell > 0)) throw new Error('The bar has to weigh something.')
    if (changes.cableStep !== undefined && !(changes.cableStep > 0)) throw new Error('The cable stack needs a step.')
    if (changes.plates) changes.plates = changes.plates.filter((p) => p.weight > 0 && p.pairs > 0).sort((a, b) => b.weight - a.weight)
    if (changes.dumbbells) changes.dumbbells = weights(changes.dumbbells)
    if (changes.kettlebells) changes.kettlebells = weights(changes.kettlebells)
    // Only what changed, or the rest times set on another phone meanwhile would go back.
    if (kept) await gyms.update(id, { ...changes, edited: true })
    else await gyms.add({ ...gym, ...changes, edited: true })
  })
}

/** How many pairs of one plate there are. */
export function setPlates(weight: number, pairs: number, db: WigwamDb = defaultDb): Promise<void> {
  return updateGym(
    (gym) => ({ plates: [...gym.plates.filter((p) => p.weight !== weight), { weight, pairs: Math.max(0, Math.round(pairs)) }] }),
    db,
  )
}

export function setEquipment(item: Equipment, have: boolean, db: WigwamDb = defaultDb): Promise<void> {
  return updateGym(
    (gym) => ({ equipment: have ? [...new Set([...gym.equipment, item])] : gym.equipment.filter((e) => e !== item) }),
    db,
  )
}

/** Only the equipment: rest times and warm-ups have a reset of their own. */
export async function resetGym(db: WigwamDb = defaultDb): Promise<void> {
  await updateGym(() => structuredClone(HOME_GYM), db)
}
