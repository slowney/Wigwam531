import { useState } from 'react'
import { useNavigate } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { RATING_PRESETS, type RatingPresetId } from '../../data/ratingPresets.ts'
import { findScheme } from '../../data/schemes.ts'
import type { TemplateRow } from '../../db/db.ts'
import { setUpPhone } from '../../db/owner.ts'
import type { ProgramChoice } from '../../db/profiles.ts'
import { loadTemplates } from '../../db/programs.ts'
import { DEFAULT_CONDITIONING } from '../../engine/conditioning.ts'
import { requiredTms } from '../../engine/program.ts'
import { MAX_DAYS } from '../../engine/programEdit.ts'
import { tmFromOneRepMax } from '../../engine/weights.ts'
import { KindChips } from '../components/Conditioning.tsx'
import {
  BackLink,
  ChoiceList,
  ColorPicker,
  PROFILE_COLORS,
  Segmented,
  Stepper,
  TextInput,
  WeightInput,
  parseLb,
} from '../components/forms.tsx'
import { optionProgram, programOptions } from '../programChoices.ts'
import { useLive } from '../hooks.ts'

/** First run: a name, a program and some maxes, and the phone is theirs. */
export function ProfileCreate() {
  const navigate = useNavigate()
  const templates = useLive(() => loadTemplates(), [])
  if (!templates) return null
  return (
    <CreateForm
      templates={templates}
      // A program built from scratch has nothing in it yet, so that's where they go next.
      onCreated={(blank) => navigate(blank ? '/profile/program' : '/', { replace: true })}
    />
  )
}

function choiceOf(value: string, days: number): ProgramChoice {
  const [kind = '', id = ''] = value.split(':')
  if (kind === 'template') return { kind: 'template', templateId: id }
  if (kind === 'blank') return { kind: 'blank', days }
  return { kind: 'preset', presetId: id }
}

function CreateForm(props: { templates: TemplateRow[]; onCreated: (blank: boolean) => void }) {
  const { templates } = props

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(PROFILE_COLORS[0].value)
  const [choice, setChoice] = useState('preset:nsuns-4day-row')
  const [days, setDays] = useState(4)
  // Most people know their maxes, not a TM: entering a 1RM as a TM was the setup mistake.
  const [mode, setMode] = useState<'tm' | 'oneRepMax'>('oneRepMax')
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [ratingPreset, setRatingPreset] = useState<RatingPresetId>('blank')
  const [conditioning, setConditioning] = useState(DEFAULT_CONDITIONING.kinds)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)

  const program = choiceOf(choice, days)
  const chosen = optionProgram(choice, templates)
  const lifts = chosen ? requiredTms(chosen, findScheme) : []

  const tmFor = (id: string) => {
    const value = parseLb(inputs[id] ?? '')
    if (value === undefined) return undefined
    return mode === 'oneRepMax' ? tmFromOneRepMax(value) : value
  }

  async function save() {
    setError(undefined)
    setSaving(true)
    try {
      const tms: Record<string, number> = {}
      for (const id of lifts) {
        const tm = tmFor(id)
        if (tm !== undefined) tms[id] = tm
      }
      await setUpPhone({ name, color, program, tms, ratingPreset, conditioning })
      props.onCreated(program.kind === 'blank')
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  return (
    <>
      <BackLink to="/" label="Back" />
      <h1>Set up</h1>

      <section className="card">
        <TextInput label="Name" value={name} onChange={setName} placeholder="First name" />
        <div className="field">
          <span className="label">Color</span>
          <ColorPicker value={color} onChange={setColor} />
        </div>
      </section>

      <section className="card">
        <h2>Program</h2>
        <ChoiceList
          label="Program"
          value={choice}
          onChange={setChoice}
          options={programOptions(templates)}
        />
        {program.kind === 'blank' && (
          <div className="counts counts-spaced">
            <Stepper label="Days" value={days} min={1} max={MAX_DAYS} onChange={setDays} />
          </div>
        )}
      </section>

      {program.kind === 'blank' ? (
        <section className="card">
          <h2>Training maxes</h2>
          <p className="muted small no-margin">
            The program editor opens next to add lifts. TMs for them go on Profile once the lifts are in.
          </p>
        </section>
      ) : (
        <section className="card">
          <h2>Training maxes</h2>
          <Segmented
            label="Enter as"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'oneRepMax', label: 'My 1RMs' },
              { value: 'tm', label: 'TMs' },
            ]}
          />
          {lifts.map((id) => {
            const tm = tmFor(id)
            return (
              <WeightInput
                key={id}
                label={findExercise(id)?.name ?? id}
                value={inputs[id] ?? ''}
                onChange={(value) => setInputs({ ...inputs, [id]: value })}
                hint={mode === 'oneRepMax' && tm !== undefined ? `TM ${tm}` : undefined}
              />
            )
          })}
          <p className="muted small">
            {mode === 'tm'
              ? 'Training maxes from the nSuns app or a spreadsheet, used as they are.'
              : 'The heaviest single you can do, or a recent best. Each TM is set at 90% of it.'}{' '}
            Anything left blank can be added later.
          </p>
        </section>
      )}

      <section className="card">
        <h2>Conditioning</h2>
        <KindChips value={conditioning} onChange={setConditioning} />
        <p className="muted small">
          What you'd do for cardio. Each week plans {DEFAULT_CONDITIONING.easy} easy sessions and {DEFAULT_CONDITIONING.hard} hard
          one around your lifting, all optional. Pick none to leave it out. Profile can change it later.
        </p>
      </section>

      <section className="card">
        <h2>Exercise ratings</h2>
        <ChoiceList
          label="Exercise ratings"
          value={ratingPreset}
          onChange={setRatingPreset}
          options={RATING_PRESETS.map((r) => ({ value: r.id, title: r.name, description: r.description }))}
        />
      </section>

      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-big" disabled={saving} onClick={() => void save()}>
        Start training
      </button>
    </>
  )
}
