import { useState } from 'react'
import { claimPhone, loadOthers, removePerson, type OtherPerson } from '../db/owner.ts'
import { usePersonSaver } from './backupFile.ts'
import { MenuItem } from './components/forms.tsx'
import { Sheet } from './components/Sheet.tsx'
import { formatDate } from './format.ts'
import { useLive } from './hooks.ts'

const workoutsText = (n: number) => `${n} ${n === 1 ? 'workout' : 'workouts'}`

/**
 * People this phone used to log. Their training waits here until it's been
 * moved to their own phone. Gone from Settings once there's nobody left.
 */
export function OthersSection() {
  const others = useLive(() => loadOthers(), [])
  const [open, setOpen] = useState<string>()
  if (!others?.length) return null
  const person = others.find((o) => o.profile.id === open)
  return (
    <section className="card">
      <h2>Also on this phone</h2>
      <p className="muted small">
        Training logged here before the app went to one person per phone. Save each of them a file to restore on their
        own phone, then remove them.
      </p>
      <ul className="list">
        {others.map((o) => (
          <li key={o.profile.id}>
            <button type="button" className="picker-item" onClick={() => setOpen(o.profile.id)}>
              <span className="dot" style={{ background: o.profile.color }} />
              <span className="grow stack">
                <span>{o.profile.name}</span>
                <span className="muted small">
                  {workoutsText(o.workouts)} · {o.handedOverAt ? `file saved ${formatDate(o.handedOverAt)}` : 'no file saved yet'}
                </span>
              </span>
              <span className="chev" aria-hidden="true">
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
      {person && <PersonSheet key={person.profile.id} person={person} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

function PersonSheet({ person, onClose }: { person: OtherPerson; onClose: () => void }) {
  const { profile, workouts, handedOverAt } = person
  const saver = usePersonSaver(profile)
  const [message, setMessage] = useState<{ text: string; error?: boolean }>()
  const failed = (e: unknown) => setMessage({ text: (e as Error).message, error: true })
  return (
    <Sheet title={profile.name} onClose={onClose}>
      <div className="menu">
        <MenuItem
          label={saver.ready ? `Save ${profile.name}'s file` : 'Getting their file ready…'}
          hint="Only their training is in it. On their phone: Settings, Restore."
          onClick={() =>
            saver.save().then((result) => {
              if (result !== 'cancelled') setMessage({ text: `Saved. Send it to ${profile.name}, and check it opens on their phone.` })
            }, failed)
          }
        />
        {(handedOverAt !== undefined || workouts === 0) && (
          <MenuItem
            label={`Remove ${profile.name} from this phone`}
            hint={workouts ? `Deletes ${workoutsText(workouts)} here, for good. Your own aren't touched.` : 'Nothing is logged for them.'}
            confirm={`Tap again to remove ${profile.name}`}
            onClick={() => void removePerson(profile.id).then(onClose, failed)}
          />
        )}
        <MenuItem
          label={`This is ${profile.name}'s phone`}
          hint="Picked the wrong person? The app switches to them, and nothing is lost."
          confirm={`Tap again to switch to ${profile.name}`}
          onClick={() => void claimPhone(profile.id).then(onClose, failed)}
        />
      </div>
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
    </Sheet>
  )
}
