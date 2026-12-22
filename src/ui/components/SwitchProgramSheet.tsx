import { useState } from 'react'
import { newId } from '../../db/db.ts'
import { applyProgram, loadTemplates } from '../../db/programs.ts'
import { blankProgram, MAX_DAYS } from '../../engine/programEdit.ts'
import { optionProgram, programOptions } from '../programChoices.ts'
import { ChoiceList, Stepper } from './forms.tsx'
import { Sheet } from './Sheet.tsx'
import { useLive } from '../hooks.ts'

/** A different program: a preset, one of My programs, or empty days to build on. */
export function SwitchProgramSheet(props: {
  profileId: string
  profileName: string
  /** What else it changes: who follows along, or that they stop following. */
  note?: string
  onClose: () => void
}) {
  const templates = useLive(() => loadTemplates(), [])
  const [choice, setChoice] = useState<string>()
  const [days, setDays] = useState(4)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  if (!templates) return null

  async function apply() {
    if (!choice) return
    setError(undefined)
    setSaving(true)
    try {
      if (choice === 'blank') {
        const name = `${props.profileName}'s program`
        await applyProgram(props.profileId, blankProgram(name, days, newId), name)
      } else {
        const source = optionProgram(choice, templates!)
        if (!source) throw new Error('That program is no longer there.')
        await applyProgram(props.profileId, source)
      }
      props.onClose()
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  return (
    <Sheet title="Switch program" onClose={props.onClose}>
      <p className="muted small">
        This week carries on: days already done stay done, and the new program's days start as to do. TMs and history
        stay as they are.
      </p>
      {props.note && <p className="small">{props.note}</p>}
      <ChoiceList label="Program" value={choice ?? ''} onChange={setChoice} options={programOptions(templates)} />
      {choice === 'blank' && (
        <div className="counts counts-spaced">
          <Stepper label="Days" value={days} min={1} max={MAX_DAYS} onChange={setDays} />
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" className="btn grow" disabled={!choice || saving} onClick={() => void apply()}>
          Switch
        </button>
      </div>
    </Sheet>
  )
}
