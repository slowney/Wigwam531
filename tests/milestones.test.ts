import { describe, expect, it } from 'vitest'
import { loadPastWorkout } from '../src/db/history.ts'
import { loadMilestones } from '../src/db/milestones.ts'
import { milestones, platesASide } from '../src/engine/milestones.ts'
import type { DayStatus } from '../src/engine/week.ts'
import { addLeader, doWorkout, freshDb, lifts } from './helpers.ts'

const DAY = 24 * 60 * 60 * 1000
const lift = (sessionId: string, exerciseId: string, weight: number, reps = 1, extra: object = {}) => ({
  sessionId,
  exerciseId,
  weight,
  reps,
  warmup: false,
  at: Number(sessionId.slice(1)) * DAY,
  ...extra,
})
const of = (sets: ReturnType<typeof lift>[]) => milestones({ sets, weeks: [], workouts: [], now: 0 })
const text = (m: { kind: string; value: number; exerciseId?: string; sessionId?: string }) => [m.exerciseId ?? m.kind, m.value, m.sessionId]

describe('plates on the bar', () => {
  it('counts from where they started, one mark a workout', () => {
    const { reached, next } = of([lift('s1', 'squat', 185), lift('s2', 'squat', 225), lift('s2', 'squat', 320), lift('s3', 'squat', 315)])
    expect(reached.map(text)).toEqual([['squat', 315, 's2']])
    expect(next[0]).toEqual({ kind: 'plates', value: 365, exerciseId: 'squat', have: 320 })
  })

  it('needs the rep made, in a working set', () => {
    expect(of([lift('s1', 'squat', 185), lift('s2', 'squat', 225, 0), lift('s3', 'squat', 225, 5, { warmup: true })]).reached).toEqual([])
  })

  it('knows its plates', () => {
    expect([135, 185, 225, 315].map(platesASide)).toEqual([1, undefined, 2, 3])
  })
})

describe('the total', () => {
  it('is each hundred passed by the three best e1RMs together', () => {
    const { reached, next } = of([
      lift('s1', 'squat', 300),
      lift('s1', 'bench-press', 200),
      // 890 with the first deadlift: that's the start, not a milestone.
      lift('s2', 'deadlift', 390),
      lift('s3', 'bench-press', 211),
    ])
    expect(reached.map(text)).toEqual([['total', 900, 's3']])
    expect(next.find((n) => n.kind === 'total')).toEqual({ kind: 'total', value: 1000, have: 901 })
  })
})

describe('finished weeks in a row', () => {
  const D = (...days: DayStatus[]) => Object.fromEntries(days.map((d, i) => [`d${i + 1}`, d]))
  const full = D('done', 'done')
  const run = (days: Array<Record<string, DayStatus>>, startDays = days.map((_, i) => i * 7), now = startDays.at(-1)! + 2) => {
    const weeks = days.map((d, i) => ({ id: `w${i}`, number: i + 1, days: d, completedAt: (startDays[i]! + 1) * DAY }))
    const workouts = weeks
      .filter((w) => Object.values(w.days).includes('done'))
      .map((w) => ({ weekId: w.id, sessionId: `s${w.number}`, at: w.completedAt - 1000, endedAt: w.completedAt }))
    return milestones({ sets: [], weeks, workouts, now: now * DAY })
  }

  it('counts full weeks, with a skipped day only pausing it', () => {
    const { streak, reached } = run([full, full, D('done', 'skipped'), full, full])
    expect(streak).toBe(4)
    expect(reached.map(text)).toEqual([['streak', 4, 's5']])
  })

  it('starts over after a week with nothing done, or three weeks away', () => {
    expect(run([full, full, D('skipped', 'skipped'), full]).streak).toBe(1)
    expect(run([full, full, full], [0, 7, 40]).streak).toBe(1)
    expect(run([full, full, full], [0, 7, 14], 60).streak).toBe(0)
  })
})

describe('on the summary', () => {
  it('shows in the workout that reached it, and nowhere else', async () => {
    const db = freshDb()
    const lead = await addLeader(db, 'Lead', lifts(200, 300, 120, 400))
    const first = await doWorkout(db, [{ profileId: lead, dayId: 'd2', star: 1 }], DAY)
    const set = (await db.sets.where('sessionId').equals(first).toArray()).find((s) => s.exerciseId === 'squat')!
    const second = await doWorkout(db, [{ profileId: lead, dayId: 'd1', star: 1 }], 3 * DAY)
    await db.sets.add({ ...set, id: 'big', sessionId: second, weight: 315, reps: 1, warmup: false, at: 3 * DAY + 5 })
    const of = async (id: string) => (await loadPastWorkout(id, db)).people[0]!.milestones.map(text)
    expect(await of(first)).toEqual([])
    expect(await of(second)).toEqual([['squat', 315, second]])
    // Worked out, never stored: fix the set and it's gone.
    await db.sets.update('big', { weight: 295 })
    expect((await loadMilestones(lead, db, 4 * DAY)).reached).toEqual([])
  })
})
