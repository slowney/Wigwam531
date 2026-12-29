import type { Range } from '../../engine/metrics.ts'
import { Segmented } from '../components/forms.tsx'

const RANGES = (['3M', '6M', '1Y', 'All'] as const).map((value) => ({ value, label: value }))

/** How far back a screen's charts go. */
export function RangePicker(props: { value: Range; onChange: (range: Range) => void }) {
  return <Segmented label="Range" value={props.value} onChange={props.onChange} options={RANGES} />
}
