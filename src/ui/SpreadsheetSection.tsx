import { useState } from 'react'
import { loadOwner } from '../db/owner.ts'
import { useSpreadsheetSaver } from './backupFile.ts'
import { useLive } from './hooks.ts'

/** Settings: every set as a CSV, for a spreadsheet. */
export function SpreadsheetSection() {
  const owner = useLive(() => loadOwner(), [])
  return owner?.me ? <Export profileId={owner.me.id} /> : null
}

function Export({ profileId }: { profileId: string }) {
  const saver = useSpreadsheetSaver(profileId)
  const [message, setMessage] = useState<{ text: string; error?: boolean }>()
  if (saver.sets === 0) return null
  return (
    <section className="card">
      <h2>Spreadsheet</h2>
      <p className="muted small no-margin">
        Every set you've logged as a CSV file, for Numbers, Excel or Google Sheets. It's only for reading: restoring needs a
        backup.
      </p>
      <div className="actions">
        <button
          type="button"
          className="btn btn-quiet"
          disabled={!saver.ready}
          onClick={() =>
            saver.save().then(
              (result) => {
                if (result !== 'cancelled') setMessage({ text: `${saver.sets.toLocaleString()} sets ${result === 'shared' ? 'saved' : 'downloaded'}.` })
              },
              (e: unknown) => setMessage({ text: `Couldn't save it: ${(e as Error).message}`, error: true }),
            )
          }
        >
          Save as a spreadsheet
        </button>
      </div>
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
    </section>
  )
}
