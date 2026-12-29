import { describe, expect, it } from 'vitest'
import { HOME_GYM } from '../src/data/gym.ts'
import {
  canLoad,
  maxLoad,
  nextLoad,
  percentOf,
  platesPerSide,
  previousLoad,
  rangeOf,
  roundWeight,
  tmFromOneRepMax,
  weightRange,
} from '../src/engine/weights.ts'

describe('rounding', () => {
  it('rounds to the nearest 5 lb, halves up', () => {
    expect(roundWeight(213.75)).toBe(215)
    expect(roundWeight(191.25)).toBe(190)
    expect(roundWeight(202.5)).toBe(205)
  })

  it('can round down instead', () => {
    expect(roundWeight(213.75, { step: 5, mode: 'down' })).toBe(210)
    expect(roundWeight(205, { step: 5, mode: 'down' })).toBe(205)
  })

  it('takes exact halves of a TM the right way despite floating point', () => {
    expect(percentOf(225, 90)).toBe(205) // 202.5
    expect(percentOf(275, 90)).toBe(250) // 247.5
    expect(percentOf(150, 70)).toBe(105) // 0.7 * 150 is 104.999... in floats
  })

  it('sets a TM at 90% of a 1RM', () => {
    expect(tmFromOneRepMax(250)).toBe(225)
    expect(tmFromOneRepMax(405)).toBe(365) // 364.5
  })
})

describe('the garage plates', () => {
  const { plates } = HOME_GYM

  it('top out at 320 lb on the barbell', () => {
    expect(maxLoad(45, plates)).toBe(320)
    expect(canLoad(320, 45, plates)).toBe(true)
    expect(canLoad(325, 45, plates)).toBe(false)
  })

  it('make every 5 lb step from the empty bar to 320', () => {
    for (let w = 45; w <= 320; w += 5) expect(canLoad(w, 45, plates), `${w} lb`).toBe(true)
  })

  it("can't make a weight that needs plates smaller than 2.5", () => {
    expect(canLoad(47.5, 45, plates)).toBe(false)
    expect(canLoad(40, 45, plates)).toBe(false)
  })
})

describe('the next step up', () => {
  it('adds 5 lb to anything on a bar', () => {
    expect(nextLoad(165, 'barbell', HOME_GYM)).toBe(170)
    expect(nextLoad(60, 'ezBar', HOME_GYM)).toBe(65)
  })

  it('moves to the next pair of dumbbells, and stops at the 55s', () => {
    expect(nextLoad(35, 'dumbbell', HOME_GYM)).toBe(40)
    expect(nextLoad(55, 'dumbbell', HOME_GYM)).toBeUndefined()
  })

  it('moves the cable stack 5 lb at a time', () => {
    expect(nextLoad(50, 'cable', HOME_GYM)).toBe(55)
  })

  it('has no weight step for bodyweight work', () => {
    expect(nextLoad(0, 'bodyweight', HOME_GYM)).toBeUndefined()
  })
})

describe('the next step down', () => {
  it('mirrors the step up, and stops at the lightest there is', () => {
    expect(previousLoad(170, 'barbell', HOME_GYM)).toBe(165)
    expect(previousLoad(40, 'dumbbell', HOME_GYM)).toBe(35)
    expect(previousLoad(5, 'dumbbell', HOME_GYM)).toBeUndefined()
    expect(previousLoad(60, 'cable', HOME_GYM)).toBe(55)
    expect(previousLoad(0, 'bodyweight', HOME_GYM)).toBeUndefined()
  })
})

describe('plates to load', () => {
  const { plates } = HOME_GYM
  const side = (total: number, bar = 45) => platesPerSide(total, bar, plates)

  it('lists one side, heaviest first', () => {
    expect(side(135)).toEqual([45])
    expect(side(190)).toEqual([45, 25, 2.5])
    expect(side(320)).toEqual([45, 35, 25, 15, 10, 5, 2.5])
  })

  it('uses the fewest plates, and the bigger one on a tie', () => {
    expect(side(115)).toEqual([35])
    expect(side(125)).toEqual([35, 5]) // not 25 + 15
    expect(side(85)).toEqual([15, 5]) // one pair of each, so never 10 + 10
  })

  it('knows the empty bar, and what these plates cannot make', () => {
    expect(side(45)).toEqual([])
    expect(side(20, 20)).toEqual([])
    expect(side(40)).toBeUndefined()
    expect(side(325)).toBeUndefined()
    expect(side(137)).toBeUndefined()
  })

  it('finds every weight these plates make, and always adds up', () => {
    // Every mix of them there is, on or off.
    const sums = plates.reduce((all, p) => all.flatMap((s) => [s, s + p.weight]), [0])
    for (let w = 40; w <= 330; w += 2.5) {
      const found = side(w)
      expect(found !== undefined, `${w} lb`).toBe(sums.includes((w - 45) / 2))
      if (found) expect(45 + 2 * found.reduce((a, b) => a + b, 0)).toBe(w)
    }
  })

  it('uses more than one pair when there is one', () => {
    expect(platesPerSide(225, 45, [{ weight: 45, pairs: 4 }, { weight: 25, pairs: 1 }])).toEqual([45, 45])
  })
})

describe('a rack of dumbbells', () => {
  it('goes to its ends and back to a list, always keeping the heaviest', () => {
    expect(weightRange(5, 20, 5)).toEqual([5, 10, 15, 20])
    expect(weightRange(5, 12, 2.5)).toEqual([5, 7.5, 10, 12])
    expect(rangeOf(weightRange(5, 55, 5))).toEqual({ from: 5, to: 55, step: 5 })
    expect(rangeOf(HOME_GYM.dumbbells)).toEqual({ from: 5, to: 55, step: 5 })
  })

  it('copes with one weight, none, or no step', () => {
    expect(weightRange(20, 20, 5)).toEqual([20])
    expect(rangeOf([20])).toEqual({ from: 20, to: 20, step: 5 })
    expect(rangeOf([])).toEqual({ from: 5, to: 5, step: 5 })
    expect(weightRange(5, 20, 0)).toEqual([5, 20])
  })
})
