import { exerciseName, findExercise, shortName } from '../data/exercises.ts'
import type { ResultRow } from '../db/db.ts'
import type { GroupPerson } from '../db/group.ts'
import { goalAt, harder, stretchOf, thisWeek, type Owned, type Stand, type Tally, type WeekPart } from '../engine/challenges.ts'

// How challenges read on screen. Nobody is ever shown as last.

const DAY = 86_400_000

/** Someone else's own exercise is only known by the name that came with it. */
export const liftText = (exerciseId: string, lift?: string, name = exerciseName): string => (findExercise(exerciseId) ? name(exerciseId) : (lift ?? exerciseId))
export const shortLift = (exerciseId: string, lift?: string): string => liftText(exerciseId, lift, shortName)

export function timeLeft(endsAt: number, now: number): string {
  const days = Math.ceil((endsAt - now) / DAY)
  if (days <= 1) return 'Last day'
  if (days < 14) return `${days} days left`
  return `${Math.round(days / 7)} weeks left`
}

const times = (n: number) => String(Math.round(n * 10) / 10)

/** How hard a goal is, next to what someone usually gains. */
export function stretchText(goal: number, start: Stand): string {
  const stretch = stretchOf(goal, start)
  if (stretch === undefined) return "There's no pace to go by yet, so no telling how hard that is."
  const how =
    stretch < 0.7 ? 'Comes early at the usual pace.' : stretch <= 1.3 ? 'Right on pace.' : `Takes about ${times(stretch)} times the usual pace.`
  return start.rough ? `${how} That's a rough guess, from the program alone.` : how
}

/** Which of two goals is harder, and what would even it up. Undefined when there's no telling. */
export function balance(goal: number, start: Stand, name: string, theirGoal: number | undefined, theirStart: Stand | undefined): { text: string; even?: number } | undefined {
  const [mine, theirs] = [stretchOf(goal, start), stretchOf(theirGoal, theirStart)]
  if (mine === undefined || theirs === undefined) return undefined
  const which = harder(mine, theirs)
  const even = goalAt(start, theirs)
  if (which === 'even' || even === goal) return { text: `About as hard as ${name}'s.` }
  return { text: `${which === 'a' ? 'Harder' : 'Easier'} than ${name}'s. ${even} would even it up.`, even }
}

export const tallyText = (t: Tally): string => (t.win + t.loss + t.tie === 0 ? '–' : `${t.win}–${t.loss}–${t.tie}`)

const WORD = { win: 'Won', loss: 'Lost', tie: 'Tied' } as const

export const resultTitle = (r: ResultRow): string =>
  `${WORD[r.outcome]} · ${r.kind === 'duel' ? 'Duel' : 'Shot'} with ${r.name} on ${liftText(r.exerciseId, r.lift)}`

export function resultDetail(r: ResultRow): string {
  if (r.quit) return r.quit === 'me' ? 'You quit' : `${r.name} quit`
  const side = (name: string, s: ResultRow['mine']) =>
    r.kind === 'duel' ? `${name}: ${s.got === undefined ? 'no sets' : `${s.got} of ${s.aimed}`}` : `${name} called ${s.aimed}, got ${s.got ?? '–'}`
  return `${side('You', r.mine)} · ${side(r.name, r.theirs)}`
}

/** For Home, once a duel is over. */
export function resultNews(r: ResultRow): string {
  const lift = liftText(r.exerciseId, r.lift)
  if (r.quit === 'them') return `${r.name} quit your duel on ${lift}, so it's a win for you.`
  if (r.quit === 'me') return `You quit the duel with ${r.name} on ${lift}. It counts as a loss.`
  const both = (r.mine.got ?? 0) >= r.mine.aimed
  if (r.outcome === 'tie') return `Your duel with ${r.name} on ${lift} is a tie: ${both ? 'you both made it' : 'neither of you got there'}.`
  return r.outcome === 'win' ? `You won the duel with ${r.name} on ${lift}.` : `${r.name} won your duel on ${lift}.`
}

/** "2 of 4", "done", "sitting out". */
export function weekText(part: WeekPart, now: number): string {
  const state = thisWeek(part, now)
  if (state === 'out') return 'sitting out'
  if (state === 'unheard') return `0 of ${part.goal}`
  // It stops at the goal: more workouts than planned don't score, so they don't show either.
  return `${Math.min(part.now.done, part.now.goal)} of ${part.now.goal}`
}

export const nameFor = (part: Pick<Owned<unknown>, 'account' | 'name'>, account: string | undefined): string => (part.account === account ? 'You' : part.name)

/** What two people can have a duel on: lifts both have a TM for. */
export const sharedLifts = (mine: ReadonlyArray<{ exerciseId: string }>, theirs: GroupPerson): Array<{ exerciseId: string; name?: string }> =>
  theirs.lifts.filter((l) => mine.some((m) => m.exerciseId === l.exerciseId))
