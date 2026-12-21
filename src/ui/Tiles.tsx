import type { ReactNode } from 'react'
import { percentText } from './format.ts'

/** A row of stat tiles: a big number, what it is, and how it moved. */
export function Tiles({ children }: { children: ReactNode }) {
  return <div className="tiles">{children}</div>
}

/** `change` is a fraction of what it was: 0.06 for 6% more, coloured by which way it went. */
export function Tile(props: { value: ReactNode; label: string; change?: { by: number; since: string } }) {
  const pct = props.change && Math.round(props.change.by * 100)
  const trend = !pct ? '' : pct > 0 ? ' tile-up' : ' tile-down'
  return (
    <div className="tile">
      <span className="tile-value">{props.value}</span>
      <span className="tile-label">{props.label}</span>
      {props.change && (
        <span className={`tile-change${trend}`}>
          {pct ? percentText(props.change.by) : 'Same as'} {pct ? `on ${props.change.since}` : props.change.since}
        </span>
      )}
    </div>
  )
}
