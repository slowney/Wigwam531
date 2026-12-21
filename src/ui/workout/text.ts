import { findExercise } from '../../data/exercises.ts'
import type { EntryRow } from '../../db/db.ts'
import type { PlannedSet } from '../../engine/plan.ts'
import type { PrKind } from '../../engine/session.ts'
import type { Exercise, Gym } from '../../engine/types.ts'
import { barWeight, platesPerSide } from '../../engine/weights.ts'
import { repRange } from '../format.ts'

// How a workout's numbers read on screen.

export const exerciseOf = (id: string): Exercise | undefined => findExercise(id)
export const exerciseName = (id: string): string => findExercise(id)?.name ?? id
export const isBodyweight = (e?: Exercise): boolean => e?.load === 'bodyweight' || e?.load === 'band'

export function weightText(weight: number | undefined, exercise?: Exercise): string {
  if (weight === undefined) return '—'
  if (isBodyweight(exercise)) return weight > 0 ? `BW+${weight}` : 'BW'
  return String(weight)
}

export function targetText(planned: PlannedSet, exercise?: Exercise): string {
  const unit = exercise?.unit === 'seconds' ? ' s' : ''
  if (planned.repsMax !== undefined) return `${planned.reps}–${planned.repsMax}${unit}`
  return `${planned.reps}${planned.amrap ? '+' : ''}${unit}`
}

/** "3 × 8–12", "2 × 30 s". */
export function sizeText(size: { sets: number; reps: readonly [number, number] }, exercise?: Exercise): string {
  return `${size.sets} × ${repRange(size.reps)}${exercise?.unit === 'seconds' ? ' s' : ''}`
}

/**
 * "45 + 25 + 2.5 a side", for lifts on a bar. Nothing for a weight these
 * plates can't make: a planned one carries its own warning.
 */
export function platesText(weight: number | undefined, exercise: Exercise | undefined, gym: Gym): string | undefined {
  const bar = exercise && barWeight(exercise.load, gym)
  if (weight === undefined || bar === undefined) return undefined
  const plates = platesPerSide(weight, bar, gym.plates)
  if (!plates) return undefined
  return plates.length ? `${plates.join(' + ')} a side` : 'Just the bar'
}

/** Planned sets in a line, runs of the same one counted: "90×5 · 85×5 (×3) · 80×5+". */
export function plannedLineOf(
  sets: ReadonlyArray<{ planned: PlannedSet; weight?: number }>,
  exercise?: Exercise,
): string {
  const runs: Array<{ text: string; count: number }> = []
  for (const { planned, weight } of sets) {
    const target = targetText(planned, exercise)
    const text = weight === undefined ? target : `${weightText(weight, exercise)}×${target}`
    const last = runs.at(-1)
    if (last?.text === text) last.count++
    else runs.push({ text, count: 1 })
  }
  return runs.map((r) => (r.count > 1 ? `${r.text} (×${r.count})` : r.text)).join(' · ')
}

export const PR_LABEL: Record<PrKind, string> = { e1rm: 'PR', reps: 'Rep PR', heaviest: 'Heaviest' }

export const mmss = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/**
 * Seconds of rest left, or undefined if none is running. Capped at the full
 * rest, since the once-a-second clock can lag a set logged a moment ago.
 */
export function restLeft(entry: EntryRow, now: number): number | undefined {
  if (entry.restEndsAt === undefined) return undefined
  const left = Math.max(0, Math.ceil((entry.restEndsAt - now) / 1000))
  return entry.restSeconds ? Math.min(left, entry.restSeconds) : left
}
export const clock = (ms: number): string => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
