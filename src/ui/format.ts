import { openSlots } from '../engine/deload.ts'
import type { WeekType } from '../engine/plan.ts'
import type { ProgramDay } from '../engine/program.ts'
import type { ProgramChange } from '../engine/programDiff.ts'
import { schemeShape, type PercentSet, type Scheme } from '../engine/schemes.ts'
import type { ExerciseLookup } from '../engine/types.ts'

/** "Planned: DB row, Face pull, Curls" for a day planned ahead. */
export function plannedLine(picks: ReadonlyArray<{ exerciseId: string }>, lookup: (id: string) => { name: string; short?: string } | undefined): string {
  const names = picks.map((p) => lookup(p.exerciseId)?.short ?? lookup(p.exerciseId)?.name ?? p.exerciseId)
  return names.length ? `Planned: ${names.join(', ')}` : 'Planned: no accessories'
}

/**
 * Each set as weight×reps, in order: "35×12 · 35×12 · 40×10". Bodyweight
 * work reads "BW" or "BW+25", timed work "30 s".
 */
export function setsLine(
  sets: ReadonlyArray<{ weight: number; reps: number }>,
  opts: { bodyweight?: boolean; seconds?: boolean } = {},
): string {
  const weight = (w: number) => (opts.bodyweight ? (w > 0 ? `BW+${w}` : 'BW') : String(w))
  return sets.map((s) => `${weight(s.weight)}×${s.reps}${opts.seconds ? ' s' : ''}`).join(' · ')
}

/** Everything there is to tap from one number to another: reps one by one, seconds in fives. The last is always there. */
export function stepsTo(from: number, to: number, seconds: boolean): number[] {
  const step = seconds ? 5 : 1
  return [...Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step), to]
}

export function formatDate(ms: number, now = Date.now()): string {
  const date = new Date(ms)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}

/** "7:45 PM", however the phone writes it. */
export const clock = (ms: number): string => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/** "Ann, Bo and Cy". */
export const listed = (names: ReadonlyArray<string>): string =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')

/** What a group's leader changed in the program, a line each. */
export function changeText(change: ProgramChange, nameOf: (exerciseId: string) => string, schemeOf: (id: string) => Scheme | undefined): string {
  switch (change.kind) {
    case 'program':
      return `It's a different program now: ${change.name}`
    case 'dayAdded':
      return `${change.day} is new`
    case 'dayRemoved':
      return `${change.day} is gone`
    case 'dayRenamed':
      return `${change.from} is now called ${change.day}`
    case 'daysMoved':
      return 'The days are in a different order'
    case 'order':
      return `${change.day}: the lifts are in a different order`
    case 'accessories':
      return `${change.day}: different accessory slots, focus or groups`
    case 'liftAdded':
      return `${change.day}: ${nameOf(change.exerciseId)} added`
    case 'liftRemoved':
      return `${change.day}: ${nameOf(change.exerciseId)} taken out`
    case 'liftSwapped':
      return `${change.day}: ${nameOf(change.exerciseId)} instead of ${nameOf(change.from)}`
    case 'liftMoved': {
      const sets = shapeText(schemeOf(change.schemeId))
      return `${nameOf(change.exerciseId)}${sets ? ` ${sets}` : ''} is on ${change.day} now, not ${change.from}`
    }
    case 'pinned':
      return `${change.day}: ${nameOf(change.exerciseId)} added, every time`
    case 'unpinned':
      return `${change.day}: ${nameOf(change.exerciseId)} isn't there every time any more`
    case 'liftChanged': {
      const scheme = schemeOf(change.schemeId)
      const how = scheme ? (scheme.kind === 'range' ? schemeSummary(scheme) : scheme.name) : 'different sets'
      return `${change.day}: ${nameOf(change.exerciseId)} is now ${how}${change.tmFrom ? `, from the ${nameOf(change.tmFrom)} TM` : ''}`
    }
  }
}

/** "just now", "5 min ago", "3 h ago", then the date. */
export function agoText(ms: number, now: number): string {
  const minutes = Math.floor((now - ms) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  return `on ${formatDate(ms, now)}`
}

/** "8–12", or just "5" when there's no range. */
export function repRange(reps: readonly [number, number]): string {
  return reps[0] === reps[1] ? `${reps[0]}` : `${reps[0]}–${reps[1]}`
}

/** "5 × 10" or "3 × 6–8", for sets that are all alike. */
export function shapeText(scheme: Scheme | undefined): string | undefined {
  const shape = scheme && schemeShape(scheme)
  return shape && `${shape.sets} × ${repRange(shape.reps)}`
}

/** A scheme in a few words: "9 sets, 65–95% · ★ 95%", or "4 × 6–8". */
export function schemeSummary(scheme: Scheme): string {
  if (scheme.kind === 'range') return `${scheme.sets} × ${repRange(scheme.reps)}`
  if (scheme.waves?.length) {
    const names = scheme.waveNames ?? scheme.waves.map((_, i) => `week ${i + 1}`)
    return `${scheme.waves.length}-week wave: ${names.join(', ')}`
  }
  if (scheme.build?.length) {
    return `${scheme.sets.length} sets, ${scheme.build.map((sets) => `${sets[0]?.pct ?? 0}%`).join(' → ')}, a cycle each`
  }
  const pcts = scheme.sets.map((s) => s.pct)
  const low = Math.min(...pcts)
  const high = Math.max(...pcts)
  const star = scheme.sets.find((s) => s.progression)
  const count = `${scheme.sets.length} ${scheme.sets.length === 1 ? 'set' : 'sets'}`
  const ramp = scheme.ramp?.length ? ' after a ramp' : ''
  return `${count}, ${low === high ? low : `${low}–${high}`}%${ramp}${star ? ` · ★ ${star.pct}%` : ''}`
}

/** One percent set: "95% × 1+". */
export function percentSetText(set: PercentSet): string {
  return `${set.pct}% × ${set.reps}${set.repsMax !== undefined ? `–${set.repsMax}` : ''}${set.amrap ? '+' : ''}`
}

/** "Face pull + 2 open slots": a day's accessories as planned. */
export function accessoryText(day: ProgramDay, lookup: ExerciseLookup, weekType: WeekType = 'normal'): string {
  const pinned = day.accessories.flatMap((a) => (a.kind === 'pinned' ? [lookup(a.exerciseId)?.name ?? a.exerciseId] : []))
  const open = openSlots(day, weekType)
  return [...pinned, ...(open ? [`${open} open ${open === 1 ? 'slot' : 'slots'}`] : [])].join(' + ') || 'None'
}

/** "+6%", "−3%": a change, signed. */
export function percentText(fraction: number): string {
  const pct = Math.round(fraction * 100)
  return `${pct > 0 ? '+' : pct < 0 ? '−' : '±'}${Math.abs(pct)}%`
}

/** "+4", "−5": a difference in pounds, signed. */
export function signed(n: number): string {
  const r = Math.round(n)
  return `${r >= 0 ? '+' : '−'}${Math.abs(r)}`
}

/** "2:30": a length of time. */
export function mmss(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export const restText = (seconds: number): string => (seconds ? mmss(seconds) : 'None')
