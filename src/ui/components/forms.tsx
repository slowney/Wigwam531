import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { MUSCLE_LABELS, MUSCLES, type Muscle } from '../../engine/types.ts'
import { useTapGuard } from '../hooks.ts'
import { Icon } from '../icons.tsx'

export const PROFILE_COLORS = [
  { value: '#f2a33a', name: 'Amber' },
  { value: '#3cc1b0', name: 'Teal' },
  { value: '#5b9cf5', name: 'Blue' },
  { value: '#a77bf3', name: 'Purple' },
  { value: '#ef6fa8', name: 'Pink' },
  { value: '#ef6b6b', name: 'Red' },
  { value: '#6fcf6a', name: 'Green' },
  { value: '#c9ccd1', name: 'Silver' },
] as const

/** A positive number of pounds, or undefined for blank or junk input. */
export function parseLb(text: string): number | undefined {
  const n = Number(text)
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : undefined
}

export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="back">
      ‹ {label}
    </Link>
  )
}

/** To wherever this was opened from. Opened by itself, say after a restart, it goes to `to`. */
export function Back({ to }: { to: string }) {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="back"
      onClick={() => {
        // The router keeps count of the screens before this one here.
        const before = (window.history.state as { idx?: number } | null)?.idx ?? 0
        void (before > 0 ? navigate(-1) : navigate(to, { replace: true }))
      }}
    >
      ‹ Back
    </button>
  )
}

/** Goes along to a workout's summary when it's shown for finishing it, not for looking back at it. */
export const JUST_FINISHED = 'finished'

export function TextInput(props: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** For what the keyboard should offer: an email address, a code. */
  input?: InputHTMLAttributes<HTMLInputElement>
}) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id} className="label">
        {props.label}
      </label>
      <input
        autoComplete="off"
        {...props.input}
        id={id}
        className="input"
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  )
}

export function WeightInput(props: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: ReactNode
}) {
  const id = useId()
  return (
    <div className="field field-inline">
      <label htmlFor={id} className="grow">
        {props.label}
      </label>
      {props.hint && <span className="hint">{props.hint}</span>}
      <input
        id={id}
        className="input input-number"
        // inputMode, not type="number": iOS shows the decimal pad and
        // nothing turns "185" into "185.0000001".
        inputMode="decimal"
        placeholder="lb"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value.replace(/[^0-9.]/g, ''))}
      />
    </div>
  )
}

export function Segmented<T extends string>(props: {
  label: string
  value: T
  onChange: (value: T) => void
  options: ReadonlyArray<{ value: T; label: string }>
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === props.value}
          className={o.value === props.value ? 'seg seg-on' : 'seg'}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Any number of choices, each on or off. */
export function ToggleChips<T extends string>(props: {
  label: string
  options: ReadonlyArray<{ value: T; label: string }>
  isOn: (value: T) => boolean
  onToggle: (value: T) => void
  disabled?: (value: T) => boolean
}) {
  return (
    <div className="chips" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={props.isOn(o.value)}
          disabled={props.disabled?.(o.value)}
          className={props.isOn(o.value) ? 'chip chip-on' : 'chip'}
          onClick={() => props.onToggle(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const MUSCLE_OPTIONS = MUSCLES.map((value) => ({ value, label: MUSCLE_LABELS[value] }))

export function MuscleChips({ value, onChange }: { value: Muscle[]; onChange: (muscles: Muscle[]) => void }) {
  return (
    <div className="custom-muscles">
      <ToggleChips
        label="Muscles"
        options={MUSCLE_OPTIONS}
        isOn={(m) => value.includes(m)}
        onToggle={(m) => onChange(value.includes(m) ? value.filter((x) => x !== m) : [...value, m])}
      />
    </div>
  )
}

export function ChoiceList<T extends string>(props: {
  label: string
  value: T
  onChange: (value: T) => void
  options: ReadonlyArray<{ value: T; title: string; description?: string }>
}) {
  return (
    <div className="choices" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === props.value}
          className={o.value === props.value ? 'choice choice-on' : 'choice'}
          onClick={() => props.onChange(o.value)}
        >
          <span className="choice-title">{o.title}</span>
          {o.description && <span className="choice-desc">{o.description}</span>}
        </button>
      ))}
    </div>
  )
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label="Color">
      {PROFILE_COLORS.map((c) => (
        <button
          key={c.value}
          type="button"
          role="radio"
          aria-checked={c.value === value}
          aria-label={c.name}
          className={c.value === value ? 'swatch swatch-on' : 'swatch'}
          style={{ background: c.value }}
          onClick={() => onChange(c.value)}
        />
      ))}
    </div>
  )
}

/**
 * Two taps instead of a dialog: the first arms it, the second does it.
 * Disarms itself after a few seconds so a stray tap later is harmless.
 */
function useTwoTaps(onConfirm: () => void): { armed: boolean; tap: () => void } {
  const [armed, setArmed] = useState(false)
  // One double tap must not both arm it and fire it.
  const isRealTap = useTapGuard(String(armed))
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return {
    armed,
    tap: () => {
      if (!armed) return setArmed(true)
      if (!isRealTap()) return
      setArmed(false)
      onConfirm()
    },
  }
}

export function ConfirmButton(props: {
  label: string
  confirmLabel: string
  onConfirm: () => void
  small?: boolean
  big?: boolean
  /** The thing to do next, in the colour that says so. */
  primary?: boolean
}) {
  const { armed, tap } = useTwoTaps(props.onConfirm)
  const look = armed ? ' btn-danger' : props.primary ? '' : ' btn-quiet'
  const size = props.small ? ' btn-small' : props.big ? ' btn-big' : ''
  return (
    <button type="button" className={`btn${look}${size}`} onClick={tap}>
      {armed ? props.confirmLabel : props.label}
    </button>
  )
}

/** One thing to do in a sheet of them. With `confirm`, it takes a second tap. */
export function MenuItem(props: { label: string; hint?: string; confirm?: string; onClick: () => void }) {
  const { armed, tap } = useTwoTaps(props.onClick)
  return (
    <button type="button" className={armed ? 'menu-item menu-item-armed' : 'menu-item'} onClick={props.confirm ? tap : props.onClick}>
      <span>{armed ? props.confirm : props.label}</span>
      {props.hint && <span className="muted small">{props.hint}</span>}
    </button>
  )
}

/** ↑ and ↓ for one row of a list whose order can change. */
export function MoveButtons(props: { label: string; first: boolean; last: boolean; onMove: (delta: -1 | 1) => void }) {
  return (
    <span className="move-buttons">
      <button
        type="button"
        className="btn btn-quiet step"
        aria-label={`Move ${props.label} up`}
        disabled={props.first}
        onClick={() => props.onMove(-1)}
      >
        <Icon name="up" />
      </button>
      <button
        type="button"
        className="btn btn-quiet step"
        aria-label={`Move ${props.label} down`}
        disabled={props.last}
        onClick={() => props.onMove(1)}
      >
        <Icon name="down" />
      </button>
    </span>
  )
}

/** A small number nudged up and down: no keyboard, nothing to mistype. */
export function Stepper(props: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  format?: (value: number) => string
  /** Leaves the label to whatever is beside it; it's still read out. */
  bare?: boolean
}) {
  const { value, min = 0, max = Infinity, step = 1 } = props
  return (
    <div className="count">
      {!props.bare && <span className="label">{props.label}</span>}
      <div className="tm-stepper">
        <button
          type="button"
          className="btn btn-quiet step"
          aria-label={`${props.label}: less`}
          disabled={value <= min}
          onClick={() => props.onChange(Math.max(min, value - step))}
        >
          −
        </button>
        <output className="tm-value">{props.format ? props.format(value) : value}</output>
        <button
          type="button"
          className="btn btn-quiet step"
          aria-label={`${props.label}: more`}
          disabled={value >= max}
          onClick={() => props.onChange(Math.min(max, value + step))}
        >
          +
        </button>
      </div>
    </div>
  )
}
