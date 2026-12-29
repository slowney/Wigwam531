import { describe, expect, it } from 'vitest'
import { addToRecords, checkAgainst, e1rm, noRecords, recordsBefore, repeatedSets, repsToBeat, type PrCheck } from '../src/engine/records.ts'
import { beatPrescription, prChecks, type HistorySet } from '../src/engine/session.ts'

function checkPr(set: { weight: number; reps: number }, history: ReadonlyArray<{ weight: number; reps: number; warmup: boolean }>): PrCheck {
  const records = noRecords()
  for (const h of history) addToRecords(records, h)
  return checkAgainst(set, records)
}

describe('e1RM', () => {
  it('is the weight itself for a single', () => {
    expect(e1rm(315, 1)).toBe(315)
  })

  it('uses Epley up to 10 reps', () => {
    expect(e1rm(225, 5)).toBeCloseTo(262.5)
    expect(e1rm(200, 10)).toBeCloseTo(266.67, 1)
  })

  it('gives no estimate past 10 reps or for a missed set', () => {
    expect(e1rm(135, 11)).toBeUndefined()
    expect(e1rm(225, 0)).toBeUndefined()
  })
})

describe('PR checks', () => {
  const history = [
    { weight: 45, reps: 10, warmup: true },
    { weight: 225, reps: 5, warmup: false },
    { weight: 215, reps: 6, warmup: false },
  ]

  it('calls more reps than ever at a weight a rep PR', () => {
    expect(checkPr({ weight: 215, reps: 7 }, history)).toMatchObject({ repPr: true })
  })

  it('compares against anything heavier too', () => {
    // 205 x 6 is no PR when 215 x 6 is on record.
    expect(checkPr({ weight: 205, reps: 6 }, history).repPr).toBe(false)
  })

  it('flags a new heaviest weight separately from rep PRs', () => {
    expect(checkPr({ weight: 235, reps: 1 }, history)).toMatchObject({ heaviest: true, repPr: false })
  })

  it('flags an e1RM PR', () => {
    // 225 x 5 is about 262.5; 235 x 4 is about 266.3.
    expect(checkPr({ weight: 235, reps: 4 }, history).e1rmPr).toBe(true)
    expect(checkPr({ weight: 235, reps: 2 }, history).e1rmPr).toBe(false)
  })

  it('ignores warm-ups', () => {
    const onlyWarmups = [{ weight: 45, reps: 10, warmup: true }]
    expect(checkPr({ weight: 45, reps: 5 }, onlyWarmups).firstTime).toBe(true)
  })

  it("doesn't badge the first time an exercise is logged", () => {
    expect(checkPr({ weight: 135, reps: 8 }, [])).toEqual({
      firstTime: true,
      heaviest: false,
      repPr: false,
      e1rmPr: false,
    })
  })
})

describe('failed sets', () => {
  const history = [
    { weight: 200, reps: 3, warmup: false },
    { weight: 225, reps: 0, warmup: false },
  ]

  it('are never a PR', () => {
    expect(checkPr({ weight: 230, reps: 0 }, history)).toMatchObject({ heaviest: false, repPr: false, e1rmPr: false })
  })

  it("don't stand in the way of a later one", () => {
    expect(checkPr({ weight: 215, reps: 1 }, history).heaviest).toBe(true)
  })
})

describe('checking a whole history', () => {
  // The rules spelled out the slow way: every set against every earlier session's.
  function slowly(history: HistorySet[]): Map<string, PrCheck> {
    const started = new Map<string, number>()
    for (const s of history) started.set(s.sessionId, Math.min(started.get(s.sessionId) ?? Infinity, s.at))
    const out = new Map<string, PrCheck>()
    for (const s of history) {
      if (s.warmup) continue
      const before = history.filter(
        (h) =>
          h.exerciseId === s.exerciseId && !h.warmup && h.reps > 0 && started.get(h.sessionId)! < started.get(s.sessionId)!,
      )
      const atOrAbove = before.filter((h) => h.weight >= s.weight).map((h) => h.reps)
      const estimates = before.flatMap((h) => e1rm(h.weight, h.reps) ?? [])
      const mine = e1rm(s.weight, s.reps)
      const counts = before.length > 0 && s.reps > 0 && beatPrescription(s)
      out.set(s.id, {
        firstTime: before.length === 0,
        heaviest: counts && s.weight > Math.max(...before.map((h) => h.weight)),
        repPr: counts && atOrAbove.length > 0 && s.reps > Math.max(...atOrAbove),
        e1rmPr: counts && mine !== undefined && estimates.length > 0 && mine > Math.max(...estimates) + 1e-9,
      })
    }
    return out
  }

  it('gives the same answers in one pass', () => {
    // A fixed scramble, so a failure can be run again.
    let seed = 531
    const pick = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    const history: HistorySet[] = Array.from({ length: 600 }, (_, i) => ({
      id: `s${i}`,
      exerciseId: ['squat', 'bench-press', 'db-row'][pick(3)]!,
      sessionId: `w${Math.floor(i / 12)}`,
      weight: 95 + 5 * pick(30),
      reps: pick(14),
      warmup: pick(10) === 0,
      prescribedReps: 3 + pick(5),
      amrap: pick(4) === 0,
      at: i,
    }))
    const fast = prChecks(history)
    const slow = slowly(history)
    expect(fast.size).toBe(slow.size)
    for (const [id, want] of slow) expect(fast.get(id), id).toMatchObject(want)
    expect([...fast.values()].filter((c) => c.e1rmPr || c.repPr || c.heaviest).length).toBeGreaterThan(5)
  })
})

describe('copies left by double taps', () => {
  const set = (id: string, at: number, more = {}) => ({
    id,
    entryId: 'e1',
    slotId: 'a',
    index: 2,
    exerciseId: 'squat',
    warmup: false,
    weight: 185,
    reps: 5,
    at,
    ...more,
  })

  it('finds the later copies and keeps the first', () => {
    expect(repeatedSets([set('c', 1_900), set('a', 1_000), set('b', 1_400)])).toEqual(['b', 'c'])
  })

  it('leaves anything that differs, or came later', () => {
    expect(
      repeatedSets([
        set('a', 1_000),
        set('reps', 1_400, { reps: 6 }),
        set('note', 1_500, { note: 'left knee' }),
        set('next set', 1_600, { index: 3 }),
        set('warm-up', 1_700, { warmup: true }),
        set('other person', 1_800, { entryId: 'e2' }),
        set('minutes on', 200_000),
      ]),
    ).toEqual([])
  })
})

describe('repsToBeat', () => {
  const past = (...sets: Array<[number, number]>) => {
    const records = noRecords()
    for (const [weight, reps] of sets) addToRecords(records, { weight, reps, warmup: false })
    return records
  }

  it('is the fewest reps that beat the best e1RM', () => {
    // 200 × 5 is 233.3. At 210, 3 reps is 231 and 4 is 238.
    expect(repsToBeat(210, 1, past([200, 5]))).toEqual({ e1rm: { reps: 4, best: e1rm(200, 5) } })
  })

  it('mentions a rep PR when that comes sooner', () => {
    expect(repsToBeat(200, 1, past([200, 3], [220, 3]))).toEqual({ reps: 4, e1rm: { reps: 7, best: e1rm(220, 3) } })
  })

  it('asks for more than the plan does', () => {
    expect(repsToBeat(225, 5, past([200, 5])).e1rm?.reps).toBe(6)
  })

  it('has only a rep PR to go for once an e1RM would take too many reps', () => {
    expect(repsToBeat(135, 5, past([135, 12], [225, 5]))).toEqual({ reps: 13 })
  })

  it('has nothing to beat the first time, and leaves today out', () => {
    expect(repsToBeat(135, 5, noRecords())).toEqual({})
    const history = [
      { exerciseId: 'squat', sessionId: 'today', weight: 300, reps: 5, warmup: false },
      { exerciseId: 'squat', sessionId: 'before', weight: 200, reps: 5, warmup: false },
      { exerciseId: 'deadlift', sessionId: 'before', weight: 400, reps: 5, warmup: false },
    ]
    expect(recordsBefore(history, 'squat', 'today').heaviest).toBe(200)
  })
})
