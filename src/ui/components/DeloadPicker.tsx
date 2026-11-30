import { findExercise } from '../../data/exercises.ts'
import { DELOAD_STYLES, deloadDayOptions, deloadGroups, type DeloadChoice, type DeloadStyle } from '../../engine/deload.ts'
import type { Program } from '../../engine/program.ts'
import { ChoiceList, Segmented } from './forms.tsx'

/** A 5/3/1 deload's style and how many days to fit it into. */
export function DeloadPicker(props: { program: Program; value: DeloadChoice; onChange: (value: DeloadChoice) => void }) {
  const days = deloadDayOptions(props.program)
  return (
    <div className="stack deload-picker">
      <ChoiceList<DeloadStyle>
        label="Deload style"
        value={props.value.style}
        onChange={(style) => props.onChange({ ...props.value, style })}
        options={DELOAD_STYLES.map((s) => ({ value: s.id, title: s.name, description: s.summary }))}
      />
      {days.length > 1 && (
        <>
          <span className="label">Days this week</span>
          <Segmented
            label="Days this week"
            value={String(props.value.days)}
            onChange={(n) => props.onChange({ ...props.value, days: Number(n) })}
            options={days.map((n) => ({ value: String(n), label: `${n} days` }))}
          />
          <p className="muted small no-margin">{daysText(props.program, props.value.days)}</p>
        </>
      )}
    </div>
  )
}

/** "Bench + Squat · OHP + Deadlift": what each day of the week will be. */
function daysText(program: Program, count: number): string {
  const lift = (id: string | undefined) => (id ? (findExercise(id)?.short ?? findExercise(id)?.name ?? id) : '?')
  return deloadGroups(program.days, count)
    .map((group) => group.map((d) => lift(d.mains[0]?.exerciseId)).join(' + '))
    .join(' · ')
}
