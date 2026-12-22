// Every logged set as a table, for a spreadsheet.
import { dayKey } from './calendar.ts'
import { e1rm } from './records.ts'

export type Cell = string | number | boolean | undefined

/**
 * One cell. Text a spreadsheet would run as a formula ("=", "+", "-", "@"
 * first) gets an apostrophe, so a note is always just a note.
 */
export function csvCell(value: Cell): string {
  if (value === undefined) return ''
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function csvText(rows: ReadonlyArray<ReadonlyArray<Cell>>): string {
  // Excel only reads it as UTF-8 with the mark at the front.
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

export interface CsvSet {
  at: number
  week?: number
  weekType?: string
  workout: string
  exercise: string
  role: 'main' | 'accessory'
  index: number
  warmup: boolean
  weight: number
  reps: number
  prescribedWeight?: number
  prescribedReps: number
  prescribedRepsMax?: number
  amrap: boolean
  pct?: number
  tm?: number
  rpe?: number
  note?: string
}

export const CSV_COLUMNS = [
  'Date',
  'Time',
  'Week',
  'Week type',
  'Workout',
  'Exercise',
  'Role',
  'Set',
  'Warm-up',
  'Weight (lb)',
  'Reps',
  'Planned weight (lb)',
  'Planned reps',
  'Planned % of TM',
  'TM (lb)',
  'e1RM (lb)',
  'RPE',
  'Note',
] as const

const WEEK_TYPES: Record<string, string> = { normal: 'Normal', deload: 'Deload', tmTest: 'TM test' }

function plannedReps(s: CsvSet): string {
  if (s.prescribedRepsMax !== undefined && s.prescribedRepsMax !== s.prescribedReps) return `${s.prescribedReps} to ${s.prescribedRepsMax}`
  return `${s.prescribedReps}${s.amrap ? '+' : ''}`
}

/** One row a set, oldest first, under a row of headings. */
export function setsCsv(sets: ReadonlyArray<CsvSet>): string {
  const rows = [...sets]
    .sort((a, b) => a.at - b.at)
    .map((s): Cell[] => {
      const d = new Date(s.at)
      const estimate = s.warmup ? undefined : e1rm(s.weight, s.reps)
      return [
        dayKey(s.at),
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
        s.week,
        s.weekType && (WEEK_TYPES[s.weekType] ?? s.weekType),
        s.workout,
        s.exercise,
        s.role === 'main' ? 'Main' : 'Accessory',
        s.index + 1,
        s.warmup,
        s.weight,
        s.reps,
        s.prescribedWeight,
        plannedReps(s),
        s.pct,
        s.tm,
        estimate === undefined ? undefined : Math.round(estimate),
        s.rpe,
        s.note,
      ]
    })
  return csvText([CSV_COLUMNS, ...rows])
}
