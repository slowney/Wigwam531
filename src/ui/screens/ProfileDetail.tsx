import { useState } from 'react'
import { Link } from 'react-router'
import { findExercise } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import type { BodyweightRow, RestrictionRow } from '../../db/db.ts'
import { loadLeader } from '../../db/group.ts'
import { loadRestrictions, removeRestriction } from '../../db/restrictions.ts'
import { MUSCLE_LABELS, type Focus } from '../../engine/types.ts'
import { ConditioningPrefsCard } from '../components/Conditioning.tsx'
import { FocusSheet } from '../components/FocusSheet.tsx'
import { GoalsCard } from '../components/GoalsCard.tsx'
import { ProgressionSheet } from '../components/ProgressionSheet.tsx'
import { RestrictionSheet } from '../components/RestrictionSheet.tsx'
import {
  addBodyweight,
  deleteBodyweight,
  loadBodyweights,
  loadProgram,
  loadTms,
  removeFocus,
  setTm,
} from '../../db/profiles.ts'
import { requiredTms } from '../../engine/program.ts'
import { tmDrivers } from '../../engine/progression.ts'
import { tmFromOneRepMax } from '../../engine/weights.ts'
import { ConfirmButton, parseLb, Segmented } from '../components/forms.tsx'
import { formatDate } from '../format.ts'
import { useLive } from '../hooks.ts'
import { useMe } from '../me.ts'

export function ProfileDetail() {
  const me = useMe()
  const data = useLive(
    async () => ({
      program: await loadProgram(me.id),
      tms: await loadTms(me.id),
      bodyweights: await loadBodyweights(me.id),
      restrictions: await loadRestrictions(me.id),
      leader: await loadLeader(me.id),
    }),
    [me.id],
  )
  const [editingIncreases, setEditingIncreases] = useState(false)
  if (!data) return null

  const { tms, program } = data
  const lifts = program ? requiredTms(program, findScheme) : []
  // TMs for lifts the program no longer uses stay visible; they're still history.
  const extra = Object.keys(tms).filter((id) => !lifts.includes(id))
  const drivers = program && tmDrivers(program, findScheme)
  const moved = lifts
    .map((id) => ({ id, weekly: drivers?.weekly.has(id) ?? false, cycle: drivers?.cycles.has(id) ?? false }))
    .filter((l) => l.weekly || l.cycle)

  return (
    <>
      <div className="title-row">
        <span className="dot dot-big" style={{ background: me.color }} />
        <h1 className="grow">{me.name}</h1>
        <Link to="/profile/edit" className="btn btn-quiet btn-small">
          Edit
        </Link>
      </div>

      <section className="card">
        <h2>Program</h2>
        <div className="row">
          <span className="grow stack">
            <span>{program?.name ?? 'None'}</span>
            {data.leader && <span className="muted small">You follow {data.leader}'s</span>}
          </span>
          <Link to="/profile/program" className="btn btn-quiet btn-small">
            Edit
          </Link>
        </div>
      </section>

      <section className="card">
        <h2>Training maxes</h2>
        {[...lifts, ...extra].map((exerciseId) => (
          <TmRow key={exerciseId} profileId={me.id} exerciseId={exerciseId} value={tms[exerciseId]} />
        ))}
        {moved.length > 0 && (
          <button type="button" className="btn btn-quiet btn-small week-link" onClick={() => setEditingIncreases(true)}>
            TM increases
          </button>
        )}
        {editingIncreases && (
          <ProgressionSheet profile={me} lifts={moved} onClose={() => setEditingIncreases(false)} />
        )}
      </section>

      <BodyweightCard profileId={me.id} entries={data.bodyweights} />

      <GoalsCard profileId={me.id} />

      {/* Below here is set once and left alone, so it's out of the way of the rest. */}
      <h2 className="section-title">Setup</h2>
      <AccessoriesCard profileId={me.id} restrictions={data.restrictions} focuses={me.focuses ?? []} />
      <ConditioningPrefsCard profile={me} />
    </>
  )
}

function TmRow(props: { profileId: string; exerciseId: string; value: number | undefined }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [mode, setMode] = useState<'tm' | 'oneRepMax'>('tm')
  const name = findExercise(props.exerciseId)?.name ?? props.exerciseId
  const entered = parseLb(text)
  const tm = entered !== undefined && mode === 'oneRepMax' ? tmFromOneRepMax(entered) : entered

  async function save() {
    if (tm === undefined) return
    await setTm(props.profileId, props.exerciseId, tm)
    setEditing(false)
  }

  if (!editing) {
    return (
      <div className="row">
        <span className="grow">{name}</span>
        <strong>{props.value ?? '—'}</strong>
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={() => {
            setText(props.value ? String(props.value) : '')
            // A TM to adjust starts as a TM; a lift with none yet starts from a 1RM, like setup.
            setMode(props.value ? 'tm' : 'oneRepMax')
            setEditing(true)
          }}
        >
          {props.value ? 'Edit' : 'Set'}
        </button>
      </div>
    )
  }
  return (
    <div className="tm-edit">
      <div className="row">
        <span className="grow">{name}</span>
        <input
          className="input input-number"
          inputMode="decimal"
          autoFocus
          value={text}
          aria-label={mode === 'tm' ? `${name} TM` : `${name} 1RM`}
          onChange={(e) => setText(e.target.value.replace(/[^0-9.]/g, ''))}
        />
      </div>
      <Segmented
        label={`${name}: enter as`}
        value={mode}
        onChange={(m) => {
          setMode(m)
          // The number typed meant the other thing; don't carry it over.
          setText('')
        }}
        options={[
          { value: 'tm', label: 'TM' },
          { value: 'oneRepMax', label: '1RM' },
        ]}
      />
      {mode === 'oneRepMax' && (
        <p className="muted small no-margin">{tm !== undefined ? `TM ${tm}: 90% of ${entered}.` : 'The TM is set at 90% of it.'}</p>
      )}
      <div className="actions">
        <button type="button" className="btn btn-small grow" disabled={tm === undefined} onClick={() => void save()}>
          Save{tm !== undefined && mode === 'oneRepMax' ? ` TM ${tm}` : ''}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function untilText(until: number | undefined, now: number): string {
  if (until === undefined) return 'Until removed'
  return until <= now ? `Ended ${formatDate(until)}` : `Until ${formatDate(until)}`
}

function AccessoriesCard(props: { profileId: string; restrictions: RestrictionRow[]; focuses: Focus[] }) {
  const { profileId, restrictions, focuses } = props
  const [adding, setAdding] = useState(false)
  const [addingFocus, setAddingFocus] = useState(false)
  const now = Date.now()
  return (
    <section className="card">
      <h2>Accessory suggestions</h2>
      <div className="link-row">
        <Link to="/profile/exercises" className="btn btn-quiet btn-small">
          Exercise ratings
        </Link>
        <Link to="/profile/targets" className="btn btn-quiet btn-small">
          Muscle targets
        </Link>
      </div>

      <span className="label">Focus</span>
      {focuses.length === 0 && <p className="muted small no-margin">None: suggestions follow the weekly targets.</p>}
      <ul className="list">
        {focuses.map((f) => {
          const ended = f.until !== undefined && f.until <= now
          return (
            <li key={f.id} className={ended ? 'row muted' : 'row'}>
              <span className="grow stack">
                <span>{f.name}</span>
                <span className="muted small">
                  +{f.extraSets} sets a week each · {f.muscles.map((m) => MUSCLE_LABELS[m].toLowerCase()).join(', ')} ·{' '}
                  {untilText(f.until, now)}
                </span>
              </span>
              <ConfirmButton small label="Remove" confirmLabel="Remove?" onConfirm={() => void removeFocus(profileId, f.id)} />
            </li>
          )
        })}
      </ul>
      <button type="button" className="btn btn-quiet btn-small add-restriction" onClick={() => setAddingFocus(true)}>
        + Add a focus
      </button>
      {addingFocus && <FocusSheet profileId={profileId} onClose={() => setAddingFocus(false)} />}

      <span className="label section-label">Restrictions</span>
      {restrictions.length === 0 && <p className="muted small no-margin">None.</p>}
      <ul className="list">
        {restrictions.map((r) => {
          const ended = r.until !== undefined && r.until <= now
          return (
            <li key={r.id} className={ended ? 'row muted' : 'row'}>
              <span className="grow stack">
                <span>{r.name}</span>
                <span className="muted small">{untilText(r.until, now)}</span>
              </span>
              <ConfirmButton small label="Remove" confirmLabel="Remove?" onConfirm={() => void removeRestriction(r.id)} />
            </li>
          )
        })}
      </ul>
      <button type="button" className="btn btn-quiet btn-small add-restriction" onClick={() => setAdding(true)}>
        + Add a restriction
      </button>
      {adding && <RestrictionSheet profileId={profileId} onClose={() => setAdding(false)} />}
    </section>
  )
}

function BodyweightCard({ profileId, entries }: { profileId: string; entries: BodyweightRow[] }) {
  const [text, setText] = useState('')
  const lb = parseLb(text)

  return (
    <section className="card">
      <h2>Bodyweight</h2>
      <div className="row">
        <input
          className="input grow"
          inputMode="decimal"
          placeholder="Today's weight, lb"
          aria-label="Bodyweight in pounds"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/[^0-9.]/g, ''))}
        />
        <button
          type="button"
          className="btn"
          disabled={lb === undefined}
          onClick={() => {
            if (lb === undefined) return
            void addBodyweight(profileId, lb).then(() => setText(''))
          }}
        >
          Log
        </button>
      </div>
      {entries.length > 0 && (
        <ul className="list">
          {entries.slice(0, 10).map((b) => (
            <li key={b.id} className="row">
              <span className="grow muted">{formatDate(b.at)}</span>
              <strong>{b.lb} lb</strong>
              <ConfirmButton small label="Delete" confirmLabel="Delete?" onConfirm={() => void deleteBodyweight(b.id)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
