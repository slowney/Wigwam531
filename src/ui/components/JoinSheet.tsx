import { useState } from 'react'
import { useNavigate } from 'react-router'
import { findExercise, shortName } from '../../data/exercises.ts'
import { loadStart } from '../../db/overview.ts'
import { joinWorkout, picksToCopy, trainTogether } from '../../db/together.ts'
import { EXTRA_DAY_NAME, isExtraDay } from '../../engine/extra.ts'
import { dayLabel } from '../../engine/program.ts'
import type { NowTraining } from '../../engine/together.ts'
import { listed } from '../format.ts'
import { useLive } from '../hooks.ts'
import { ChoiceList } from './forms.tsx'
import { Sheet } from './Sheet.tsx'

const NEW_EXTRA = 'new-extra'

/** "Ned", "Ned and Leo": who's training. */
export const whoText = (people: ReadonlyArray<NowTraining>): string => listed(people.map((p) => p.name))

/**
 * Joining the workout others in the group have going: which of your days to
 * do, unless you're at it already, and whether to do the same accessories.
 */
export function JoinSheet(props: { profileId: string; people: NowTraining[]; onClose: () => void }) {
  const { profileId, people, onClose } = props
  const navigate = useNavigate()
  const data = useLive(() => loadStart(profileId), [profileId])
  const [picked, setPicked] = useState<string>()
  const [same, setSame] = useState<boolean>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  if (!data) return null

  const going = data.active
  const days = data.overview.complete ? [] : data.overview.pending
  const planned = Object.values(data.plans).filter((e) => isExtraDay(e.dayId))
  // The day they're on, if it's still to do here: with the same program that's the same lifts.
  const theirs = days.find((d) => people.some((p) => p.dayId === d.id && dayLabel(d, findExercise) === p.day))
  const day = picked ?? (theirs ?? days[0])?.id ?? NEW_EXTRA
  const copy = picksToCopy(people, going ? data.activeExtra : day === NEW_EXTRA || isExtraDay(day))
  // A plan of their own comes first, unless they say otherwise.
  const hasOwn = going ? data.activePicks > 0 : (data.plans[day]?.accessories.some((a) => !a.pinned) ?? false)
  const samePicks = copy !== undefined && (same ?? !hasOwn)

  async function join() {
    setBusy(true)
    setError(undefined)
    try {
      if (going) {
        await trainTogether(going.id, profileId, people, samePicks)
        onClose()
      } else {
        await joinWorkout({ profileId, ...(day === NEW_EXTRA ? { extra: {} } : { dayId: day }) }, people, samePicks)
        navigate('/session')
      }
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Sheet title={`Train with ${whoText(people)}`} onClose={onClose}>
      <p className="muted small">
        {going ? 'Your workout stays as it is.' : 'You log your own sets, on your own phone.'} You see each other's sets as they're
        logged.
      </p>
      {!going && (
        <>
          <span className="label">Your day</span>
          <ChoiceList
            label="Your day"
            value={day}
            onChange={setPicked}
            options={[
              ...days.map((d) => ({ value: d.id, title: dayLabel(d, findExercise) })),
              ...planned.map((e) => ({ value: e.dayId, title: e.extra?.name ?? EXTRA_DAY_NAME })),
              { value: NEW_EXTRA, title: EXTRA_DAY_NAME, description: 'On top of the week' },
            ]}
          />
        </>
      )}
      {copy && (
        <label className="toggle">
          <input type="checkbox" checked={samePicks} onChange={(e) => setSame(e.target.checked)} />{' '}
          <span className="stack">
            <span>Same accessories as {copy.from.name}</span>
            <span className="muted small">
              {copy.picks.map((p) => copy.from.exercises.find((e) => e.id === p.exerciseId)?.name ?? shortName(p.exerciseId)).join(', ')}
            </span>
          </span>
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-big join-go" disabled={busy} onClick={() => void join()}>
        {going ? 'Train together' : 'Join'}
      </button>
    </Sheet>
  )
}
