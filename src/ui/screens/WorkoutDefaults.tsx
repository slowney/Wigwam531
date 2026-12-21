import { loadDefaults, resetDefaults, saveRestTimes, saveWarmups } from '../../db/defaults.ts'
import { loadGym } from '../../db/gyms.ts'
import { MAX_WARMUP_STEPS, type RestTimes, type WarmupPlan } from '../../engine/defaults.ts'
import { warmupSets } from '../../engine/plan.ts'
import { BackLink, ConfirmButton, Stepper } from '../components/forms.tsx'
import { restText } from '../format.ts'
import { useLive } from '../hooks.ts'

const RESTS: ReadonlyArray<{ key: keyof RestTimes; label: string; hint: string }> = [
  { key: 'heavy', label: 'Heavy main lift sets', hint: '1–3 reps at 80% of the TM or more' },
  { key: 'main', label: 'Other main lift sets', hint: 'Everything lighter or longer' },
  { key: 'accessory', label: 'Accessories', hint: 'After each round, in a superset' },
]

// A made-up lift, to show what the steps come out as.
const EXAMPLE = { tm: 200, first: 150 }

/** Rest times and warm-ups for everyone on this phone. */
export function WorkoutDefaults() {
  const data = useLive(async () => ({ ...(await loadDefaults()), gym: await loadGym() }), [])
  if (!data) return null
  const { rest, warmups, gym } = data
  const example = warmupSets(EXAMPLE.tm, EXAMPLE.first, gym.bars.barbell, undefined, warmups)
  const last = warmups.steps.at(-1)
  const change = (i: number, to: Partial<WarmupPlan['steps'][number]>) =>
    void saveWarmups((w) => ({ ...w, steps: w.steps.map((s, j) => (j === i ? { ...s, ...to } : s)) }))

  return (
    <>
      <BackLink to="/settings" label="Settings" />
      <h1>Rest and warm-ups</h1>
      <p className="muted">For everyone on this phone. A change counts from the next set logged.</p>

      <section className="card">
        <h2>Rest after a set</h2>
        {RESTS.map((r) => (
          <div key={r.key} className="tm-line">
            <span className="grow stack">
              <span>{r.label}</span>
              <span className="muted small">{r.hint}</span>
            </span>
            <Stepper
              bare
              label={r.label}
              value={rest[r.key]}
              max={600}
              step={15}
              format={restText}
              onChange={(seconds) => void saveRestTimes({ [r.key]: seconds })}
            />
          </div>
        ))}
        <div className="actions">
          <ConfirmButton small label="Back to the usual" confirmLabel="Tap again to reset" onConfirm={() => void resetDefaults('restTimes')} />
        </div>
      </section>

      <section className="card">
        <h2>Warm-ups</h2>
        <p className="muted small">
          For lifts set to a full warm-up. A step as heavy as the first set is left out. With a {EXAMPLE.tm} lb TM and a first set of{' '}
          {EXAMPLE.first}: <strong className="num">{example.map((s) => `${s.weight} × ${s.reps}`).join(' · ') || 'none'}</strong>
        </p>
        <div className="tm-line">
          <span className="grow">Empty bar</span>
          <Stepper
            bare
            label="Empty bar reps"
            value={warmups.barReps}
            max={30}
            format={(n) => (n ? `× ${n}` : 'None')}
            onChange={(barReps) => void saveWarmups((w) => ({ ...w, barReps }))}
          />
        </div>
        {warmups.steps.map((s, i) => (
          // Steps climb and can't cross, so the place in the list says which is which.
          <div key={i} className="warm-step">
            <div className="row">
              <span className="grow">Step {i + 1}</span>
              <button
                type="button"
                className="btn btn-quiet btn-small"
                aria-label={`Remove step ${i + 1}`}
                onClick={() => void saveWarmups((w) => ({ ...w, steps: w.steps.filter((_, j) => j !== i) }))}
              >
                Remove
              </button>
            </div>
            <div className="steppers">
              <Stepper
                bare
                label={`Step ${i + 1}, percent of TM`}
                value={s.pct}
                min={(warmups.steps[i - 1]?.pct ?? 0) + 5}
                max={(warmups.steps[i + 1]?.pct ?? 95) - 5}
                step={5}
                format={(n) => `${n}%`}
                onChange={(pct) => change(i, { pct })}
              />
              <Stepper
                bare
                label={`Step ${i + 1}, reps`}
                value={s.reps}
                min={1}
                max={20}
                format={(n) => `× ${n}`}
                onChange={(reps) => change(i, { reps })}
              />
            </div>
          </div>
        ))}
        <div className="actions">
          <button
            type="button"
            className="btn btn-quiet btn-small"
            disabled={warmups.steps.length >= MAX_WARMUP_STEPS || (last?.pct ?? 0) >= 90}
            onClick={() =>
              void saveWarmups((w) => {
                const top = w.steps.at(-1)
                return { ...w, steps: [...w.steps, top ? { pct: Math.min(90, top.pct + 10), reps: top.reps } : { pct: 40, reps: 5 }] }
              })
            }
          >
            + Add a step
          </button>
          <ConfirmButton small label="Back to the usual" confirmLabel="Tap again to reset" onConfirm={() => void resetDefaults('warmups')} />
        </div>
      </section>
    </>
  )
}
