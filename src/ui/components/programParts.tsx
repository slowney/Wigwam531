import { useEffect, useState } from 'react'
import { shortName } from '../../data/exercises.ts'
import { findScheme } from '../../data/schemes.ts'
import { saveTemplate } from '../../db/programs.ts'
import { slotTmId, type MainSlot, type Program } from '../../engine/program.ts'
import { schemeSummary } from '../format.ts'
import { Sheet } from './Sheet.tsx'

// Pieces of the program screen, shared by the one for your own program and the
// one for a program you follow.

export type Tms = Readonly<Record<string, number>>

/** "T2 · nSuns T2 incline · Bench TM", flagging a TM that hasn't been entered. */
export function SlotMeta({ slot, tms }: { slot: MainSlot; tms: Tms }) {
  const scheme = findScheme(slot.schemeId)
  const how = scheme ? (scheme.kind === 'range' ? `${schemeSummary(scheme)} reps` : scheme.name) : slot.schemeId
  if (scheme?.kind !== 'percent') return <span className="muted small">{`${slot.tier} · ${how}`}</span>
  const tmId = slotTmId(slot)
  const missing = tms[tmId] === undefined
  const borrowed = tmId !== slot.exerciseId ? ` · ${shortName(tmId)} TM` : ''
  return (
    <span className="muted small">
      {`${slot.tier} · ${how}${borrowed}`}
      {missing && <span className="warn-text"> · no TM yet</span>}
    </span>
  )
}

type NoticeState = { text: string; error?: boolean }

/** A message at the bottom of the screen: why an edit was refused, or that something saved. Good news fades. */
export function useNotice() {
  const [notice, setNotice] = useState<NoticeState>()
  useEffect(() => {
    if (!notice || notice.error) return
    const timer = setTimeout(() => setNotice(undefined), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  const view = notice && (
    <div className="toast" role={notice.error ? 'alert' : 'status'}>
      <span className={notice.error ? 'grow error' : 'grow'}>{notice.text}</span>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => setNotice(undefined)}>
        OK
      </button>
    </div>
  )
  return [view, setNotice] as const
}

/** A snapshot of the program to come back to. */
export function SaveTemplateSheet(props: { program: Program; onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = useState(props.program.name)
  const [error, setError] = useState<string>()
  return (
    <Sheet title="Save to My programs" onClose={props.onClose}>
      <p className="muted small">
        Saves a copy of the program as it is now, to switch back to later. Changes after this don't touch the saved
        copy.
      </p>
      <div className="field">
        <label className="label" htmlFor="template-name">
          Name
        </label>
        <input id="template-name" className="input" value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button
          type="button"
          className="btn grow"
          onClick={() => {
            const finalName = name.trim() || props.program.name
            saveTemplate(props.program, finalName).then(
              () => props.onSaved(finalName),
              (e: unknown) => setError((e as Error).message),
            )
          }}
        >
          Save
        </button>
      </div>
    </Sheet>
  )
}
