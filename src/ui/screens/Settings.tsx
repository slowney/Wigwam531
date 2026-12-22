import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { isPersisted } from '../../db/db.ts'
import { loadDefaults } from '../../db/defaults.ts'
import { loadGym } from '../../db/gyms.ts'
import { loadOwner } from '../../db/owner.ts'
import type { Equipment } from '../../engine/types.ts'
import { maxLoad } from '../../engine/weights.ts'
import { AccountSection } from '../AccountSection.tsx'
import { BackupSection } from '../BackupSection.tsx'
import { GroupLink } from '../GroupSection.tsx'
import { OthersSection } from '../OthersSection.tsx'
import { RepeatsSection } from '../RepeatsSection.tsx'
import { SpreadsheetSection } from '../SpreadsheetSection.tsx'
import { restText } from '../format.ts'
import { useLive } from '../hooks.ts'

function isStandalone(): boolean {
  // navigator.standalone is the iOS-only flag; the media query covers the rest.
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function storageLabel(persisted: boolean | undefined | null): string {
  if (persisted === null) return 'Checking…'
  if (persisted === undefined) return 'Unknown'
  return persisted ? 'Persistent' : 'Best effort (iOS may clear it)'
}

const span = (weights: number[]) => (weights.length > 1 ? `${weights[0]}–${weights.at(-1)}` : String(weights[0]))

function LinkList({ links }: { links: ReadonlyArray<{ to: string; label: string; hint?: string }> }) {
  return (
    <ul className="list">
      {links.map((l) => (
        <li key={l.to}>
          <Link to={l.to} className="list-row">
            <span className="grow stack">
              <span>{l.label}</span>
              {l.hint && <span className="muted small">{l.hint}</span>}
            </span>
            <span className="chev" aria-hidden="true">
              ›
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function GarageSection() {
  const data = useLive(async () => ({ gym: await loadGym(), rest: (await loadDefaults()).rest }), [])
  if (!data) return null
  const { gym, rest } = data
  const has = (item: Equipment) => gym.equipment.includes(item)
  const kit = [
    `Barbell up to ${maxLoad(gym.bars.barbell, gym.plates)} lb`,
    ...(has('dumbbells') && gym.dumbbells.length ? [`dumbbells ${span(gym.dumbbells)}`] : []),
    ...(has('kettlebell') && gym.kettlebells.length ? [`kettlebell ${span(gym.kettlebells)}`] : []),
  ]
  return (
    <section className="card">
      <h2>In the garage</h2>
      <LinkList
        links={[
          { to: '/settings/garage', label: 'Equipment', hint: kit.join(', ') },
          {
            to: '/settings/workout',
            label: 'Rest and warm-ups',
            hint: `Rest ${restText(rest.heavy)} heavy, ${restText(rest.main)} others, ${restText(rest.accessory)} accessories`,
          },
        ]}
      />
    </section>
  )
}

function LibrarySection() {
  return (
    <section className="card">
      <h2>Library</h2>
      <LinkList
        links={[
          { to: '/settings/exercises', label: 'Exercises' },
          { to: '/settings/schemes', label: 'Set schemes' },
          { to: '/settings/programs', label: 'My programs' },
        ]}
      />
    </section>
  )
}

export function Settings() {
  const [persisted, setPersisted] = useState<boolean | undefined | null>(null)
  useEffect(() => {
    void isPersisted().then(setPersisted)
  }, [])
  const standalone = isStandalone()
  // Settings is open to a phone that's nobody's yet, and a group isn't.
  const me = useLive(() => loadOwner(), [])?.me

  return (
    <>
      <h1>Settings</h1>
      <AccountSection />
      {me && <GroupLink profileId={me.id} always />}
      <BackupSection />
      <OthersSection />
      <RepeatsSection />
      <SpreadsheetSection />
      <GarageSection />
      <LibrarySection />
      <section className="card">
        <h2>This device</h2>
        <dl className="facts">
          <dt>Installed</dt>
          <dd>{standalone ? 'Yes, from the home screen' : 'No, running in the browser'}</dd>
          <dt>Storage</dt>
          <dd>{storageLabel(persisted)}</dd>
          <dt>Version</dt>
          <dd>{new Date(__APP_BUILD__).toLocaleString()}</dd>
        </dl>
      </section>
      {!standalone && (
        <section className="card">
          <h2>Install on iPhone</h2>
          <ol className="steps">
            <li>Open this page in Safari.</li>
            <li>Tap Share, then Add to Home Screen.</li>
            <li>Open Wigwam531 from the home screen from now on.</li>
          </ol>
        </section>
      )}
    </>
  )
}
