import type { PresetItem } from '../engine/deload.ts'

// What a Forever deload day starts with after its lift: band and
// stability work, two easy sets each, nothing to chase. By the day's lift.
export const FOREVER_ACCESSORIES: Record<string, PresetItem[]> = {
  'bench-press': [
    { exerciseId: 'band-pull-apart', reps: [15, 20] },
    { exerciseId: 'band-face-pull', reps: [15, 20] },
    { exerciseId: 'dead-bug', reps: [8, 10] },
    { exerciseId: 'scap-push-up', reps: [10, 15] },
  ],
  squat: [
    { exerciseId: 'bird-dog', reps: [8, 10] },
    { exerciseId: 'copenhagen-plank', reps: [20, 30] },
    { exerciseId: 'lateral-band-walk', reps: [12, 15] },
    { exerciseId: 'glute-bridge', reps: [12, 15] },
  ],
  'overhead-press': [
    { exerciseId: 'band-pull-apart', reps: [15, 20] },
    { exerciseId: 'band-external-rotation', reps: [12, 15] },
    { exerciseId: 'side-plank', reps: [20, 30] },
    { exerciseId: 'dead-hang', reps: [20, 30] },
  ],
  deadlift: [
    { exerciseId: 'bird-dog', reps: [8, 10] },
    { exerciseId: 'glute-bridge', reps: [12, 15] },
    { exerciseId: 'pallof-press', reps: [8, 10] },
    { exerciseId: 'suitcase-carry', reps: [20, 30] },
  ],
}
