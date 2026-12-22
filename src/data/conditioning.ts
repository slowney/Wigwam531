import type { Activity, ConditioningKind, Effort } from '../engine/conditioning.ts'

export const CONDITIONING_KINDS: ReadonlyArray<{ id: ConditioningKind; name: string }> = [
  { id: 'walking', name: 'Walking or hiking' },
  { id: 'running', name: 'Running or sprints' },
  { id: 'machines', name: 'Bike or rower' },
  { id: 'circuits', name: 'Garage circuits' },
]

export const EFFORTS: Record<Effort, { name: string; hint: string }> = {
  easy: { name: 'Easy', hint: 'You could hold a conversation the whole way.' },
  hard: { name: 'Hard', hint: 'Short, and out of breath by the end.' },
}

/** Logged when it was something that isn't in the list. */
export const OTHER_ACTIVITY = 'other'

// Every kind has something easy and something hard, so picking just one still
// fills a week. Within an effort the kinds alternate: until there's history,
// suggestions go in this order. IDs are permanent once shipped.
export const ACTIVITIES: ReadonlyArray<Activity> = [
  { id: 'walk', name: 'Walk', kind: 'walking', effort: 'easy', minutes: 30, how: 'Brisk, but easy enough to talk.' },
  { id: 'easy-bike', name: 'Easy bike', kind: 'machines', effort: 'easy', minutes: 30, how: 'Steady spin, light resistance.' },
  {
    id: 'easy-circuit',
    name: 'Easy circuit',
    kind: 'circuits',
    effort: 'easy',
    minutes: 20,
    how: 'Step-ups, push-ups, planks and light carries in turn. Never rush.',
    patterns: ['lunge'],
  },
  {
    id: 'easy-run',
    name: 'Easy run',
    kind: 'running',
    effort: 'easy',
    minutes: 25,
    how: 'Slow enough to talk. Walk breaks are fine.',
    patterns: ['lunge'],
    muscles: ['calves'],
  },
  { id: 'weighted-walk', name: 'Weighted walk', kind: 'walking', effort: 'easy', minutes: 30, how: 'A vest or a pack. Start light.' },
  { id: 'easy-row', name: 'Easy row', kind: 'machines', effort: 'easy', minutes: 20, how: 'Long, slow strokes.', patterns: ['hinge'], lowerBack: true },

  {
    id: 'hill-sprints',
    name: 'Hill sprints',
    kind: 'running',
    effort: 'hard',
    minutes: 15,
    how: '8–10 sprints of about 10 seconds. Walk back down to rest.',
    patterns: ['lunge'],
    muscles: ['calves', 'hamstrings'],
  },
  { id: 'bike-intervals', name: 'Bike intervals', kind: 'machines', effort: 'hard', minutes: 15, how: '10 rounds: 20 seconds hard, 70 seconds easy.' },
  {
    id: 'kb-swings',
    name: 'Kettlebell swings',
    kind: 'circuits',
    effort: 'hard',
    minutes: 15,
    how: '10 swings at the top of every minute.',
    equipment: ['kettlebell'],
    patterns: ['hinge'],
    muscles: ['forearms'],
    lowerBack: true,
  },
  { id: 'steep-walk', name: 'Steep walk', kind: 'walking', effort: 'hard', minutes: 25, how: 'A steep hill or a high incline, fast enough that talking is hard.', muscles: ['calves'] },
  {
    id: 'run-intervals',
    name: 'Run intervals',
    kind: 'running',
    effort: 'hard',
    minutes: 20,
    how: '8 rounds: 1 minute fast, 1 minute walking.',
    patterns: ['lunge'],
    muscles: ['calves'],
  },
  { id: 'row-intervals', name: 'Row intervals', kind: 'machines', effort: 'hard', minutes: 15, how: '8 rounds: 30 seconds hard, 60 seconds easy.', patterns: ['hinge'], lowerBack: true },
  {
    id: 'carries',
    name: 'Loaded carries',
    kind: 'circuits',
    effort: 'hard',
    minutes: 15,
    how: 'Heavy dumbbells, 30–40 seconds of walking a minute.',
    equipment: ['dumbbells'],
    patterns: ['carry'],
    muscles: ['forearms'],
    lowerBack: true,
  },
  {
    id: 'burpees',
    name: 'Burpee rounds',
    kind: 'circuits',
    effort: 'hard',
    minutes: 12,
    how: '12 rounds: 8 burpees, then rest out the minute.',
    patterns: ['squat', 'horizontalPush'],
  },
]

export function activityName(id: string): string {
  return ACTIVITIES.find((a) => a.id === id)?.name ?? 'Something else'
}
