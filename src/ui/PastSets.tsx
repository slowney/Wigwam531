import { useState } from 'react'
import { findExercise } from '../data/exercises.ts'
import type { SetRow } from '../db/db.ts'
import { setsByExercise } from '../db/history.ts'
import { deleteSets, updateSet } from '../db/logging.ts'
import { SetEditor } from './components/SetEditor.tsx'
import { repRange } from './format.ts'
import { isBodyweight, weightText } from './workout/text.ts'

/**
 * Every set of a finished workout, to look over or put right, however long
 * ago it was. Only what was lifted changes: what was prescribed stays, and so
 * does any TM a Start Week has already set from it.
 */
export function PastSets({ sets, weightStep }: { sets: ReadonlyArray<SetRow>; weightStep: (exerciseId: string) => number }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<string>()
  const [error, setError] = useState<string>()
  const set = sets.find((s) => s.id === editing)
  const exercise = set && findExercise(set.exerciseId)
  const done = (work: Promise<void>) => {
    setError(undefined)
    work.then(() => setEditing(undefined), (e: unknown) => setError((e as Error).message))
  }

  return (
    <div className="past-sets">
      <button type="button" className="btn btn-quiet btn-wide" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide the sets' : 'See or fix the sets'}
      </button>
      {open && (
        <>
          {setsByExercise(sets).map((group) => {
            const e = findExercise(group.exerciseId)
            return (
              <div key={group.sets[0]!.id} className="past-lift">
                <span className="label">{group.name}</span>
                <div className="past-row">
                  {group.sets.map((s) => (
                    <button key={s.id} type="button" className="past-set num" onClick={() => setEditing(s.id)}>
                      {weightText(s.weight, e)} × {s.reps}
                      {e?.unit === 'seconds' ? ' s' : ''}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <p className="muted small no-margin">
            Tap a set to change or delete it. Records and charts follow; a TM that Start Week has already set stays.
          </p>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {set && (
        <SetEditor
          title={`${exercise?.name ?? set.exerciseId} · set ${set.index + 1}`}
          target={`${set.prescribedWeight === undefined ? '' : `${weightText(set.prescribedWeight, exercise)} × `}${repRange([
            set.prescribedReps,
            set.prescribedRepsMax ?? set.prescribedReps,
          ])}${set.amrap ? '+' : ''}`}
          weight={set.weight}
          reps={set.reps}
          rpe={set.rpe}
          note={set.note}
          weightStep={weightStep(set.exerciseId)}
          bodyweight={isBodyweight(exercise)}
          seconds={exercise?.unit === 'seconds'}
          saveLabel="Save"
          onSave={(values) => done(updateSet(set.id, values))}
          onDelete={() => done(deleteSets([set.id]))}
          confirmDelete
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}
