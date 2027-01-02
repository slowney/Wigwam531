// Dev build only: every token and component on one page, to review the
// look in the phone-size preview before it reaches a real screen.
import { findExercise } from '../../data/exercises.ts'
import type { PlannedSet } from '../../engine/plan.ts'
import { Icon, type IconName } from '../icons.tsx'
import { Wordmark } from '../Mark.tsx'
import { Tile, Tiles } from '../Tiles.tsx'
import { ConfirmButton, Segmented, Stepper } from '../components/forms.tsx'
import { SetLine } from '../workout/SetLine.tsx'

const COLORS = ['--bg', '--surface', '--surface-2', '--surface-3', '--border', '--text', '--text-2', '--muted', '--accent', '--warning', '--ok', '--danger']
const SIZES = ['--fs-caption', '--fs-subhead', '--fs-body', '--fs-title', '--fs-large', '--fs-display']
const ICONS: IconName[] = ['home', 'chart', 'person', 'people', 'settings', 'check', 'swap', 'star', 'warning', 'up', 'down', 'barbell']

const planned = (reps: number, more: Partial<PlannedSet> = {}): PlannedSet => ({ reps, amrap: false, progression: false, tmTest: false, ...more })

// The next set in every shape its buttons take. Which line each lands on
// depends on how long the weight is, so look at all of them after a change.
const NEXT_SETS: Array<{ exerciseId: string; weight: number; planned: PlannedSet; plates?: string; nudge?: boolean }> = [
  { exerciseId: 'bench-press', weight: 185, planned: planned(5), plates: '45 + 25 a side' },
  { exerciseId: 'bench-press', weight: 205, planned: planned(1, { amrap: true, progression: true }) },
  { exerciseId: 'incline-bench-press', weight: 135, planned: planned(6, { repsMax: 8 }) },
  { exerciseId: 'db-row', weight: 40, planned: planned(8, { repsMax: 12 }), nudge: true },
  { exerciseId: 'cable-lateral-raise', weight: 35, planned: planned(15, { repsMax: 20 }), nudge: true },
  { exerciseId: 'seated-cable-row', weight: 102.5, planned: planned(12, { repsMax: 15 }), nudge: true },
  { exerciseId: 'hammer-curl', weight: 25, planned: planned(10), nudge: true },
  { exerciseId: 'bench-press', weight: 235, planned: planned(1, { maxOut: 'attempt' }), nudge: true },
  { exerciseId: 'plank', weight: 0, planned: planned(30, { repsMax: 60 }), nudge: true },
]
const nothing = () => {}

export function StyleGuide() {
  return (
    <>
      <Wordmark />
      <section className="card">
        <h2>Colour roles</h2>
        <div className="swatch-row">
          {COLORS.map((c) => (
            <div key={c} className="stack">
              <span className="swatch-tile" style={{ background: `var(${c})` }} />
              <span className="small muted">{c}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="card">
        <h2>Type</h2>
        {SIZES.map((v) => (
          <p key={v} className="no-margin" style={{ fontSize: `var(${v})` }}>
            {v.replace('--fs-', '')} <span className="num">225 × 5</span>
          </p>
        ))}
      </section>
      <section className="card">
        <h2>Icons</h2>
        <div className="icon-row">
          {ICONS.map((i) => (
            <Icon key={i} name={i} label={i} />
          ))}
        </div>
      </section>
      <section className="card">
        <h2>Buttons</h2>
        <div className="actions no-top">
          <button type="button" className="btn">
            Primary
          </button>
          <button type="button" className="btn btn-quiet">
            Quiet
          </button>
          <button type="button" className="btn btn-small">
            Small
          </button>
          <ConfirmButton label="Delete" confirmLabel="Tap again" onConfirm={() => {}} />
        </div>
        <button type="button" className="btn btn-big">
          <Icon name="barbell" size="1.5rem" />
          Start workout
        </button>
      </section>
      <section className="card">
        <h2>Controls</h2>
        <Segmented
          label="Range"
          value="6M"
          onChange={() => {}}
          options={['3M', '6M', '1Y', 'All'].map((v) => ({ value: v, label: v }))}
        />
        <div className="chips">
          <button type="button" className="chip chip-on">
            Lats 4/14
          </button>
          <button type="button" className="chip">
            Biceps 2/12
          </button>
        </div>
        <div className="counts counts-spaced">
          <Stepper label="Sets" value={3} onChange={() => {}} />
        </div>
      </section>
      <section className="card">
        <h2>Tiles</h2>
        <Tiles>
          <Tile value="12,450" label="lb moved" change={{ by: 0.06, since: 'last time' }} />
          <Tile value={27} label="sets" />
          <Tile value="9/16" label="muscles on target" change={{ by: -0.02, since: 'last week' }} />
        </Tiles>
      </section>
      <section className="card slot">
        <h2>Sets</h2>
        <div className="set set-done">
          <span className="set-num set-check">
            <Icon name="check" size="0.9em" />
          </span>
          <span className="grow">
            <strong>205 × 5</strong>
          </span>
        </div>
        <div className="set set-pending">
          <span className="set-num">3</span>
          <span className="grow">260 × 1+</span>
        </div>
      </section>
      {[true, false].map((next) => (
        <section key={String(next)} className="card slot">
          <h2>{next ? 'The next set' : 'An accessory’s, when it isn’t up yet'}</h2>
          {NEXT_SETS.filter((s) => next || (s.nudge && !s.planned.maxOut)).map((s, i) => (
            <SetLine
              key={i}
              number={i + 1}
              planned={s.planned}
              current
              next={next}
              weight={s.weight}
              plates={s.plates}
              exercise={findExercise(s.exerciseId)}
              nudge={s.nudge ? { down: s.weight - 5, up: s.weight + 5, set: nothing } : undefined}
              onQuick={nothing}
              onReps={nothing}
              onMissed={nothing}
              onUnskip={nothing}
              onEdit={nothing}
            />
          ))}
        </section>
      ))}
    </>
  )
}
