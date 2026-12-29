import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { exerciseName, findExercise, shortName } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import type { Conditioning } from '../../db/conditioning.ts'
import type { TmChangeReason } from '../../db/db.ts'
import { loadWeekToStart, type WeekToStart } from '../../db/overview.ts'
import { startWeeks } from '../../db/weeks.ts'
import { defaultDeload, isFiveThreeOne, type DeloadChoice } from '../../engine/deload.ts'
import { cycleWeeks, type WeekType } from '../../engine/plan.ts'
import { dayLabel } from '../../engine/program.ts'
import type { TmProposal } from '../../engine/progression.ts'
import type { TimeOff } from '../../engine/timeOff.ts'
import { change, type WeekRecap } from '../../engine/metrics.ts'
import { DeloadPicker } from '../components/DeloadPicker.tsx'
import { BackLink, Segmented } from '../components/forms.tsx'
import { signed } from '../format.ts'
import { Tile, Tiles } from '../Tiles.tsx'
import { useLive } from '../hooks.ts'
import { useMe } from '../me.ts'

/** The week that's ending, in a few lines: PRs, weight moved, muscles on target and e1RMs. */
function Recap({ recap, conditioning }: { recap: WeekRecap; conditioning?: Conditioning }) {
  if (recap.tonnage === 0) return null
  const vs = change(recap.tonnage, recap.against?.tonnage)
  const cardio = [...(conditioning?.slots.flatMap((s) => (s.done ? [s.done] : [])) ?? []), ...(conditioning?.extra ?? [])]
  return (
    <div className="recap">
      <Tiles>
        <Tile value={recap.prs} label={recap.prs === 1 ? 'PR' : 'PRs'} />
        <Tile
          value={Math.round(recap.tonnage).toLocaleString()}
          label="lb moved"
          change={vs !== undefined ? { by: vs, since: `Week ${recap.against!.week}` } : undefined}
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
      {cardio.length > 0 && (
        <p className="no-margin small muted">
          Conditioning: {cardio.length} {cardio.length === 1 ? 'session' : 'sessions'}, {cardio.reduce((sum, c) => sum + c.minutes, 0)} min
        </p>
      )}
    </div>
  )
}

export function StartWeek() {
  const me = useMe()
  // Wrapped, since undefined means still loading.
  const data = useLive(async () => ({ item: await loadWeekToStart(me.id) }), [me.id])
  if (!data) return null
  return data.item ? (
    // Keyed so the form starts fresh for another week.
    <Review key={data.item.review.week.id} profileId={me.id} item={data.item} />
  ) : (
    <>
      <BackLink to="/" label="Home" />
      <h1>Start Week</h1>
      <p className="muted">No week to finish yet.</p>
    </>
  )
}

interface Choice {
  type: WeekType
  tms: Record<string, { lb: number; reason: TmChangeReason }>
  /** Only for a 5/3/1 program's deload. */
  deload?: DeloadChoice
  /** A 5/3/1 program's cycle week, if the next week is a normal one. */
  wave?: number
}

/** What a TM change is saved as, when it isn't the program's own progression. */
const SAVED_AS: Partial<Record<TmProposal['reason'], TmChangeReason>> = { tmTestFailed: 'tmTest', maxTestLowered: 'maxTest', timeOff: 'reset' }

const asProposed = (proposals: ReadonlyArray<TmProposal>): Choice['tms'] =>
  Object.fromEntries(proposals.map((p) => [p.exerciseId, { lb: p.proposed, reason: SAVED_AS[p.reason] ?? 'progression' }]))

const asTheyWere = (proposals: ReadonlyArray<TmProposal>): Choice['tms'] =>
  Object.fromEntries(proposals.map((p) => [p.exerciseId, { lb: p.current, reason: 'manual' }]))

function initialChoice(item: WeekToStart): Choice {
  // A due deload or TM test comes preselected; it's still one tap to change.
  const deload = item.program && isFiveThreeOne(item.program, findScheme) ? defaultDeload(item.program) : undefined
  return {
    type: item.review.suggestion?.type ?? 'normal',
    tms: asProposed(item.review.proposals),
    ...(deload ? { deload } : {}),
    ...(item.wave !== undefined ? { wave: item.wave } : {}),
  }
}

/** Why a TM is offered as it is. `lb` is where it stands now, after any changes by hand. */
function why(p: TmProposal, lb: number): string {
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
    case 'timeOff':
      return lb === p.current ? 'Stays as it was' : `${Math.abs(lb - p.current)} ${lb < p.current ? 'lighter' : 'heavier'} after the time off`
  }
}

/** "3s week: 205 × 2 of 3, 5/3/1 week: 215 × 0 of 1". */
const missedText = (p: TmProposal) =>
  (p.missed ?? []).map((m) => `${m.week}: ${m.weight} × ${m.reps} of ${m.needed}`).join(', ')

/** What time off did to the TMs, with one tap to put them back or take the lighter ones after all. */
function AfterTimeOff(props: { timeOff: TimeOff; proposals: ReadonlyArray<TmProposal>; tms: Choice['tms']; onChange: (tms: Choice['tms']) => void }) {
  const { timeOff, proposals, tms, onChange } = props
  const offered = proposals.some((p) => p.proposed < p.current)
  const kept = proposals.every((p) => tms[p.exerciseId]!.lb >= p.current)
  const easy = 'Take the first week easy: fewer sets, lighter accessories, and stop the + sets early.'
  return (
    <>
      <p className="small">
        {timeOff.weeks} weeks without lifting
        {!offered ? `. ${easy}` : kept ? `. About ${timeOff.pct}% lighter is the safer start. ${easy}` : `, so these start about ${timeOff.pct}% lighter. ${easy} If it all feels light, raise them again next week.`}
      </p>
      {offered && (
        <button type="button" className="btn btn-quiet btn-small as-before" onClick={() => onChange(kept ? asProposed(proposals) : asTheyWere(proposals))}>
          {kept ? 'Start lighter' : 'Keep them as they were'}
        </button>
      )}
    </>
  )
}

/** Worth a second look before starting the week. */
const NEEDS_A_LOOK: ReadonlySet<TmProposal['reason']> = new Set(['stall', 'tmTestBorderline', 'cycleMissed', 'cycleStall'])

function Review({ profileId, item }: { profileId: string; item: WeekToStart }) {
  const navigate = useNavigate()
  const [choice, setChoice] = useState<Choice>(() => initialChoice(item))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const { program, review } = item
  // Updater form, so quick taps on a stepper each count.
  const update = (changes: Partial<Choice>) => setChoice((c) => ({ ...c, ...changes }))
  const setTm = (exerciseId: string, lb: (current: number) => number, reason: TmChangeReason) =>
    setChoice((c) => ({ ...c, tms: { ...c.tms, [exerciseId]: { lb: lb(c.tms[exerciseId]!.lb), reason } } }))

  const n = review.week.number
  const pending = item.overview.pending.map((d) => dayLabel(d, findExercise))

  async function start() {
    const { type, deload, wave, tms } = choice
    setSaving(true)
    try {
      await startWeeks([
        {
          profileId,
          after: review.week.id,
          type,
          ...(type === 'deload' && deload ? { deload } : {}),
          ...(type === 'normal' && wave !== undefined ? { wave } : {}),
          tms: Object.entries(tms).map(([exerciseId, t]) => ({ exerciseId, lb: t.lb, reason: t.reason })),
        },
      ])
      navigate('/', { replace: true })
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }

  return (
    <>
      <BackLink to="/" label="Home" />
      <h1>Start Week {n + 1}</h1>

      {review.recap.tonnage > 0 && (
        <section className="card">
          <h2>Week {n}</h2>
          <Recap recap={review.recap} conditioning={item.conditioning} />
          {item.reviewReady && (
            <Link to="/review" className="btn btn-quiet btn-wide review-link">
              See how these weeks went
            </Link>
          )}
        </section>
      )}

      <section className="card">
        <h2>Week {n + 1}</h2>
        {!item.overview.complete && pending.length > 0 && (
          <p className="muted small">
            Week {n} isn't finished. Starting Week {n + 1} skips {pending.join(', ')}.
          </p>
        )}
        <Segmented
          label="Week type"
          value={choice.type}
          onChange={(type) => update({ type })}
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'deload', label: 'Deload' },
            { value: 'tmTest', label: 'TM test' },
          ]}
        />
        {choice.type === 'normal' && choice.wave !== undefined && program && (
          <>
            <span className="label">Cycle week</span>
            <Segmented
              label="Cycle week"
              value={String(choice.wave)}
              onChange={(v) => update({ wave: Number(v) })}
              options={cycleWeeks(program, findScheme).map((name, i) => ({
                value: String(i),
                label: name.replace(/ week$/, ''),
              }))}
            />
          </>
        )}
        {choice.type === 'deload' && choice.deload && program && (
          <DeloadPicker program={program} value={choice.deload} onChange={(deload) => update({ deload })} />
        )}
        {review.suggestion && (
          <p className="small warn-text">
            {review.suggestion.type === 'deload' ? 'Deload' : 'TM test'} suggested: {review.suggestion.reason}
          </p>
        )}
      </section>

      {review.proposals.length > 0 && (
        <section className="card">
          <h2>Training maxes</h2>
          {review.timeOff && <AfterTimeOff timeOff={review.timeOff} proposals={review.proposals} tms={choice.tms} onChange={(tms) => update({ tms })} />}
          {review.proposals.map((p) => {
            const t = choice.tms[p.exerciseId]!
            return (
              <div key={p.exerciseId} className="tm-line">
                <div className="grow stack">
                  <strong>{exerciseName(p.exerciseId)}</strong>
                  <span className={NEEDS_A_LOOK.has(p.reason) ? 'small warn-text' : 'muted small'}>
                    {why(p, t.lb)}
                    {(p.reason !== 'timeOff' || t.lb !== p.current) && ` · was ${p.current}`}
                  </span>
                  {p.resetTo !== undefined && t.lb !== p.resetTo && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small reset-btn"
                      onClick={() => setTm(p.exerciseId, () => p.resetTo!, 'reset')}
                    >
                      Reset to {p.resetTo}
                    </button>
                  )}
                  {p.raiseTo !== undefined && p.raiseTo > p.current && t.lb !== p.raiseTo && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small reset-btn"
                      onClick={() => setTm(p.exerciseId, () => p.raiseTo!, 'progression')}
                    >
                      Raise it anyway, to {p.raiseTo}
                    </button>
                  )}
                </div>
                <div className="tm-stepper">
                  <button
                    type="button"
                    className="btn btn-quiet step"
                    aria-label={`Lower ${exerciseName(p.exerciseId)} TM`}
                    onClick={() => setTm(p.exerciseId, (lb) => Math.max(5, lb - 5), 'manual')}
                  >
                    −
                  </button>
                  <output className="tm-value">{t.lb}</output>
                  <button
                    type="button"
                    className="btn btn-quiet step"
                    aria-label={`Raise ${exerciseName(p.exerciseId)} TM`}
                    onClick={() => setTm(p.exerciseId, (lb) => lb + 5, 'manual')}
                  >
                    +
                  </button>
                </div>
              </div>
            )
          })}
        </section>
      )}

      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-big" disabled={saving} onClick={() => void start()}>
        Start Week {n + 1}
      </button>
    </>
  )
}
