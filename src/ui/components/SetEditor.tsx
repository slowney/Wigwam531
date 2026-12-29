import { useState } from 'react'
import { stepsTo } from '../format.ts'
import { ConfirmButton } from './forms.tsx'
import { Sheet } from './Sheet.tsx'

const RPES = [6, 7, 8, 9, 10] as const

export interface SetValues {
  weight: number
  reps: number
  rpe?: number
  note?: string
}

/** Logs a set with changes, or edits one already logged. */
export function SetEditor(props: {
  title: string
  target: string
  weight?: number
  reps: number
  rpe?: number
  note?: string
  weightStep: number
  /** Bodyweight work logs added weight, usually 0. */
  bodyweight: boolean
  seconds: boolean
  saveLabel: string
  onSave: (values: SetValues) => void
  onDelete?: () => void
  /** Ask twice: there's no Undo outside a workout. */
  confirmDelete?: boolean
  /** Leaves this set out of today's workout. */
  onSkip?: () => void
  onClose: () => void
}) {
  const [weightText, setWeightText] = useState(
    props.weight !== undefined ? String(props.weight) : props.bodyweight ? '0' : '',
  )
  const [reps, setReps] = useState(props.reps)
  const [rpe, setRpe] = useState(props.rpe)
  const [note, setNote] = useState(props.note ?? '')

  const weight = weightText.trim() === '' ? undefined : Number(weightText)
  const valid = weight !== undefined && Number.isFinite(weight) && weight >= 0 && reps >= 0
  // Updater form throughout: two quick taps must count as two.
  const bump = (by: number) =>
    setWeightText((text) => String(Math.max(0, (text.trim() === '' ? 0 : Number(text) || 0) + by)))
  const repStep = props.seconds ? 5 : 1

  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <p className="muted small no-margin">Target: {props.target}</p>

      <div className="stepper">
        <span className="label">{props.bodyweight ? 'Added weight (lb)' : 'Weight (lb)'}</span>
        <div className="stepper-row">
          <button type="button" className="btn btn-quiet step" aria-label="Lighter" onClick={() => bump(-props.weightStep)}>
            −
          </button>
          <input
            className="input stepper-value"
            inputMode="decimal"
            aria-label="Weight"
            value={weightText}
            placeholder="lb"
            onChange={(e) => setWeightText(e.target.value.replace(/[^0-9.]/g, ''))}
          />
          <button type="button" className="btn btn-quiet step" aria-label="Heavier" onClick={() => bump(props.weightStep)}>
            +
          </button>
        </div>
      </div>

      <div className="stepper">
        <span className="label">{props.seconds ? 'Seconds' : 'Reps'}</span>
        <div className="stepper-row">
          <button
            type="button"
            className="btn btn-quiet step"
            aria-label={props.seconds ? 'Shorter' : 'Fewer reps'}
            onClick={() => setReps((r) => Math.max(0, r - repStep))}
          >
            −
          </button>
          <output className="stepper-value stepper-number">{reps}</output>
          <button
            type="button"
            className="btn btn-quiet step"
            aria-label={props.seconds ? 'Longer' : 'More reps'}
            onClick={() => setReps((r) => r + repStep)}
          >
            +
          </button>
        </div>
      </div>

      <div className="field">
        <span className="label">RPE</span>
        <div className="chips">
          <button
            type="button"
            aria-label="No RPE"
            aria-pressed={rpe === undefined}
            className={rpe === undefined ? 'chip chip-on' : 'chip'}
            onClick={() => setRpe(undefined)}
          >
            –
          </button>
          {RPES.map((r) => (
            <button key={r} type="button" aria-pressed={rpe === r} className={rpe === r ? 'chip chip-on' : 'chip'} onClick={() => setRpe(r)}>
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <label className="label" htmlFor="set-note">
          Note
        </label>
        <input id="set-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      <div className="actions">
        <button
          type="button"
          className="btn grow"
          disabled={!valid}
          onClick={() => valid && props.onSave({ weight, reps, rpe, note: note.trim() || undefined })}
        >
          {props.saveLabel}
        </button>
        {props.onDelete &&
          (props.confirmDelete ? (
            <ConfirmButton label="Delete" confirmLabel="Delete it?" onConfirm={props.onDelete} />
          ) : (
            <button type="button" className="btn btn-danger" onClick={props.onDelete}>
              Delete
            </button>
          ))}
      </div>
      {props.onSkip && (
        <div className="sheet-foot">
          <button type="button" className="btn btn-quiet" onClick={props.onSkip}>
            Skip this set today
          </button>
          <p className="muted small">
            To drop it for good, change the lift's sets in its program: Edit program, tap the lift, then Edit these sets.
          </p>
        </div>
      )}
    </Sheet>
  )
}

/** One tap per answer: tap the number of reps and it's logged. */
export function RepPicker(props: {
  title: string
  target: string
  /** What reps would beat, to know while picking. */
  hints?: string[]
  low: number
  high?: number
  /** The most reps offered. A missed set only needs up to the target. */
  max?: number
  /** Held for time: seconds, in fives. */
  seconds?: boolean
  onPick: (reps: number) => void
  onClose: () => void
}) {
  const top = props.high ?? props.low
  const max = props.max ?? Math.max(20, top + (props.seconds ? 30 : 5))
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <p className="muted small no-margin">
        Target: {props.target}. Tap {props.seconds ? 'the seconds you held it' : 'the reps you got'}.
      </p>
      {props.hints?.map((hint) => (
        <p key={hint} className="small no-margin">
          {hint}
        </p>
      ))}
      <div className="rep-grid">
        {stepsTo(0, max, props.seconds === true).map((reps) => {
          const inTarget = reps >= props.low && reps <= (props.high ?? Infinity)
          return (
            <button
              key={reps}
              type="button"
              className={inTarget ? 'rep rep-target' : 'rep'}
              onClick={() => props.onPick(reps)}
            >
              {reps}
            </button>
          )
        })}
      </div>
    </Sheet>
  )
}
