import { useState } from 'react'
import { callShot, uncallShot, type Shots } from '../../db/challenges.ts'
import { compareShots, type Owned, type ShotPart } from '../../engine/challenges.ts'
import type { PlannedSlot } from '../../engine/plan.ts'
import { Stepper } from '../components/forms.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { listed } from '../format.ts'
import { setsOf, type View } from './view.ts'

// Call your shot: everyone says how many reps they'll get on their own + set,
// and whoever comes closest wins. Only while training together.

export interface ShotSet {
  slot: PlannedSlot
  index: number
  weight: number
  planned: number
}

/** The set to call: the heaviest + set of a main lift that's still to come. */
export function shotSet(view: View): ShotSet | undefined {
  for (const slot of view.slots) {
    if (slot.role !== 'main') continue
    const plus = slot.sets.flatMap((s, index) => (s.amrap && !s.skipped && s.weight !== undefined ? [{ slot, index, weight: s.weight, planned: s.reps }] : []))
    const top = plus.reduce<ShotSet | undefined>((a, b) => (a && a.weight >= b.weight ? a : b), undefined)
    if (top && !setsOf(view, slot.slotId).some((s) => s.index === top.index)) return top
  }
  return undefined
}

const setName = (s: Pick<ShotSet, 'weight' | 'planned'>) => `${s.weight} × ${s.planned}+`

/** Everyone nobody beat, among the ones who've done theirs. */
function winners(shots: Array<Owned<ShotPart>>): Array<Owned<ShotPart>> {
  const done = shots.filter((s) => s.reps !== undefined)
  return done.filter((s) => done.every((o) => compareShots(s, o) !== 'loss'))
}

export function ShotCard({ view, shots, run }: { view: View; shots: Shots; run: (work: () => Promise<unknown>) => void }) {
  const [open, setOpen] = useState(false)
  const { mine, others } = shots
  const next = mine ? undefined : shotSet(view)
  if (!mine && !next) return null
  const called = others.filter((o) => !o.void)
  const all = mine ? [mine, ...called] : called
  const settled = mine?.reps !== undefined && called.length > 0 && called.every((o) => o.reps !== undefined)
  const best = settled ? winners(all) : []
  const nameOf = (s: Owned<ShotPart>) => (s === mine ? 'You' : s.name)
  return (
    <div className="card shot">
      {next && (
        <>
          <span className="grow stack">
            <span>
              {called.length > 0 ? `${listed(called.map((o) => o.name))} called a shot. ` : ''}How many reps on <span className="num nowrap">{setName(next)}</span>?
            </span>
          </span>
          <button type="button" className={called.length ? 'btn btn-small' : 'btn btn-quiet btn-small'} onClick={() => setOpen(true)}>
            Call it
          </button>
        </>
      )}
      {mine && (
        <>
          <span className="grow stack">
            {best.length > 0 && <strong>{best.length > 1 ? `${listed(best.map(nameOf))} tied` : best[0] === mine ? 'You win this one' : `${best[0]!.name} wins this one`}</strong>}
            {/* What the others called stays quiet until you've called yours. */}
            {all.map((s) => (
              <span key={s.account} className={s === mine && !settled ? undefined : 'small'}>
                {nameOf(s)} called <span className="num">{s.guess}</span>
                {s.void ? ", but it was lighter, so it doesn't count" : s.reps !== undefined ? <>, got <span className="num">{s.reps}</span></> : s === mine ? <> on <span className="num nowrap">{setName(s)}</span></> : ''}
              </span>
            ))}
          </span>
          {mine.reps === undefined && !mine.void && (
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setOpen(true)}>
              Change
            </button>
          )}
        </>
      )}
      {open && <CallSheet view={view} on={next} mine={mine} run={run} onClose={() => setOpen(false)} />}
    </div>
  )
}

function CallSheet(props: { view: View; on?: ShotSet; mine?: Owned<ShotPart>; run: (work: () => Promise<unknown>) => void; onClose: () => void }) {
  const { view, on, mine, run, onClose } = props
  const set = mine
    ? { slotId: mine.slotId, index: mine.index, exerciseId: mine.exerciseId, weight: mine.weight, planned: mine.planned }
    : { slotId: on!.slot.slotId, index: on!.index, exerciseId: on!.slot.exerciseId, weight: on!.weight, planned: on!.planned }
  const last = view.ghost?.sets.get(set.slotId)?.get(set.index)
  const [guess, setGuess] = useState(mine?.guess ?? Math.max(set.planned, last?.reps ?? set.planned))
  const does = (work: () => Promise<unknown>) => () => {
    run(work)
    onClose()
  }
  return (
    <Sheet title="Call your shot" onClose={onClose}>
      <p>
        How many reps will you get on <strong className="num">{setName(set)}</strong>?
        {last && (
          <span className="muted small">
            {' '}
            Last time: <span className="num nowrap">{last.weight} × {last.reps}</span>
          </span>
        )}
      </p>
      <Stepper label="Reps" value={guess} min={1} max={20} onChange={setGuess} />
      <p className="muted small">
        Everyone calls their own set, and the closest wins. When it's equally close, more reps wins. The group sees what you call, and what you get.
      </p>
      <button type="button" className="btn btn-big" onClick={does(() => callShot({ ...set, guess }))}>
        I'll get {guess}
      </button>
      {mine && (
        <button type="button" className="btn btn-quiet btn-wide shot-back" onClick={does(() => uncallShot())}>
          Take it back
        </button>
      )}
    </Sheet>
  )
}
