import { describe, expect, it } from 'vitest'
import { saveConditioning } from '../src/db/conditioning.ts'
import { loadCalendar } from '../src/db/history.ts'
import { startSession } from '../src/db/sessions.ts'
import { exportSets, spreadsheetName } from '../src/db/spreadsheet.ts'
import { dayKey, monthGrid, monthOf, monthStart } from '../src/engine/calendar.ts'
import { CSV_COLUMNS, csvCell, csvText } from '../src/engine/csv.ts'
import { addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

const at = (y: number, m: number, d: number, h = 18) => new Date(y, m - 1, d, h).getTime()

describe('a month laid out', () => {
  it('has whole weeks from Sunday, with every day once', () => {
    for (const [y, m, days] of [[2026, 12, 31], [2026, 2, 28], [2028, 2, 29], [2026, 3, 31], [2026, 11, 30]] as const) {
      const grid = monthGrid(monthOf(at(y, m, 5)))
      expect(grid.every((w) => w.length === 7)).toBe(true)
      expect(grid.flat().filter((d) => !d.outside).map((d) => d.day)).toEqual(Array.from({ length: days }, (_, i) => i + 1))
      expect(new Set(grid.flat().map((d) => d.key)).size).toBe(grid.length * 7)
    }
    // December 2026 starts on a Tuesday.
    expect(monthGrid(monthOf(at(2026, 12, 1)))[0]!.map((d) => d.key).slice(0, 3)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01'])
  })

  it('steps over a new year', () => {
    const december = monthOf(at(2026, 12, 31))
    expect(dayKey(monthStart(december + 1))).toBe('2027-01-01')
  })
})

describe('what was done on each day', () => {
  it('has workouts and conditioning by date, and leaves out one under way', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 300, 120, 400))
    expect(await loadCalendar(lead, db)).toEqual({ days: {} })
    const first = await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 2 }], at(2026, 12, 1))
    await saveConditioning(lead, { id: 'c1', activity: 'walk', effort: 'easy', minutes: 30, at: at(2026, 12, 1, 7) }, db)
    await saveConditioning(lead, { id: 'c2', activity: 'walk', effort: 'easy', minutes: 30, at: at(2026, 12, 3, 23) }, db)
    await startSession([{ profileId: lead, dayId: 'd1' }], 'home', db, at(2026, 12, 4))
    const { days, firstAt } = await loadCalendar(lead, db)
    expect(Object.keys(days).sort()).toEqual(['2026-12-01', '2026-12-03'])
    expect(days['2026-12-01']!.workouts).toEqual([{ sessionId: first, name: 'Day 2: Squat/Sumo', at: at(2026, 12, 1), sets: 12, prs: 0 }])
    expect(days['2026-12-01']!.conditioning.map((c) => c.id)).toEqual(['c1'])
    expect(firstAt).toBe(at(2026, 12, 1, 7))
  })
})

describe('the spreadsheet', () => {
  it('quotes what needs it, and never lets a note run as a formula', () => {
    expect(['plain', 'a, b', 'say "go"', 'two\nlines', '=SUM(A1)', '-5 felt easy', '@home', '+1'].map(csvCell)).toEqual([
      'plain',
      '"a, b"',
      '"say ""go"""',
      '"two\nlines"',
      "'=SUM(A1)",
      "'-5 felt easy",
      "'@home",
      "'+1",
    ])
    expect([undefined, 0, -5, true].map(csvCell)).toEqual(['', '0', '-5', 'Yes'])
    expect(csvText([['a', 'b'], [1, 2]])).toBe('\uFEFFa,b\r\n1,2\r\n')
  })

  it('has a row for every set, oldest first, and nobody else’s', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 300, 120, 400))
    const other = await addLeader(db, 'Other', lifts(100, 100, 100, 100))
    await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 3 }], at(2026, 12, 1))
    await doWorkout(db, [{ profileId: other, dayId: 'd1', star: 3 }], at(2026, 12, 2))
    const star = (await db.sets.where('profileId').equals(lead).toArray()).find((s) => s.progression)!
    await db.sets.update(star.id, { rpe: 9, note: 'Belt on, "easy"' })
    const { text, sets } = await exportSets(lead, db)
    const rows = text.replace('\uFEFF', '').trimEnd().split('\r\n')
    expect(rows[0]).toBe(CSV_COLUMNS.join(','))
    expect(rows).toHaveLength(sets + 1)
    expect(sets).toBe(await db.sets.where('profileId').equals(lead).count())
    // 95% of 300 is 285, for 3 reps.
    expect(rows).toContain('2026-12-01,18:00,1,Normal,Day 2: Squat/Sumo,Squat,Main,3,No,285,3,285,1+,95,300,314,9,"Belt on, ""easy"""')
    expect(spreadsheetName(new Date(2026, 11, 5))).toBe('wigwam531-sets-2026-12-05.csv')
  })
})
