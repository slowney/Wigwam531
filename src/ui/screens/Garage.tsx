import { useState } from 'react'
import { loadGym, resetGym, setEquipment, setPlates, updateGym } from '../../db/gyms.ts'
import { EQUIPMENT_LABELS, type Equipment, type Gym } from '../../engine/types.ts'
import { maxLoad, rangeOf, weightRange } from '../../engine/weights.ts'
import { BackLink, ConfirmButton, Segmented, Stepper } from '../components/forms.tsx'
import { useLive } from '../hooks.ts'

const PLATES = [55, 45, 35, 25, 15, 10, 5, 2.5, 1.25]
const EQUIPMENT = Object.keys(EQUIPMENT_LABELS) as Equipment[]
const STEPS = ['2.5', '5', '10'] as const

const BARS: ReadonlyArray<{ key: keyof Gym['bars']; item: Equipment; label: string }> = [
  { key: 'barbell', item: 'barbell', label: 'Barbell' },
  { key: 'trapBar', item: 'trapBar', label: 'Trap bar' },
  { key: 'ezBar', item: 'ezBar', label: 'EZ bar' },
]

/** What the garage has. Every prescribed weight, plate breakdown and suggestion works from this. */
export function Garage() {
  const gym = useLive(() => loadGym(), [])
  const [error, setError] = useState<string>()
  if (!gym) return null
  const has = (item: Equipment) => gym.equipment.includes(item)
  const save = (work: Promise<void>) => {
    setError(undefined)
    work.catch((e: unknown) => setError((e as Error).message))
  }

  return (
    <>
      <BackLink to="/settings" label="Settings" />
      <h1>Garage equipment</h1>
      <p className="muted">Changes apply straight away. Sets already logged stay as they are.</p>
      {error && <p className="error">{error}</p>}

      <section className="card">
        <h2>Pairs of plates</h2>
        <div className="steppers">
          {PLATES.map((weight) => (
            <Stepper
              key={weight}
              label={`${weight} lb`}
              value={gym.plates.find((p) => p.weight === weight)?.pairs ?? 0}
              max={8}
              onChange={(pairs) => save(setPlates(weight, pairs))}
            />
          ))}
        </div>
        <p className="muted small no-margin">
          The most the barbell can hold: <strong>{maxLoad(gym.bars.barbell, gym.plates)} lb</strong>.
        </p>
      </section>

      <section className="card">
        <h2>Empty bars</h2>
        <div className="steppers">
          {BARS.filter((b) => has(b.item)).map((b) => (
            <Stepper
              key={b.key}
              label={`${b.label}, lb`}
              value={gym.bars[b.key] ?? gym.bars.barbell}
              min={5}
              max={100}
              step={5}
              onChange={(lb) => save(updateGym((g) => ({ bars: { ...g.bars, [b.key]: lb } })))}
            />
          ))}
        </div>
      </section>

      {has('dumbbells') && (
        <WeightsCard title="Dumbbells" list={gym.dumbbells} onChange={(dumbbells) => save(updateGym(() => ({ dumbbells })))} />
      )}
      {has('kettlebell') && (
        <WeightsCard title="Kettlebells" list={gym.kettlebells} onChange={(kettlebells) => save(updateGym(() => ({ kettlebells })))} />
      )}
      {has('cable') && (
        <section className="card">
          <h2>Cable stack</h2>
          <Stepper
            label="Goes up by, lb"
            value={gym.cableStep}
            min={2.5}
            max={20}
            step={2.5}
            onChange={(cableStep) => save(updateGym(() => ({ cableStep })))}
          />
        </section>
      )}

      <section className="card">
        <h2>What's there</h2>
        <p className="muted small">Accessories that need something switched off here aren't suggested.</p>
        <div className="chips">
          {EQUIPMENT.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={has(item)}
              className={has(item) ? 'chip chip-on' : 'chip'}
              onClick={() => save(setEquipment(item, !has(item)))}
            >
              {EQUIPMENT_LABELS[item]}
            </button>
          ))}
        </div>
      </section>

      <ConfirmButton label="Back to the original list" confirmLabel="Tap again to put it back" onConfirm={() => save(resetGym())} />
    </>
  )
}

/** A rack of dumbbells or an adjustable kettlebell: the lightest, the heaviest, and the steps between. */
function WeightsCard(props: { title: string; list: number[]; onChange: (list: number[]) => void }) {
  const { from, to, step } = rangeOf(props.list)
  const set = (change: Partial<{ from: number; to: number; step: number }>) => {
    const next = { from, to, step, ...change }
    props.onChange(weightRange(next.from, next.to, next.step))
  }
  return (
    <section className="card">
      <h2>{props.title}</h2>
      <div className="steppers">
        {/* Never less than a step, or 5, 10, 15 would turn into 2.5, 7.5, 12.5. */}
        <Stepper label="Lightest, lb" value={from} min={Math.min(from, step)} max={to} step={step} onChange={(n) => set({ from: n })} />
        <Stepper label="Heaviest, lb" value={to} min={from} max={200} step={step} onChange={(n) => set({ to: n })} />
      </div>
      <span className="label">Steps between, lb</span>
      <Segmented
        label={`${props.title}: steps between`}
        value={(STEPS.find((s) => Number(s) === step) ?? '') as (typeof STEPS)[number]}
        onChange={(s) => set({ step: Number(s) })}
        options={STEPS.map((s) => ({ value: s, label: s }))}
      />
    </section>
  )
}
