import { useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { damagedRows, describeBackup, importBackup, parseBackup, type BackupFile } from '../db/backup.ts'
import { loadAccountStatus } from '../db/account.ts'
import { getSetting, setSetting } from '../db/db.ts'
import { ensureSeeded } from '../db/seed.ts'
import { useBackupSaver } from './backupFile.ts'
import { formatDate } from './format.ts'
import { useLive } from './hooks.ts'

type Message = { text: string; error?: boolean }

export function BackupSection() {
  const lastBackupAt = useLive(() => getSetting<number | null>('lastBackupAt', null), [])
  const account = useLive(() => loadAccountStatus(), [])
  const saver = useBackupSaver()
  const [message, setMessage] = useState<Message>()

  function save() {
    saver.save().then(
      (result) => {
        if (result !== 'cancelled') setMessage({ text: result === 'shared' ? 'Backup saved.' : 'Backup downloaded.' })
      },
      (e: unknown) => setMessage({ text: `Couldn't save the backup: ${(e as Error).message}`, error: true }),
    )
  }

  return (
    <section className="card">
      <h2>{account ? 'Backup file' : 'Backup'}</h2>
      <p className="no-margin">
        Last backup:{' '}
        {lastBackupAt === undefined ? '…' : lastBackupAt === null ? 'never' : formatDate(lastBackupAt)}
      </p>
      <p className="muted small">
        {account
          ? 'Your account has everything on this phone. Something deleted by mistake is gone from both, though, so a file in Files or iCloud Drive about once a month is still worth having.'
          : 'Everything lives on this phone only, and deleting the app from the home screen deletes it too. Save a backup to Files or iCloud Drive every week or so.'}
      </p>
      <Restore message={message} setMessage={setMessage}>
        <button type="button" className="btn" disabled={!saver.ready} onClick={save}>
          Save a backup
        </button>
      </Restore>
    </section>
  )
}

/** Only the way in, for a phone with nothing on it to save yet. */
export function RestoreSection() {
  const [message, setMessage] = useState<Message>()
  return (
    <section className="card">
      <h2>Already have a file?</h2>
      <p className="muted small">
        Restore a backup, or the file someone saved for you from the phone your workouts were logged on.
      </p>
      <Restore message={message} setMessage={setMessage} />
    </section>
  )
}

/** Restore, next to whatever else there is to do with a backup. */
function Restore(props: { message?: Message; setMessage: (message: Message | undefined) => void; children?: ReactNode }) {
  const { message, setMessage } = props
  const [pending, setPending] = useState<BackupFile>()
  const picker = useRef<HTMLInputElement>(null)

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // Cleared so picking the same file again still fires a change.
    e.target.value = ''
    if (!file) return
    try {
      setPending(parseBackup(await file.text()))
      setMessage(undefined)
    } catch (err) {
      setMessage({ text: (err as Error).message, error: true })
    }
  }

  async function restore(file: BackupFile) {
    setPending(undefined)
    try {
      await importBackup(file)
      await ensureSeeded()
      await setSetting('lastBackupAt', Date.parse(file.exportedAt))
      setMessage({ text: `Restored the backup from ${formatDate(Date.parse(file.exportedAt))}.` })
    } catch (err) {
      setMessage({ text: `Nothing was changed. ${(err as Error).message}`, error: true })
    }
  }

  const summary = pending ? describeBackup(pending) : undefined
  const damaged = pending ? damagedRows(pending) : []

  return (
    <>
      <div className="actions">
        {props.children}
        <button type="button" className="btn btn-quiet" onClick={() => picker.current?.click()}>
          Restore…
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json,text/plain"
        hidden
        onChange={(e) => void pick(e)}
      />

      {pending && summary && (
        <div className="confirm">
          <p className="no-margin">
            <strong>Replace everything on this phone</strong> with the backup from{' '}
            {formatDate(summary.exportedAt.getTime())}?
          </p>
          <p className="muted small">
            It has {summary.profiles.length ? summary.profiles.join(', ') : 'no profiles'}. Anything logged since then
            will be gone.
          </p>
          {damaged.length > 0 && (
            <p className="warn-text small">
              Part of this backup looks damaged: {damaged.join(', ')}. Some screens may not open after restoring it. If
              what's on this phone still works, save a backup of that first.
            </p>
          )}
          <div className="actions">
            <button type="button" className="btn btn-danger" onClick={() => void restore(pending)}>
              Replace everything
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setPending(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
    </>
  )
}
