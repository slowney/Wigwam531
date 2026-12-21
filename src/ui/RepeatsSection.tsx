import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { getSetting } from '../db/db.ts'
import { findRepeats, removeRepeats } from '../db/logging.ts'
import { ConfirmButton } from './components/forms.tsx'

/**
 * A double tap used to be able to save a set twice. This offers to clear
 * those copies, and isn't here at all when there are none. Deleting from
 * history can't be undone, so it waits for a backup saved since it was opened.
 */
export function RepeatsSection() {
  const [openedAt] = useState(() => Date.now())
  const repeats = useLiveQuery(() => findRepeats(), [])
  const lastBackupAt = useLiveQuery(() => getSetting<number | null>('lastBackupAt', null), [])
  const [message, setMessage] = useState<{ text: string; error?: boolean }>()
  const count = repeats?.length ?? 0
  if (count === 0 && !message) return null
  const sets = (n: number) => (n === 1 ? '1 repeated set' : `${n} repeated sets`)
  const backedUp = (lastBackupAt ?? 0) >= openedAt

  return (
    <section className="card">
      <h2>Repeated sets</h2>
      {count > 0 && (
        <>
          <p className="no-margin">{sets(count)} from old double taps.</p>
          <p className="muted small">
            Each is an exact copy of a set logged seconds before it, and counts twice toward volume. The first of each stays.
          </p>
          {backedUp ? (
            <ConfirmButton
              label={`Remove ${sets(count)}`}
              confirmLabel="Tap again to remove for good"
              onConfirm={() =>
                removeRepeats().then(
                  (n) => setMessage({ text: `Removed ${sets(n)}.` }),
                  (e: unknown) => setMessage({ text: `Nothing was removed. ${(e as Error).message}`, error: true }),
                )
              }
            />
          ) : (
            <p className="no-margin">Save a backup above first, then you can remove them here.</p>
          )}
        </>
      )}
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
    </section>
  )
}
