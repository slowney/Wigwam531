import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { exerciseName, findExercise, shortName } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import type { TmChangeReason } from '../../db/db.ts'
import { loadWeeksToStart, type WeekToStart } from '../../db/overview.ts'
import { expectedWave, startWeeks } from '../../db/weeks.ts'
import { defaultDeload, isFiveThreeOne, type DeloadChoice } from '../../engine/deload.ts'
import { cycleWeeks, type WeekType } from '../../engine/plan.ts'
import { dayLabel } from '../../engine/program.ts'
import type { TmProposal } from '../../engine/progression.ts'
import type { WeekRecap } from '../../engine/metrics.ts'
import { DeloadPicker } from '../components/DeloadPicker.tsx'
import { BackLink, Segmented } from '../components/forms.tsx'
import { signed } from '../format.ts'
import { Tile, Tiles } from '../Tiles.tsx'
import { useLive } from '../hooks.ts'

/** The week that's ending, in a few lines: PRs, weight moved, muscles on target and e1RMs. */
function Recap({ n, recap }: { n: number; recap: WeekRecap }) {
  if (recap.tonnage === 0) return null
  const vs = recap.lastWeek ? (recap.tonnage - recap.lastWeek) / recap.lastWeek : undefined
  return (
    <div className="recap">
      <Tiles>
        <Tile value={recap.prs} label={recap.prs === 1 ? 'PR' : 'PRs'} />
        <Tile
          value={Math.round(recap.tonnage).toLocaleString()}
          label="lb moved"
          change={vs !== undefined ? { by: vs, since: `Week ${n - 1}` } : undefined}
        />
        {recap.musclesWithTarget > 0 && (
          <Tile value={`${recap.musclesOnTarget}/${recap.musclesWithTarget}`} label="muscles on target" />
        )}
      </Tiles>
      {recap.lifts.length > 0 && (
        <p className="no-margin small muted">
          {recap.lifts
            .map((l) => {
              return `${shortName(l.exerciseId)} e1RM ${Math.round(l.e1rm)}${l.before !== undefined ? ` (${signed(l.e1rm - l.before)})` : ''}`
            })
            .join(' · ')}
        </p>
      )}
    </div>
  )
}

export function StartWeek() {
  const [params] = useSearchParams()
  const ids = params.get('ids')
  const items = useLive(() => loadWeeksToStart(ids?.split(',')), [ids])
  if (!items) return null
  // Keyed so the form starts fresh if the people change.
  return <Review key={items.map((i) => i.profile.id).join()} items={items} />
}

interface Choice {
  include: boolean
  type: WeekType
  tms: Record<string, { lb: number; reason: TmChangeReason }>
  /** Only for a 5/3/1 program's deload. */
  deload?: DeloadChoice
  /** A 5/3/1 program's cycle week, if the next week is a normal one. */
  wave?: number
}

function initialChoice(item: WeekToStart): Choice {
  const tms: Choice['tms'] = {}
  for (const p of item.review.proposals) {
    const reason: TmChangeReason =
      p.reason === 'tmTestFailed' ? 'tmTest' : p.reason === 'maxTestLowered' ? 'maxTest' : 'progression'
    tms[p.exerciseId] = { lb: p.proposed, reason }
  }
  // A due deload or TM test comes preselected; it's still one tap to change.
  const deload = item.program && isFiveThreeOne(item.program, findScheme) ? defaultDeload(item.program) : undefined
  const wave = item.program ? expectedWave(item.weeks, item.program) : undefined
  return {
    include: item.overview.complete,
    type: item.review.suggestion?.type ?? 'normal',
    tms,
    ...(deload ? { deload } : {}),
    ...(wave !== undefined ? { wave } : {}),
  }
}

function why(p: TmProposal): string {
  const bump = p.proposed - p.current
  switch (p.reason) {
    case 'progression':
      return `${p.reps} on the 1+ set: ${bump > 0 ? `+${bump}` : 'no change'}`
    case 'stall':
      return `${p.reps} on the 1+ set, two weeks running`
    case 'skipped':
      return "Not done this week, so it holds"
    case 'deload':
      return 'Deload week, so it holds'
    case 'tmTestPassed':
      return `${p.reps} at 100%: the TM is right`
    case 'tmTestBorderline':
      return `${p.reps} of 5 at 100%: close, so it holds. Lower it if they were a grind`
    case 'maxTestLowered':
      return `${p.max} on the 1RM day: lowered to 90% of it`
    case 'maxTestHeld':
      return `${p.max} on the 1RM day backs it up, so it holds`
    case 'tmTestFailed':
      return `${p.reps} at 100%: lowered`
    case 'cycle':
      return `5/3/1 cycle done, every + set made: +${bump}`
    case 'midCycle':
      return p.missed ? `Partway through the cycle, so it holds. Short so far: ${missedText(p)}` : 'Partway through the 5/3/1 cycle, so it holds'
    case 'cycleMissed':
      return `${missedText(p)}. It holds unless you raise it`
    case 'cycleStall':
      return `${missedText(p)}, and the cycle before fell short too. The TM is probably too high`
  }
}

/** "3s week: 205 × 2 of 3, 5/3/1 week: 215 × 0 of 1". */
const missedText = (p: TmProposal) =>
  (p.missed ?? []).map((m) => `${m.week}: ${m.weight} × ${m.reps} of ${m.needed}`).join(', ')

/** Worth a second look before starting the week. */
const NEEDS_A_LOOK: ReadonlySet<TmProposal['reason']> = new Set(['stall', 'tmTestBorderline', 'cycleMissed', 'cycleStall'])

function Review({ items }: { items: WeekToStart[] }) {
  const navigate = useNavigate()
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(items.map((i) => [i.profile.id, initialChoice(i)])),
  )
  const [error, setError] = useState<string>()
  // Updater form, so quick taps on a stepper each count.
  const update = (id: string, change: (c: Choice) => Partial<Choice>) =>
    setChoices((prev) => ({ ...prev, [id]: { ...prev[id]!, ...change(prev[id]!) } }))
  const setTm = (id: string, exerciseId: string, lb: (current: number) => number, reason: TmChangeReason) =>
    update(id, (c) => ({ tms: { ...c.tms, [exerciseId]: { lb: lb(c.tms[exerciseId]!.lb), reason } } }))

  const included = items.filter((i) => choices[i.profile.id]?.include)

  async function start() {
    try {
      await startWeeks(
        included.map((i) => {
          const c = choices[i.profile.id]!
          return {
            profileId: i.profile.id,
            type: c.type,
            ...(c.type === 'deload' && c.deload ? { deload: c.deload } : {}),
            ...(c.type === 'normal' && c.wave !== undefined ? { wave: c.wave } : {}),
            tms: Object.entries(c.tms).map(([exerciseId, t]) => ({ exerciseId, lb: t.lb, reason: t.reason })),
          }
        }),
      )
      navigate('/', { replace: true })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <>
      <BackLink to="/" label="Home" />
      <h1>Start Week</h1>
      {items.length === 0 && <p className="muted">Nobody's week is finished yet.</p>}

      {items.map((item) => {
        const id = item.profile.id
        const c = choices[id]!
        const n = item.review.week.number
        const pending = item.overview.pending.map((d) => dayLabel(d, findExercise))
        return (
          <section key={id} className="card">
            <label className="toggle title-row">
              <input type="checkbox" checked={c.include} onChange={(e) => { const include = e.target.checked; update(id, () => ({ include })) }} />
              <span className="dot" style={{ background: item.profile.color }} />
              <strong className="grow">{item.profile.name}</strong>
              <span className="muted small">
                Week {n} → {n + 1}
              </span>
            </label>
            <Recap n={n} recap={item.review.recap} />
            {c.include && (
              <>
                {!item.overview.complete && pending.length > 0 && (
                  <p className="muted small">Week {n} isn't finished. Starting Week {n + 1} skips {pending.join(', ')}.</p>
                )}
                <Segmented
                  label="Week type"
                  value={c.type}
                  onChange={(type) => update(id, () => ({ type }))}
                  options={[
                    { value: 'normal', label: 'Normal' },
                    { value: 'deload', label: 'Deload' },
                    { value: 'tmTest', label: 'TM test' },
                  ]}
                />
                {c.type === 'normal' && c.wave !== undefined && item.program && (
                  <>
                    <span className="label">Cycle week</span>
                    <Segmented
                      label="Cycle week"
                      value={String(c.wave)}
                      onChange={(v) => update(id, () => ({ wave: Number(v) }))}
                      options={cycleWeeks(item.program, findScheme).map((name, i) => ({
                        value: String(i),
                        label: name.replace(/ week$/, ''),
                      }))}
                    />
                  </>
                )}
                {c.type === 'deload' && c.deload && item.program && (
                  <DeloadPicker program={item.program} value={c.deload} onChange={(deload) => update(id, () => ({ deload }))} />
                )}
                {item.review.suggestion && (
                  <p className="small warn-text">
                    {item.review.suggestion.type === 'deload' ? 'Deload' : 'TM test'} suggested:{' '}
                    {item.review.suggestion.reason}
                  </p>
                )}
                {item.review.proposals.map((p) => {
                  const t = c.tms[p.exerciseId]!
                  return (
                    <div key={p.exerciseId} className="tm-line">
                      <div className="grow stack">
                        <strong>{exerciseName(p.exerciseId)}</strong>
                        <span className={NEEDS_A_LOOK.has(p.reason) ? 'small warn-text' : 'muted small'}>
                          {why(p)} · was {p.current}
                        </span>
                        {p.resetTo !== undefined && t.lb !== p.resetTo && (
                          <button
                            type="button"
                            className="btn btn-quiet btn-small reset-btn"
                            onClick={() => setTm(id, p.exerciseId, () => p.resetTo!, 'reset')}
                          >
                            Reset to {p.resetTo}
                          </button>
                        )}
                        {p.raiseTo !== undefined && p.raiseTo > p.current && t.lb !== p.raiseTo && (
                          <button
                            type="button"
                            className="btn btn-quiet btn-small reset-btn"
                            onClick={() => setTm(id, p.exerciseId, () => p.raiseTo!, 'progression')}
                          >
                            Raise it anyway, to {p.raiseTo}
                          </button>
                        )}
                      </div>
                      <div className="tm-stepper">
                        <button
                          type="button"
                          className="btn btn-quiet step"
                          aria-label={`Lower ${p.exerciseId} TM`}
                          onClick={() => setTm(id, p.exerciseId, (lb) => Math.max(5, lb - 5), 'manual')}
                        >
                          −
                        </button>
                        <output className="tm-value">{t.lb}</output>
                        <button
                          type="button"
                          className="btn btn-quiet step"
                          aria-label={`Raise ${p.exerciseId} TM`}
                          onClick={() => setTm(id, p.exerciseId, (lb) => lb + 5, 'manual')}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  )
                })}
              </>
            )}
          </section>
        )
      })}

      {error && <p className="error">{error}</p>}
      {items.length > 0 && (
        <button type="button" className="btn btn-big" disabled={included.length === 0} onClick={() => void start()}>
          Start Week{included.length > 1 ? ` for ${included.length} people` : ''}
        </button>
      )}
    </>
  )
}
