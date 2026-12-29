import { useId } from 'react'
import type { FollowNumber } from '../../engine/follow.ts'
import { e1rm } from '../../engine/records.ts'
import { tmFromOneRepMax } from '../../engine/weights.ts'
import { formatDate, listed } from '../format.ts'
import { parseLb } from './forms.tsx'

/** What's been typed for one lift: another weight to go by, or a set they know. */
export interface Typed {
  lb?: string
  weight?: string
  reps?: string
}

function numberOf(n: FollowNumber, typed: Typed | undefined): number | undefined {
  if (n.lb !== undefined) return typed?.lb === undefined ? n.lb : parseLb(typed.lb)
  const [weight, reps] = [parseLb(typed?.weight ?? ''), parseLb(typed?.reps ?? '')]
  const max = weight !== undefined && reps !== undefined && Number.isInteger(reps) ? e1rm(weight, reps) : undefined
  // A very light set can round down to nothing.
  return max === undefined ? undefined : tmFromOneRepMax(max) || undefined
}

/** What every lift goes by. Undefined until each has something. */
export function numbersOf(numbers: ReadonlyArray<FollowNumber>, typed: Readonly<Record<string, Typed>>): Record<string, number> | undefined {
  const out: Record<string, number> = {}
  for (const n of numbers) {
    const lb = numberOf(n, typed[n.exerciseId])
    if (lb === undefined) return undefined
    out[n.exerciseId] = lb
  }
  return out
}

function sourceText(n: FollowNumber): string {
  const source = n.from ? `from ${n.from.weight} × ${n.from.reps} on ${formatDate(n.from.at)}` : 'from your TM'
  return n.lighter ? `${source}, less ${n.lighter.pct}% for ${n.lighter.weeks} weeks off` : source
}

/** What the weights of someone else's day are worked out from, lift by lift, before it starts. */
export function FollowWeights(props: {
  numbers: ReadonlyArray<FollowNumber>
  typed: Readonly<Record<string, Typed>>
  onType: (exerciseId: string, typed: Typed) => void
  nameOf: (exerciseId: string) => string
}) {
  if (props.numbers.length === 0) return null
  return (
    <div className="follow-weights">
      <span className="label">What your weights go by</span>
      <p className="muted small no-margin">About 90% of the most you could lift once, like a TM. Changing one is only for today.</p>
      {props.numbers.map((n) => (
        <Line key={n.exerciseId} n={n} {...props} />
      ))}
    </div>
  )
}

function Line({ n, typed, onType, nameOf }: { n: FollowNumber } & Omit<Parameters<typeof FollowWeights>[0], 'numbers'>) {
  const id = useId()
  const name = nameOf(n.exerciseId)
  const mine = typed[n.exerciseId] ?? {}
  // A T2 often goes by another lift's TM.
  const others = n.lifts.filter((l) => l !== n.exerciseId).map(nameOf)
  const usedFor = others.length === 0 ? '' : ` · ${n.lifts.length > others.length ? 'also ' : ''}for ${listed(others)}`
  const input = (field: keyof Typed, label: string, value: string, placeholder: string) => (
    <input
      id={field === 'reps' ? undefined : id}
      aria-label={label}
      className="input input-number"
      inputMode={field === 'reps' ? 'numeric' : 'decimal'}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onType(n.exerciseId, { ...mine, [field]: e.target.value.replace(field === 'reps' ? /[^0-9]/g : /[^0-9.]/g, '') })}
    />
  )
  const lb = numberOf(n, mine)
  return (
    <div className="follow-weight">
      <label htmlFor={id} className="grow stack">
        <span>{name}</span>
        <span className="muted small">
          {n.lb !== undefined
            ? `${mine.lb === undefined || lb === n.lb ? sourceText(n) : 'changed for today'}${usedFor}`
            : `${lb === undefined ? 'a set you know, 1 to 10 reps' : `goes by ${lb}`}${usedFor}`}
        </span>
      </label>
      {n.lb !== undefined ? (
        input('lb', `${name}, lb`, mine.lb ?? String(n.lb), 'lb')
      ) : (
        <span className="follow-set">
          {input('weight', `${name}, weight`, mine.weight ?? '', 'lb')}
          <span aria-hidden="true">×</span>
          {input('reps', `${name}, reps`, mine.reps ?? '', 'reps')}
        </span>
      )}
    </div>
  )
}
