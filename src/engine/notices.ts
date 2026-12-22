// What people in a group are told on their phones while the app is closed, and
// how it reads. Whoever's phone something happens on tells the others, so only
// what happened is in here, never "you haven't trained".
import type { Outcome } from './challenges.ts'
import { e1rm } from './records.ts'
import { prChecks, type HistorySet } from './session.ts'

export type NoticeKind = 'challenges' | 'bests'

export interface Best {
  /** What the lift is called. */
  lift: string
  weight: number
  reps: number
}

export type Notice =
  /** `over`: the time is up, and only the other phone can say how its own person did. */
  | { kind: 'challenges'; event: 'asked' | 'yes' | 'no' | 'quit' | 'over'; lift: string }
  /** `outcome` is for whoever is being told. */
  | { kind: 'challenges'; event: 'result'; lift: string; outcome: Outcome; yours: string; theirs: string }
  | { kind: 'bests'; bests: Best[] }

/** Past this it isn't news any more. */
export const NEWS_FOR: Record<NoticeKind, number> = { challenges: 2 * 86_400_000, bests: 12 * 3_600_000 }

const RESULT: Record<Outcome, (from: string) => string> = {
  win: (from) => `You won your duel with ${from}`,
  loss: (from) => `${from} won your duel`,
  tie: (from) => `Your duel with ${from} is a tie`,
}

/** How it reads on someone else's phone. `from` is whose phone it comes from. */
export function noticeText(from: string, notice: Notice): { title: string; body: string } {
  if (notice.kind === 'bests') {
    const { bests } = notice
    return {
      title: bests.length === 1 ? `${from}: new best` : `${from}: ${bests.length} new bests`,
      body: bests.map((b) => `${b.lift} ${b.weight} × ${b.reps}`).join(', '),
    }
  }
  const { lift } = notice
  switch (notice.event) {
    case 'asked':
      return { title: `${from} challenges you to a duel`, body: `${lift}. Say yes with a goal of your own.` }
    case 'yes':
      return { title: `${from} said yes`, body: `Your duel on ${lift} is on.` }
    case 'no':
      return { title: `${from} said no`, body: `No duel on ${lift} this time.` }
    case 'quit':
      return { title: `${from} quit your duel`, body: `${lift}. It's a win for you.` }
    case 'over':
      return { title: `Your duel with ${from} is over`, body: `${lift}. Open the app to see how it ended.` }
    case 'result':
      return { title: RESULT[notice.outcome](from), body: `${lift}. You: ${notice.yours}. ${from}: ${notice.theirs}.` }
  }
}

/**
 * The best e1RMs of one workout, one for each of these lifts at most. The same
 * ones the workout's own summary calls an e1RM PR: only doing what the plan
 * says isn't one, and nor is a deload or a first time.
 */
export function newBests<S extends HistorySet>(
  history: ReadonlyArray<S>,
  sessionId: string,
  lifts: ReadonlyArray<string>,
  quietWeeks: ReadonlySet<string>,
): S[] {
  const checks = prChecks(history, quietWeeks)
  return lifts.flatMap((exerciseId) => {
    const records = history.filter((s) => s.sessionId === sessionId && s.exerciseId === exerciseId && checks.get(s.id)?.e1rmPr)
    const worth = (s: S) => e1rm(s.weight, s.reps) ?? 0
    return records.length ? [records.reduce((a, b) => (worth(b) > worth(a) ? b : a))] : []
  })
}
