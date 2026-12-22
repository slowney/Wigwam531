import { useState } from 'react'
import { Link } from 'react-router'
import { exerciseName, findExercise } from '../../data/exercises.ts'
import { followGroup, loadFollowPreview } from '../../db/following.ts'
import { dayLabel } from '../../engine/program.ts'
import { listed } from '../format.ts'
import { useLive } from '../hooks.ts'
import { ChoiceList } from './forms.tsx'
import { Sheet } from './Sheet.tsx'

/** Looks over what following the group's program would change, then does it. */
export function FollowSheet(props: { profileId: string; groupId: string; leader: string; onClose: () => void }) {
  const { profileId, groupId, leader } = props
  const preview = useLive(() => loadFollowPreview(profileId, groupId), [profileId, groupId])
  const [keep, setKeep] = useState<'mine' | 'theirs'>('mine')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  if (!preview) return null
  const { program, own, missing, saves, canRun } = preview

  const changed = program.days.flatMap((d) => d.mains.filter((m) => own.slots[m.id]).map((m) => ({ day: d.name, slot: m, mine: own.slots[m.id]! })))
  const groups = Object.values(own.groups ?? {}).flat()
  const differs = changed.length + groups.length > 0

  return (
    <Sheet title={`Follow ${leader}'s program`} onClose={props.onClose}>
      <p className="no-margin">
        <strong>{program.name}</strong>
      </p>
      <ul className="plain-list small muted">
        {program.days.map((d) => (
          <li key={d.id}>{dayLabel(d, findExercise)}</li>
        ))}
      </ul>
      <p className="muted small">
        {leader}'s changes reach you by themselves, but never in the middle of a workout. Your TMs, weights and history stay yours,
        you can change single lifts for yourself, and you can stop any time.
      </p>

      {differs && (
        <>
          <span className="label">What you have different</span>
          <ul className="plain-list small">
            {changed.map(({ day, slot, mine }) => (
              <li key={slot.id}>
                {day}:{' '}
                {mine.exerciseId ? `${exerciseName(mine.exerciseId)} instead of ${exerciseName(slot.exerciseId)}` : `your own sets of ${exerciseName(slot.exerciseId)}`}
              </li>
            ))}
            {groups.length > 0 && <li>Your accessory groups: {groups.map((g) => g.name).join(', ')}</li>}
          </ul>
          <ChoiceList
            label="What you have different"
            value={keep}
            onChange={setKeep}
            options={[
              { value: 'mine', title: 'Keep those as mine' },
              { value: 'theirs', title: `Use ${leader}'s for everything` },
            ]}
          />
        </>
      )}
      {saves && <p className="muted small">Your program as it is now goes to My programs, so you can come back to it.</p>}
      {missing.length > 0 && (
        <p className="small">
          It needs a TM for {listed(missing.map(exerciseName))}. Set {missing.length === 1 ? 'it' : 'them'} on your{' '}
          <Link to="/profile">Profile</Link> after.
        </p>
      )}
      {!canRun && <p className="error">It needs a newer version of the app. Close and reopen the app to update.</p>}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button
          type="button"
          className="btn grow"
          disabled={busy || !canRun}
          onClick={() => {
            setBusy(true)
            followGroup(profileId, groupId, keep === 'mine').then(props.onClose, (e: unknown) => {
              setError((e as Error).message)
              setBusy(false)
            })
          }}
        >
          Follow
        </button>
      </div>
    </Sheet>
  )
}
