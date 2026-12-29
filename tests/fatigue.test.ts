import { describe, expect, it } from 'vitest'
import { loadWeekReview, loadWeekOverview, startWeeks } from '../src/db/weeks.ts'
import { rateEntry } from '../src/db/sessions.ts'
import { fatigueReason, fatigueSigns, type FatigueSet } from '../src/engine/fatigue.ts'
import { suggestWeekType } from '../src/engine/progression.ts'
import { addLeader, doWorkout, freshDb, lifts, THEN } from './helpers.ts'

const weeks = [1, 2, 3].map((n) => ({ id: `w${n}`, number: n, type: 'normal' as const }))
let id = 0
const set = (weekId: string, extra: Partial<FatigueSet> = {}): FatigueSet => ({
  id: String(++id),
  exerciseId: 'squat',
  sessionId: weekId,
  weekId,
  role: 'main',
  weight: 200,
  reps: 5,
  prescribedReps: 5,
  pct: 75,
  warmup: false,
  at: id,
  ...extra,
})
const signs = (input: Partial<Parameters<typeof fatigueSigns>[0]>) =>
  fatigueSigns({ weeks, sets: [], ratings: [], lifts: ['squat', 'bench-press'], stalled: 0, ...input })
const kinds = (input: Parameters<typeof signs>[0]) => signs(input).map((s) => s.kind)

describe('signs of fatigue', () => {
  const falling = (exerciseId: string) => [set('w1', { exerciseId, weight: 200 }), set('w2', { exerciseId, weight: 195 }), set('w3', { exerciseId, weight: 190 })]

  it('is two lifts dropping two weeks running, not one, and not a dip', () => {
    expect(kinds({ sets: [...falling('squat'), ...falling('bench-press')] })).toEqual(['strength'])
    expect(kinds({ sets: falling('squat') })).toEqual([])
    const dip = [set('w1', { weight: 200 }), set('w2', { weight: 190 }), set('w3', { weight: 195 })]
    expect(kinds({ sets: [...dip, ...falling('bench-press')] })).toEqual([])
  })

  it('is several missed sets in two weeks, leaving out 1RM days and older weeks', () => {
    const missed = (weekId: string, n: number, extra = {}) => Array.from({ length: n }, () => set(weekId, { reps: 3, ...extra }))
    expect(kinds({ sets: [...missed('w2', 2), ...missed('w3', 2)] })).toEqual(['missed'])
    expect(kinds({ sets: missed('w3', 3) })).toEqual([])
    expect(kinds({ sets: missed('w1', 6) })).toEqual([])
    expect(kinds({ sets: missed('w3', 6, { maxOut: 'attempt' }) })).toEqual([])
    // Four of a hundred is a normal two weeks.
    expect(kinds({ sets: [...missed('w3', 4), ...Array.from({ length: 96 }, () => set('w3'))] })).toEqual([])
  })

  it('is the same percentages feeling harder', () => {
    const at = (weekId: string, rpe: number) => [65, 75, 85].map((pct) => set(weekId, { pct, rpe }))
    expect(kinds({ sets: [...at('w1', 7), ...at('w2', 7), ...at('w3', 8.5)] })).toEqual(['rpe'])
    expect(kinds({ sets: [...at('w1', 7), ...at('w2', 8), ...at('w3', 8)] })).toEqual([])
    // Too few to go by.
    expect(kinds({ sets: [set('w2', { rpe: 6 }), set('w3', { rpe: 9 })] })).toEqual([])
  })

  it('is workouts rated poorly', () => {
    const rated = (...ratings: number[]) => ratings.map((rating) => ({ weekId: 'w3', rating }))
    expect(kinds({ ratings: rated(2, 3, 2) })).toEqual(['ratings'])
    expect(kinds({ ratings: rated(1, 2) })).toEqual([])
    expect(kinds({ ratings: rated(2, 3, 4) })).toEqual([])
  })

  it('needs three normal weeks behind it', () => {
    const sets = Array.from({ length: 5 }, () => set('w3', { reps: 1 }))
    expect(kinds({ sets, stalled: 1 })).toEqual(['missed', 'stall'])
    expect(kinds({ sets, stalled: 1, weeks: [weeks[0]!, { ...weeks[1]!, type: 'deload' }, weeks[2]!] })).toEqual([])
    expect(kinds({ sets, stalled: 1, weeks: [weeks[0]!, weeks[1]!, { ...weeks[2]!, type: 'deload' }] })).toEqual([])
  })

  it('takes two, says why, and comes before the schedule', () => {
    const name = (x: string) => (x === 'squat' ? 'Squat' : 'Bench')
    expect(fatigueReason([{ kind: 'missed', sets: 5 }], name)).toBeUndefined()
    const reason = fatigueReason([{ kind: 'strength', lifts: ['squat', 'bench-press'] }, { kind: 'ratings', average: 2.25 }], name)
    expect(reason).toBe('Squat and Bench e1RMs have dropped two weeks running, and workouts are rated 2.3 out of 5.')
    expect(suggestWeekType(weeks, 0, reason)).toEqual({ type: 'deload', reason })
    const sinceDeload = [{ number: 0, type: 'deload' as const }, ...Array.from({ length: 6 }, (_, i) => ({ number: i + 1, type: 'normal' as const }))]
    expect(suggestWeekType(sinceDeload, 0)?.type).toBe('tmTest')
    expect(suggestWeekType(sinceDeload, 0, reason)?.type).toBe('deload')
  })

  it('reaches Start Week', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 300, 120, 400))
    const DAY = 24 * 60 * 60 * 1000
    for (let week = 0; week < 3; week++) {
      for (const [i, dayId] of ['d1', 'd2', 'd3', 'd4'].entries()) {
        const at = (week * 7 + i * 2 + 1) * DAY
        const sessionId = await doWorkout(db, [{ profileId: lead, dayId, star: 3 }], at)
        if (week === 2) {
          const entry = (await db.entries.where('sessionId').equals(sessionId).first())!
          await rateEntry(entry.id, 1, db)
          await db.sets.where('sessionId').equals(sessionId).filter((s) => s.role === 'main' && s.index < 2).modify({ reps: 1 })
        }
      }
      expect((await loadWeekOverview(lead, db)).complete).toBe(true)
      const { suggestion } = (await loadWeekReview(lead, db, THEN))!
      if (week < 2) {
        expect(suggestion).toBeUndefined()
        await startWeeks([{ profileId: lead, type: 'normal', tms: [] }], db, (week * 7 + 7.5) * DAY)
      } else {
        expect(suggestion).toMatchObject({ type: 'deload', reason: expect.stringContaining('fell short') })
      }
    }
  })
})
