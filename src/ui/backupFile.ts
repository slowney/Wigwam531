import { backupFileName, exportBackup, type BackupFile } from '../db/backup.ts'
import { setSetting, type ProfileRow } from '../db/db.ts'
import { exportPerson, markHandedOver } from '../db/owner.ts'
import { exportSets, spreadsheetName } from '../db/spreadsheet.ts'
import { useLive } from './hooks.ts'

export type SaveResult = 'shared' | 'downloaded' | 'cancelled'

/**
 * Must be called straight from a tap: Safari only opens the share sheet
 * with the tap's "user activation" still live, and any await before
 * navigator.share() would spend it.
 */
function saveFile(text: string, name: string, mime = 'application/json'): Promise<SaveResult> {
  // Its own type first; plain text if this Safari won't share files like that.
  for (const type of [mime, 'text/plain']) {
    const file = new File([text], name, { type })
    if (navigator.canShare?.({ files: [file] })) {
      return navigator.share({ files: [file] }).then(
        () => 'shared' as const,
        (e: unknown) => {
          if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled' as const
          throw e
        },
      )
    }
  }
  // Desktop browsers: a plain download.
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return Promise.resolve('downloaded')
}

/**
 * Keeps a backup ready ahead of the tap, for the share-sheet reason above.
 * It's a live query, so it's always the current data. `save` records the
 * backup time unless the share sheet was cancelled.
 */
export function useBackupSaver(): Saver {
  return saverFor(useLive(() => exportBackup(), []), undefined, (at) => setSetting('lastBackupAt', at))
}

/** The same for someone else's training, to open on their own phone. */
export function usePersonSaver(person: ProfileRow): Saver {
  return saverFor(useLive(() => exportPerson(person.id), [person.id]), person.name, (at) => markHandedOver(person.id, undefined, at))
}

/** Every set as a CSV. Kept ready like a backup, but it isn't one, so it doesn't count as having backed up. */
export function useSpreadsheetSaver(profileId: string): Saver & { sets: number } {
  const prepared = useLive(() => exportSets(profileId), [profileId])
  return {
    ready: prepared !== undefined,
    sets: prepared?.sets ?? 0,
    save: () => (prepared ? saveFile(prepared.text, spreadsheetName(new Date()), 'text/csv') : Promise.resolve('cancelled')),
  }
}

interface Saver {
  ready: boolean
  save: () => Promise<SaveResult>
}

function saverFor(prepared: BackupFile | undefined, whose: string | undefined, onSaved: (at: number) => Promise<void>): Saver {
  return {
    ready: prepared !== undefined,
    save: () => {
      if (!prepared) return Promise.resolve('cancelled')
      const now = new Date()
      const text = JSON.stringify({ ...prepared, exportedAt: now.toISOString() })
      return saveFile(text, backupFileName(now, whose)).then(async (result) => {
        if (result !== 'cancelled') await onSaved(now.getTime())
        return result
      })
    },
  }
}
