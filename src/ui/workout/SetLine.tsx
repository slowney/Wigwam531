import type { CSSProperties, ReactNode } from 'react'
import type { SetRow } from '../../db/db.ts'
import type { PlannedSet } from '../../engine/plan.ts'
import type { PrKind } from '../../engine/session.ts'
import type { Exercise } from '../../engine/types.ts'
import { Icon } from '../icons.tsx'
import { NEXT_SET_ID } from './keepInPlace.ts'
import { PR_LABEL, targetText, weightText } from './text.ts'

// Past this, a row of rep buttons stops being quicker than the rep picker.
const MAX_QUICK_REPS = 10

export function SetLine(props: {
  number: number
  planned: PlannedSet
  logged?: SetRow
  /** Ready to log: shows the log buttons. */
  current: boolean
  /** The person's next set overall, picked out more strongly. */
  next: boolean
  weight?: number
  /** What to put on the bar, for the set that's up. */
  plates?: string
  /** Worth knowing before it's lifted: reps for a PR, last cycle's set. */
  hints?: string[]
  exercise?: Exercise
  pr?: PrKind
  onQuick: (reps?: number) => void
  onReps: () => void
  /** Fewer reps than the target: a failed set. */
  onMissed: () => void
  /** Puts a set skipped today back. */
  onUnskip: () => void
  /** Takes a logged set back. Offered on the last one only. */
  onUndo?: () => void
  /** One step lighter or heavier before logging (rep-range work). */
  nudge?: { down?: number; up?: number; set: (weight: number) => void }
  onEdit: () => void
}) {
  const { planned, logged, exercise } = props
  const flags = (
    <>
      {planned.progression && <span className="badge badge-star">1+</span>}
      {planned.tmTest && <span className="badge">test</span>}
      {/* Only news before it's done. */}
      {!logged && planned.maxOut === 'attempt' && <span className="badge badge-star">attempt</span>}
      {!logged && planned.unloadable && <span className="badge badge-warn">over plate limit</span>}
    </>
  )

  if (logged) {
    const short = !planned.amrap && logged.reps < planned.reps
    const line = (
      <button
        type="button"
        className={`set set-done${short ? ' set-short' : ''}${Date.now() - logged.at < 2500 ? ' set-fresh' : ''}`}
        onClick={props.onEdit}
      >
        <span className="set-num set-check">
          <Icon name="check" size="0.9em" />
        </span>
        <span className="grow">
          <strong className="nowrap">
            {weightText(logged.weight, exercise)} × {logged.reps}
            {exercise?.unit === 'seconds' ? ' s' : ''}
          </strong>
          {logged.rpe !== undefined && <span className="muted"> @{logged.rpe}</span>}
          {logged.note && <span className="muted"> ✎</span>}
          {short && (
            <span className="small warn-text">
              {planned.maxOut === 'attempt' ? ' missed' : ` of ${targetText(planned, exercise)}`}
            </span>
          )}
        </span>
        {flags}
        {props.pr && (
          <span className="badge badge-pr">
            <Icon name="star" size="1em" /> {PR_LABEL[props.pr]}
          </span>
        )}
      </button>
    )
    if (!props.onUndo) return line
    return (
      <div className="set-undo">
        {line}
        <button type="button" className="undo-btn" onClick={props.onUndo}>
          Undo
        </button>
      </div>
    )
  }

  if (planned.skipped) {
    return (
      <button type="button" className="set set-skipped" onClick={props.onUnskip}>
        <span className="set-num">–</span>
        <span className="grow">
          {weightText(props.weight, exercise)} × {targetText(planned, exercise)}
          <span className="small"> · skipped today</span>
        </span>
        <span className="small">Undo</span>
      </button>
    )
  }

  const target = `${weightText(props.weight, exercise)} × ${targetText(planned, exercise)}`
  if (!props.current) {
    return (
      <button type="button" className="set set-pending" onClick={props.onEdit}>
        <span className="set-num">{props.number}</span>
        <span className="grow">{target}</span>
        {flags}
      </button>
    )
  }

  // Rep ranges get a button per rep count, one tap to log; timed holds don't.
  const quick =
    planned.repsMax !== undefined && exercise?.unit !== 'seconds'
      ? Array.from({ length: planned.repsMax - planned.reps + 1 }, (_, i) => planned.reps + i)
      : undefined
  const nudge = props.nudge && (
    <span className="nudge">
      <NudgeButton sign="−" name="Lighter" to={props.nudge.down} set={props.nudge.set} />
      <NudgeButton sign="+" name="Heavier" to={props.nudge.up} set={props.nudge.set} />
    </span>
  )
  let controls: ReactNode
  // Rep buttons too many to share the line with the set go on a line of their own.
  let below: ReactNode
  if (props.weight === undefined) {
    controls = (
      <button type="button" className="btn btn-small" onClick={props.onEdit}>
        Pick weight
      </button>
    )
  } else if (planned.amrap || (quick && quick.length > MAX_QUICK_REPS)) {
    controls = (
      <button type="button" className="btn log-btn" onClick={props.onReps}>
        Reps
      </button>
    )
  } else if (quick) {
    // One row of them, or two even ones for a long range.
    const columns = quick.length > 5 ? Math.ceil(quick.length / 2) : quick.length
    const buttons = (
      <span className="quick-reps" style={{ '--columns': columns } as CSSProperties}>
        {quick.map((reps) => (
          <button key={reps} type="button" className="btn quick-rep" onClick={() => props.onQuick(reps)}>
            {reps}
          </button>
        ))}
      </span>
    )
    // The weight's − / + take the line beside the set; reps go beneath.
    if (nudge || quick.length > 3) below = buttons
    controls = nudge ?? (below ? undefined : buttons)
  } else {
    // A missed 1RM attempt is just missed: no reps to pick.
    const attempt = planned.maxOut === 'attempt'
    controls = (
      <>
        {/* − / + and Missed / ✓ share the line under the weight, each its own share of it. */}
        {nudge}
        {exercise?.unit !== 'seconds' && (
          <button
            type="button"
            className="btn btn-quiet miss-btn"
            onClick={attempt ? () => props.onQuick(0) : props.onMissed}
          >
            Missed
          </button>
        )}
        <button type="button" className="btn log-btn" aria-label="Log set as planned" onClick={() => props.onQuick()}>
          ✓
        </button>
      </>
    )
  }

  return (
    <div
      id={props.next ? NEXT_SET_ID : undefined}
      className={`set set-current${props.next ? '' : ' set-ready'}${below ? ' set-wide' : ''}${nudge ? ' set-nudged' : ''}`}
    >
      <button type="button" className="set-main" onClick={props.onEdit}>
        <span className="grow stack">
          <span>{target}</span>
          {props.plates && <span className="plates">{props.plates}</span>}
          {props.hints?.map((hint) => (
            <span key={hint} className="set-hint">
              {hint}
            </span>
          ))}
        </span>
        {flags}
      </button>
      {controls}
      {below}
    </div>
  )
}

function NudgeButton(props: { sign: string; name: string; to?: number; set: (weight: number) => void }) {
  const { to } = props
  return (
    <button
      type="button"
      className="btn btn-quiet nudge-btn"
      aria-label={to !== undefined ? `${props.name}: ${to}` : `Nothing ${props.name.toLowerCase()}`}
      disabled={to === undefined}
      onClick={() => to !== undefined && props.set(to)}
    >
      {props.sign}
    </button>
  )
}
