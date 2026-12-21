import { useCallback, useEffect, useRef, useState } from 'react'
import type { EntryRow } from '../../db/db.ts'
import { setEntryNotes } from '../../db/sessions.ts'

/**
 * Saved as it's typed, a moment after each pause: iOS can close the app
 * without warning, so leaving the box may never happen.
 */
export function NotesField({ entry, onError }: { entry: EntryRow; onError: (message: string) => void }) {
  const [text, setText] = useState(entry.notes ?? '')
  const typed = useRef(text)
  const saved = useRef(text)
  const save = useCallback(() => {
    const notes = typed.current.trim()
    if (notes === saved.current) return
    const before = saved.current
    saved.current = notes
    setEntryNotes(entry.id, notes).catch((e: unknown) => {
      saved.current = before
      onError(`That note wasn't saved. (${(e as Error).message})`)
    })
  }, [entry.id, onError])
  useEffect(() => {
    const timer = setTimeout(save, 500)
    return () => clearTimeout(timer)
  }, [text, save])
  useEffect(() => {
    // Switching apps, or to another lifter, doesn't wait for the pause.
    document.addEventListener('visibilitychange', save)
    return () => {
      document.removeEventListener('visibilitychange', save)
      save()
    }
  }, [save])
  return (
    <div className="field notes">
      <label className="label" htmlFor="entry-notes">
        Notes for today
      </label>
      <textarea
        id="entry-notes"
        className="input textarea"
        rows={2}
        value={text}
        onChange={(e) => {
          typed.current = e.target.value
          setText(e.target.value)
        }}
        onBlur={save}
      />
    </div>
  )
}
