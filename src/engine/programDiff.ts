// What's different between two versions of a program, for telling a follower
// what their group's leader changed. Only what they'd notice in a workout.
import { DEFAULT_DAY_NAME, slotTmId, type AccessorySlot, type MainSlot, type Program, type ProgramDay } from './program.ts'

export type ProgramChange =
  /** Another program altogether: no day of the old one is left. */
  | { kind: 'program'; name: string }
  | { kind: 'dayAdded' | 'dayRemoved' | 'accessories' | 'order'; day: string }
  | { kind: 'dayRenamed'; day: string; from: string }
  | { kind: 'daysMoved' }
  | { kind: 'liftAdded' | 'liftRemoved' | 'pinned' | 'unpinned'; day: string; exerciseId: string }
  | { kind: 'liftSwapped'; day: string; exerciseId: string; from: string }
  | { kind: 'liftMoved'; day: string; exerciseId: string; schemeId: string; from: string }
  /** The same lift, with other sets and reps, or worked out from another TM. */
  | { kind: 'liftChanged'; day: string; exerciseId: string; schemeId: string; tmFrom?: string }

const pinned = (day: ProgramDay) => day.accessories.flatMap((a) => (a.kind === 'pinned' ? [a.exerciseId] : []))
const open = (accessories: ReadonlyArray<AccessorySlot>) => accessories.filter((a) => a.kind === 'flex').length
/** Whether what's in both comes in another order. */
const moved = (a: string[], b: string[]) => a.filter((x) => b.includes(x)).join() !== b.filter((x) => a.includes(x)).join()

/** Every main lift of a program and the day it's on, by slot id. */
const placed = (program: Program) =>
  new Map<string, { slot: MainSlot; day: ProgramDay }>(program.days.flatMap((day) => day.mains.map((slot) => [slot.id, { slot, day }])))

function dayChanges(
  was: ProgramDay,
  now: ProgramDay,
  before: ReturnType<typeof placed>,
  after: ReturnType<typeof placed>,
): ProgramChange[] {
  const day = now.name
  const out: ProgramChange[] = []
  // "Day 3" becoming "Day 2" only says that another day went.
  if (was.name !== day && !(DEFAULT_DAY_NAME.test(was.name) && DEFAULT_DAY_NAME.test(day))) out.push({ kind: 'dayRenamed', day, from: was.name })
  for (const slot of now.mains) {
    const old = before.get(slot.id)
    if (!old) {
      out.push({ kind: 'liftAdded', day, exerciseId: slot.exerciseId })
      continue
    }
    if (old.day.id !== now.id) out.push({ kind: 'liftMoved', day, exerciseId: slot.exerciseId, schemeId: slot.schemeId, from: old.day.name })
    if (old.slot.exerciseId !== slot.exerciseId) out.push({ kind: 'liftSwapped', day, exerciseId: slot.exerciseId, from: old.slot.exerciseId })
    else if (old.slot.schemeId !== slot.schemeId || slotTmId(old.slot) !== slotTmId(slot)) {
      out.push({
        kind: 'liftChanged',
        day,
        exerciseId: slot.exerciseId,
        schemeId: slot.schemeId,
        ...(slotTmId(old.slot) !== slotTmId(slot) ? { tmFrom: slotTmId(slot) } : {}),
      })
    }
  }
  for (const slot of was.mains) {
    if (!after.has(slot.id)) out.push({ kind: 'liftRemoved', day, exerciseId: slot.exerciseId })
  }
  if (moved(was.mains.map((m) => m.id), now.mains.map((m) => m.id))) out.push({ kind: 'order', day })
  const [had, has] = [pinned(was), pinned(now)]
  for (const exerciseId of has) if (!had.includes(exerciseId)) out.push({ kind: 'pinned', day, exerciseId })
  for (const exerciseId of had) if (!has.includes(exerciseId)) out.push({ kind: 'unpinned', day, exerciseId })
  const groups = (d: ProgramDay) => (d.groups ?? []).map((g) => g.id).join()
  if (open(was.accessories) !== open(now.accessories) || was.focus !== now.focus || groups(was) !== groups(now)) {
    out.push({ kind: 'accessories', day })
  }
  return out
}

export function programChanges(was: Program, now: Program): ProgramChange[] {
  const before = new Map(was.days.map((d) => [d.id, d]))
  if (!now.days.some((d) => before.has(d.id))) return [{ kind: 'program', name: now.name }]
  const out: ProgramChange[] = []
  const [slotsBefore, slotsAfter] = [placed(was), placed(now)]
  for (const day of now.days) {
    const old = before.get(day.id)
    if (old) out.push(...dayChanges(old, day, slotsBefore, slotsAfter))
    else out.push({ kind: 'dayAdded', day: day.name })
  }
  for (const day of was.days) if (!now.days.some((d) => d.id === day.id)) out.push({ kind: 'dayRemoved', day: day.name })
  if (moved(was.days.map((d) => d.id), now.days.map((d) => d.id))) out.push({ kind: 'daysMoved' })
  return out
}
