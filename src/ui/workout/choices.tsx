import { useLiveQuery } from 'dexie-react-hooks'
import { findExercise } from '../../data/exercises.ts'
import { deleteSavedDay, loadSavedDays } from '../../db/savedDays.ts'
import { rankGroups } from '../../engine/groups.ts'
import { focusMuscles, type AccessoryGroup } from '../../engine/program.ts'
import { MUSCLE_LABELS } from '../../engine/types.ts'
import { ConfirmButton } from '../components/forms.tsx'
import { exerciseName } from './text.ts'
import type { View } from './view.ts'

/** The day's accessory groups, best first (see `rankGroups`): one tap adds a whole group. */
export function GroupChoices({ view, onApply }: { view: View; onApply: (group: AccessoryGroup) => void }) {
  const day = view.person.program?.days.find((d) => d.id === view.person.entry.dayId)
  const used = new Set(view.person.entry.groups ?? [])
  const have = new Set(view.person.entry.accessories.map((a) => a.exerciseId))
  // Nothing to offer once a group's been added, or everything in it is here anyway.
  const groups = (day?.groups ?? []).filter((g) => !used.has(g.id) && g.items.some((i) => !have.has(i.exerciseId)))
  if (groups.length === 0) return null
  const ranked = rankGroups(groups, view.person.workouts, view.gaps, findExercise, focusMuscles(view.day))
  return (
    <div className="group-choices">
      <span className="label">Groups for this day</span>
      {ranked.map(({ group, rating, uses, hits }) => (
        <button key={group.id} type="button" className="group-card" onClick={() => onApply(group)}>
          <span className="grow stack">
            <strong>{group.name}</strong>
            <span className="muted small">{group.items.map((i) => exerciseName(i.exerciseId)).join(' · ')}</span>
            <span className="small">
              {rating !== undefined ? `★ ${rating.toFixed(1)} over ${uses} ${uses === 1 ? 'workout' : 'workouts'}` : 'Not rated yet'}
              {hits.length ? ` · behind: ${hits.map((m) => MUSCLE_LABELS[m].toLowerCase()).join(', ')}` : ''}
            </span>
          </span>
          <span className="btn btn-small">Add</span>
        </button>
      ))}
    </div>
  )
}

/** Extra days saved before, to fill an empty one with. */
export function SavedDayChoices({ onApply }: { onApply: (id: string) => void }) {
  const saved = useLiveQuery(() => loadSavedDays(), [])
  if (!saved?.length) return null
  return (
    <div className="group-choices">
      <span className="label">Saved days</span>
      {saved.map((day) => (
        <div key={day.id} className="group-card">
          <span className="grow stack">
            <strong>{day.name}</strong>
            <span className="muted small">{day.items.map((i) => exerciseName(i.exerciseId)).join(' · ')}</span>
          </span>
          <ConfirmButton small label="Delete" confirmLabel="Delete it?" onConfirm={() => void deleteSavedDay(day.id)} />
          <button type="button" className="btn btn-small" aria-label={`Use ${day.name}`} onClick={() => onApply(day.id)}>
            Use
          </button>
        </div>
      ))}
    </div>
  )
}
