import { useState } from 'react'
import { ACTIVITIES, activityName, CONDITIONING_KINDS, EFFORTS, OTHER_ACTIVITY } from '../../data/conditioning.ts'
import { findExercise } from '../../data/exercises.ts'
import {
  deleteConditioning,
  loadConditioning,
  saveConditioning,
  setConditioningPrefs,
  type Conditioning,
} from '../../db/conditioning.ts'
import { newId, type ConditioningRow, type EntryRow, type ProfileRow, type SessionRow } from '../../db/db.ts'
import {
  conditioningTime,
  DEFAULT_CONDITIONING,
  type ConditioningKind,
  type ConditioningSlot,
  type Effort,
  type WeekSoFar,
} from '../../engine/conditioning.ts'
import { dayLabel } from '../../engine/program.ts'
import { formatDate } from '../format.ts'
import { useLive } from '../hooks.ts'
import { ConfirmButton, Segmented, Stepper, TextInput } from './forms.tsx'
import { Sheet } from './Sheet.tsx'

const DAY = 24 * 60 * 60 * 1000

type Slot = ConditioningSlot<ConditioningRow>

/** "Walk, 30 min", or just the effort when nothing chosen fits. */
function slotTitle(slot: Slot, usual: Record<string, number>): string {
  if (slot.done) return doneTitle(slot.done)
  if (!slot.suggestion) return `${EFFORTS[slot.effort].name} session`
  return `${slot.suggestion.name}, ${usual[slot.suggestion.id] ?? slot.suggestion.minutes} min`
}

const doneTitle = (row: ConditioningRow) => `${activityName(row.activity)}, ${row.minutes} min`

/** When a session still to do fits best, in words. */
function whenText(slot: Slot, week: WeekSoFar): string {
  const time = conditioningTime(slot, week)
  const hard = slot.effort === 'hard'
  switch (time.when) {
    case 'today':
      return hard ? 'best now, straight after lifting' : 'later today or tomorrow'
    case 'between':
      if (!time.next) return 'any time before next week'
      return hard && time.legsNext ? `at least a day before ${dayLabel(time.next, findExercise)}` : `any time before ${time.next.name}`
    case 'later':
      if (hard) return `straight after ${dayLabel(time.after, findExercise)}`
      return time.next ? `between ${time.after.name} and ${time.next.name}` : `after ${time.after.name}`
    case 'any':
      return 'any time this week'
  }
}

type Open = { effort: Effort; activity?: string } | { row: ConditioningRow }

/** Logs a session, or puts one right. */
function ConditioningSheet(props: { profileId: string; data: Conditioning; open: Open; onClose: () => void }) {
  const { data, open } = props
  const editing = 'row' in open ? open.row : undefined
  const [id] = useState(() => editing?.id ?? newId())
  const [effort, setEffort] = useState<Effort>('row' in open ? open.row.effort : open.effort)
  const [activity, setActivity] = useState(
    () => ('row' in open ? open.row.activity : (open.activity ?? data.options[open.effort][0]?.id ?? OTHER_ACTIVITY)),
  )
  const minutesFor = (a: string) => data.usual[a] ?? ACTIVITIES.find((x) => x.id === a)?.minutes ?? 20
  const [minutes, setMinutes] = useState(() => editing?.minutes ?? minutesFor(activity))
  const [day, setDay] = useState<'today' | 'yesterday'>('today')
  const [note, setNote] = useState(editing?.note ?? '')
  const [error, setError] = useState<string>()

  const pick = (a: string) => {
    setActivity(a)
    setMinutes(minutesFor(a))
  }
  // One already logged stays in the list, even if it wouldn't be suggested any more.
  const listed = data.options[effort].map((a) => a.id)
  const choices = [...listed, ...(editing && editing.effort === effort && !listed.includes(editing.activity) && editing.activity !== OTHER_ACTIVITY ? [editing.activity] : []), OTHER_ACTIVITY]
  const how = ACTIVITIES.find((a) => a.id === activity)?.how

  async function save() {
    try {
      const at = editing?.at ?? Date.now() - (day === 'yesterday' ? DAY : 0)
      await saveConditioning(props.profileId, { id, activity, effort, minutes, at, note })
      props.onClose()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Sheet title={editing ? `Conditioning, ${formatDate(editing.at)}` : 'Log conditioning'} onClose={props.onClose}>
      <Segmented
        label="Effort"
        value={effort}
        onChange={(e) => {
          setEffort(e)
          pick(data.options[e][0]?.id ?? OTHER_ACTIVITY)
        }}
        options={(['easy', 'hard'] as const).map((e) => ({ value: e, label: EFFORTS[e].name }))}
      />
      <p className="muted small no-margin">{EFFORTS[effort].hint}</p>
      <div className="chips cond-choices" role="radiogroup" aria-label="What">
        {choices.map((a) => (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={a === activity}
            className={a === activity ? 'chip chip-on' : 'chip'}
            onClick={() => pick(a)}
          >
            {activityName(a)}
          </button>
        ))}
      </div>
      {how && <p className="no-margin">{how}</p>}
      <div className="counts counts-spaced">
        <Stepper label="Minutes" value={minutes} min={5} max={300} step={5} onChange={setMinutes} />
      </div>
      {!editing && (
        <div className="field">
          <span className="label">When</span>
          <Segmented
            label="When"
            value={day}
            onChange={setDay}
            options={[
              { value: 'today', label: 'Today' },
              { value: 'yesterday', label: 'Yesterday' },
            ]}
          />
        </div>
      )}
      <TextInput label="Note" value={note} onChange={setNote} placeholder="Distance, rounds, how it felt" />
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-big" onClick={() => void save()}>
        {editing ? 'Save' : 'Log it'}
      </button>
      {editing && (
        <ConfirmButton
          label="Delete"
          confirmLabel="Tap again to delete it"
          onConfirm={() => void deleteConditioning(editing.id).then(props.onClose)}
        />
      )}
    </Sheet>
  )
}

/** Home: what's next, and one tap to log it. */
export function ConditioningCard({ profileId, data }: { profileId: string; data: Conditioning }) {
  const [open, setOpen] = useState<Open>()
  const { slots, next, today } = data
  if (slots.length === 0) return null
  const done = slots.filter((s) => s.done).length
  return (
    <section className="card">
      <div className="title-row">
        <h2 className="grow no-margin">Conditioning</h2>
        <span className="muted small num">
          {done} of {slots.length} this week
        </span>
      </div>
      <div className="row">
        {today ? (
          <button type="button" className="cond-line grow stack" onClick={() => setOpen({ row: today })}>
            <strong>{doneTitle(today)}</strong>
            <span className="muted small">Done today</span>
          </button>
        ) : next ? (
          <span className="grow stack">
            <strong>{slotTitle(next, data.usual)}</strong>
            <span className="muted small">
              {EFFORTS[next.effort].name}, {whenText(next, data.week)}
            </span>
          </span>
        ) : (
          <span className="grow muted">All done for this week</span>
        )}
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={() => setOpen({ effort: next?.effort ?? 'easy', activity: today ? undefined : next?.suggestion?.id })}
        >
          {today || !next ? 'Log more' : 'Log'}
        </button>
      </div>
      {open && <ConditioningSheet profileId={profileId} data={data} open={open} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

/** The week page: every session planned, what was done, and anything extra. */
export function ConditioningWeek({ profileId, data }: { profileId: string; data: Conditioning }) {
  const [open, setOpen] = useState<Open>()
  const off = data.slots.length === 0
  if (off && data.extra.length === 0 && data.prefs.kinds.length === 0) return null
  const doneRow = (row: ConditioningRow, extra = false) => (
    <button key={row.id} type="button" className="cond-line cond-row" onClick={() => setOpen({ row })}>
      <span className="grow stack">
        <strong>{doneTitle(row)}</strong>
        <span className="muted small">
          {EFFORTS[row.effort].name}
          {extra ? ', on top' : ''} · {formatDate(row.at)}
          {row.note ? ` · ${row.note}` : ''}
        </span>
      </span>
      <span className="status status-done">Done</span>
    </button>
  )
  return (
    <section className="card">
      <h2>Conditioning</h2>
      {data.slots.map((slot, i) =>
        slot.done ? (
          doneRow(slot.done)
        ) : (
          <div key={i} className="cond-row">
            <span className="grow stack">
              <strong>{slotTitle(slot, data.usual)}</strong>
              <span className="muted small">
                {EFFORTS[slot.effort].name}, {whenText(slot, data.week)}
              </span>
              {slot.suggestion && <span className="muted small">{slot.suggestion.how}</span>}
            </span>
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => setOpen({ effort: slot.effort, activity: slot.suggestion?.id })}
            >
              Log
            </button>
          </div>
        ),
      )}
      {data.extra.map((row) => doneRow(row, true))}
      <button type="button" className="btn btn-quiet btn-wide" onClick={() => setOpen({ effort: 'easy' })}>
        + Log something else
      </button>
      <p className="muted small">Optional. Missing one never holds up the week or a TM.</p>
      {open && <ConditioningSheet profileId={profileId} data={data} open={open} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

/** Right after squats or deadlifts: the week's hard session fits here, if it's still to do. */
export function ConditioningNudge({ entry, session }: { entry: EntryRow; session: SessionRow }) {
  const [open, setOpen] = useState<Open>()
  const data = useLive(() => loadConditioning(entry.profileId), [entry.profileId])
  if (!data) return null
  const { next, week } = data
  const here = week.dayDoneAt[entry.dayId] === (session.endedAt ?? session.startedAt)
  const fits = here && !data.today && next?.effort === 'hard' && conditioningTime(next, week).when === 'today'
  // Kept while the sheet is open: logging it is what makes it stop fitting.
  if (!fits && !open) return null
  return (
    <section className="card">
      <div className="row">
        <span className="grow stack">
          <strong>{next ? slotTitle(next, data.usual) : 'Conditioning'}</strong>
          <span className="muted small">This week's hard conditioning fits best now, or later today.</span>
        </span>
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={() => setOpen({ effort: 'hard', activity: next?.suggestion?.id })}
        >
          Log
        </button>
      </div>
      {open && <ConditioningSheet profileId={entry.profileId} data={data} open={open} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

export function KindChips({ value, onChange }: { value: ConditioningKind[]; onChange: (kinds: ConditioningKind[]) => void }) {
  return (
    <div className="chips" role="group" aria-label="Conditioning you'd do">
      {CONDITIONING_KINDS.map(({ id, name }) => {
        const on = value.includes(id)
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            className={on ? 'chip chip-on' : 'chip'}
            onClick={() => onChange(CONDITIONING_KINDS.map((k) => k.id).filter((k) => (k === id ? !on : value.includes(k))))}
          >
            {name}
          </button>
        )
      })}
    </div>
  )
}

/** Profile: which kinds, and how many a week. */
export function ConditioningPrefsCard({ profile }: { profile: ProfileRow }) {
  const prefs = { ...DEFAULT_CONDITIONING, ...profile.conditioning }
  return (
    <section className="card">
      <h2>Conditioning</h2>
      <KindChips value={prefs.kinds} onChange={(kinds) => void setConditioningPrefs(profile.id, { kinds })} />
      {prefs.kinds.length === 0 ? (
        <p className="muted small">None picked, so weeks don't plan any.</p>
      ) : (
        <>
          <div className="counts counts-spaced">
            <Stepper label="Easy a week" value={prefs.easy} max={5} onChange={(easy) => void setConditioningPrefs(profile.id, { easy })} />
            <Stepper label="Hard a week" value={prefs.hard} max={3} onChange={(hard) => void setConditioningPrefs(profile.id, { hard })} />
          </div>
          <p className="muted small">
            Hard sessions go straight after squats or deadlifts, easy ones between lifting days. Deload and TM-test weeks are
            easy only.
          </p>
        </>
      )}
    </section>
  )
}
