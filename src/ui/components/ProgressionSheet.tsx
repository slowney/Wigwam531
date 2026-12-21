import { useState } from 'react'
import { findExercise } from '../../data/exercises.ts'
import type { ProfileRow } from '../../db/db.ts'
import { cycleStepFor, progressionTableFor } from '../../db/profiles.ts'
import { setCycleStep, setProgressionTable } from '../../db/programs.ts'
import { defaultTable, increaseFor, type ProgressionTable } from '../../engine/progression.ts'
import { Stepper } from './forms.tsx'
import { Sheet } from './Sheet.tsx'

// nSuns' rep brackets for the 1+ set. Tables are edited in these, whatever
// shape they were stored in.
const BRACKETS = [
  { minReps: 0, label: '0–1 reps' },
  { minReps: 2, label: '2–3 reps' },
  { minReps: 4, label: '4–5 reps' },
  { minReps: 6, label: '6+ reps' },
]

const steps = (table: ProgressionTable) => BRACKETS.map((b) => increaseFor(b.minReps, table))

/**
 * How much each TM goes up at Start Week. An nSuns lift goes by the reps on
 * its ★ set each week; a 5/3/1 lift by one step for a finished cycle.
 */
export function ProgressionSheet(props: {
  profile: ProfileRow
  /** Every lift whose TM the program moves, and which way it moves. */
  lifts: ReadonlyArray<{ id: string; weekly: boolean; cycle: boolean }>
  onClose: () => void
}) {
  const { profile, lifts } = props
  const [open, setOpen] = useState(lifts[0]?.id)
  const [error, setError] = useState<string>()

  const save = (work: Promise<void>) => {
    setError(undefined)
    work.catch((e: unknown) => setError((e as Error).message))
  }

  return (
    <Sheet title="TM increases" onClose={props.onClose}>
      <p className="muted small">
        What Start Week offers to add.
        {lifts.some((l) => l.weekly) && ' By the reps on the ★ set: two weeks running at 0–1 still counts as a stall.'}
        {lifts.some((l) => l.cycle) && ' For a 5/3/1 lift, once a cycle, if every 5+, 3+ and 1+ set made its reps.'}
      </p>
      {error && <p className="error">{error}</p>}
      <ul className="list">
        {lifts.map(({ id, weekly, cycle }) => {
          const exercise = findExercise(id)
          const usual = steps(defaultTable(exercise?.region ?? 'upper'))
          const current = steps(progressionTableFor(profile, id))
          const step = cycleStepFor(profile, id)
          const changed = (weekly && profile.progressionTables?.[id] !== undefined) || (cycle && profile.cycleSteps?.[id] !== undefined)
          const isOpen = open === id
          const now = [...(weekly ? [current.map((n) => `+${n}`).join(' / ')] : []), ...(cycle ? [`+${step} a cycle`] : [])]
          return (
            <li key={id} className="prog-lift">
              <button type="button" className="pick-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : id)}>
                <span className="grow stack">
                  <span>{exercise?.name ?? id}</span>
                  <span className="muted small">
                    {now.join(', ')}
                    {changed ? ' · changed' : ''}
                  </span>
                </span>
                <span className="chevron" aria-hidden="true">
                  {isOpen ? '▾' : '▸'}
                </span>
              </button>
              {isOpen && (
                <>
                  <div className="counts counts-spaced">
                    {weekly &&
                      BRACKETS.map((b, i) => (
                        <Stepper
                          key={b.minReps}
                          label={b.label}
                          value={current[i]!}
                          max={50}
                          step={5}
                          format={(n) => `+${n}`}
                          onChange={(n) => {
                            const next = current.map((v, j) => (j === i ? n : v))
                            const table = BRACKETS.map((x, j) => ({ minReps: x.minReps, increase: next[j]! }))
                            save(setProgressionTable(profile.id, id, next.every((v, j) => v === usual[j]) ? undefined : table))
                          }}
                        />
                      ))}
                    {cycle && (
                      <Stepper
                        label="A finished cycle"
                        value={step}
                        max={50}
                        step={2.5}
                        format={(n) => `+${n}`}
                        onChange={(n) => save(setCycleStep(profile.id, id, n))}
                      />
                    )}
                  </div>
                  {changed && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      onClick={() =>
                        save(setProgressionTable(profile.id, id, undefined).then(() => setCycleStep(profile.id, id, undefined)))
                      }
                    >
                      Back to the usual
                    </button>
                  )}
                </>
              )}
            </li>
          )
        })}
      </ul>
    </Sheet>
  )
}
