import { exerciseName } from '../data/exercises.ts'
import { dayKey } from '../engine/calendar.ts'
import { setsCsv } from '../engine/csv.ts'
import { db as defaultDb, type WigwamDb } from './db.ts'
import { workoutName } from './history.ts'
import { loadProgram } from './profiles.ts'
import { programFor } from './weeks.ts'

/** Every set a person has logged, as the text of a CSV file, and how many there are. */
export async function exportSets(profileId: string, db: WigwamDb = defaultDb): Promise<{ text: string; sets: number }> {
  const sets = await db.sets.where('profileId').equals(profileId).toArray()
  const program = await loadProgram(profileId, db)
  const weeks = new Map((await db.weeks.where('profileId').equals(profileId).toArray()).map((w) => [w.id, w]))
  const names = new Map<string, string>()
  for (const entry of await db.entries.where('profileId').equals(profileId).toArray()) {
    const week = weeks.get(entry.weekId)
    const lifts = entry.label ? [] : sets.filter((s) => s.entryId === entry.id && s.role === 'main').map((s) => s.exerciseId)
    names.set(entry.id, workoutName(entry, program && programFor(program, week), lifts))
  }
  return {
    sets: sets.length,
    text: setsCsv(
      sets.map((s) => {
        const week = weeks.get(s.weekId)
        return {
          ...s,
          ...(week ? { week: week.number, weekType: week.type } : {}),
          workout: names.get(s.entryId) ?? 'Workout',
          exercise: exerciseName(s.exerciseId),
        }
      }),
    ),
  }
}

export const spreadsheetName = (now: Date): string => `wigwam531-sets-${dayKey(now.getTime())}.csv`
