import type { ChartPoint } from './LineChart.tsx'

const W = 140
const H = 48
const PAD = 5

/**
 * A lift's e1RM over its TM, small enough for four to a screen. There's
 * nothing to tap here: the tile it sits in opens the full chart.
 */
export function MiniChart(props: { label: string; e1rm: ChartPoint[]; tm: ChartPoint[]; from: number; to: number }) {
  const inRange = (p: ChartPoint) => p.x >= props.from && p.x <= props.to
  const line = props.e1rm.filter(inRange)
  // A TM holds until it's changed, so the one from before the range still counts.
  const before = props.tm.filter((p) => p.x < props.from).at(-1)
  const steps = [...(before ? [{ ...before, x: props.from }] : []), ...props.tm.filter(inRange)]
  const all = [...line, ...steps]
  if (all.length === 0) return <svg viewBox={`0 0 ${W} ${H}`} className="mini-chart" aria-hidden="true" />

  const x0 = Number.isFinite(props.from) ? props.from : Math.min(...all.map((p) => p.x))
  const x1 = Math.max(props.to, x0 + 1)
  const y0 = Math.min(...all.map((p) => p.y))
  const y1 = Math.max(...all.map((p) => p.y), y0 + 1)
  const sx = (x: number) => PAD + ((x - x0) / (x1 - x0)) * (W - 2 * PAD)
  const sy = (y: number) => H - PAD - ((y - y0) / (y1 - y0)) * (H - 2 * PAD)
  const tm = steps.map((p, i) => (i ? `H${sx(p.x)}V${sy(p.y)}` : `M${sx(p.x)},${sy(p.y)}`)).join('')
  const last = line.at(-1)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mini-chart" role="img" aria-label={props.label}>
      {tm && <path d={`${tm}H${sx(x1)}`} stroke="var(--chart-2)" className="chart-line" fill="none" />}
      {line.length > 1 && (
        <path
          d={line.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x)},${sy(p.y)}`).join('')}
          stroke="var(--chart-1)"
          className="chart-line"
          fill="none"
        />
      )}
      {last && <circle cx={sx(last.x)} cy={sy(last.y)} r={4} fill="var(--chart-1)" className="chart-dot" />}
    </svg>
  )
}
