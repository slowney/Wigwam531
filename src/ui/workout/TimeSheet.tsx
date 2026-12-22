import { useState } from 'react'
import { exerciseName, findExercise } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import { applyTrim, undoTrim, withoutTrim } from '../../db/logging.ts'
import { fitInto, timeLeft, trimLine } from '../../engine/time.ts'
import { Stepper } from '../components/forms.tsx'
import { Sheet } from '../components/Sheet.tsx'
import type { View } from './view.ts'

/** How long is left at this person's pace, as today stands. */
export const minutesLeft = (view: View): number =>
  Math.round(timeLeft({ slots: view.slots, logged: view.logged, supersets: view.person.entry.supersets, pace: view.pace }) / 60)

const STEP = 5
const SHORTEST = 10

/**
 * "Short on time": say how long there is, see what would go, then do it.
 * Always worked out from the whole workout, so changing your mind about the
 * time never cuts what's been cut already.
 */
export function TimeSheet(props: { view: View; attempt: (work: Promise<unknown>) => void; onClose: () => void }) {
  const { view, attempt } = props
  const { entry } = view.person
  const whole = withoutTrim(entry)
  const slots = view.slots.map((slot) => ({
    ...slot,
    sets: slot.sets.map((s, i) => ({ ...s, skipped: whole.skips?.[slot.slotId]?.includes(i) ?? false })),
  }))
  const doing = { slots, logged: view.logged, supersets: whole.supersets, pace: view.pace }
  const full = Math.round(timeLeft(doing) / 60)
  const [minutes, setMinutes] = useState(
    () => entry.trim?.minutes ?? Math.max(SHORTEST, Math.floor((full * 0.75) / STEP) * STEP),
  )
  const pinned = new Set(entry.accessories.filter((a) => a.pinned).map((a) => a.id))
  const { trim, seconds, fits } = fitInto(doing, minutes * 60, findExercise, findScheme, pinned)
  const name = (slotId: string) => exerciseName(slots.find((s) => s.slotId === slotId)?.exerciseId ?? '')
  const lines = [
    ...trim.supersets.map((g) => `Superset ${g.map(name).join(' and ')}`),
    ...slots.flatMap((slot) => {
      const skips = trim.skips[slot.slotId]
      if (!skips) return []
      const { left, was, star } = trimLine(slot, skips, findScheme)
      if (left === 0) return [`Leave out ${exerciseName(slot.exerciseId)}`]
      if (star) return [`${exerciseName(slot.exerciseId)}: stop after the 1+ set`]
      return [`${exerciseName(slot.exerciseId)}: ${left} ${left === 1 ? 'set' : 'sets'} instead of ${was}`]
    }),
  ]
  const unpicked = Math.max(0, view.flexSlots - entry.accessories.filter((a) => !a.pinned).length)

  return (
    <Sheet title="Short on time?" onClose={props.onClose}>
      <p className="muted small">
        About {full} min to go as planned, at your usual pace.
        {unpicked > 0 && ` That's without the ${unpicked === 1 ? 'accessory' : `${unpicked} accessories`} you haven't picked.`}
      </p>
      <Stepper label="I have" value={minutes} min={SHORTEST} max={240} step={STEP} onChange={setMinutes} format={(v) => `${v} min`} />
      {lines.length === 0 ? (
        <p>It fits as it is.</p>
      ) : (
        <>
          <p className="no-margin section-label">
            {fits
              ? `About ${Math.round(seconds / 60)} min with this:`
              : `Even with only the sets that matter most, it's about ${Math.round(seconds / 60)} min:`}
          </p>
          <ul className="plain-list small">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
      <div className="actions">
        {lines.length > 0 && (
          <button type="button" className="btn grow" onClick={() => attempt(applyTrim(entry.id, trim, minutes))}>
            Shorten it
          </button>
        )}
        {entry.trim && (
          <button type="button" className="btn btn-quiet grow" onClick={() => attempt(undoTrim(entry.id))}>
            Put it all back
          </button>
        )}
      </div>
    </Sheet>
  )
}
