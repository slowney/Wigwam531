import { useState } from 'react'
import { Link } from 'react-router'
import { canConnect } from '../../db/account.ts'
import { claimPhone, type Owner } from '../../db/owner.ts'
import { BackupSection, RestoreSection } from '../BackupSection.tsx'
import { DemoButton } from '../components/DemoButton.tsx'
import { ChoiceList } from '../components/forms.tsx'
import { inPhoneBrowser, InstallSteps } from '../components/InstallSteps.tsx'
import { Mark } from '../Mark.tsx'

/** A new phone: start from nothing, or from a backup. */
export function Welcome() {
  return (
    <>
      <h1 className="wordmark">
        <Mark />
        <span>
          Wigwam<span className="wordmark-num">531</span>
        </span>
      </h1>
      {inPhoneBrowser() && (
        <section className="card">
          <h2>Put it on your home screen first</h2>
          <p className="muted small">
            The app there keeps its own training, apart from the browser's. Anything set up here would stay behind.
          </p>
          <InstallSteps />
        </section>
      )}
      <section className="card">
        <h2>Set up your training</h2>
        <p className="muted">Pick a program and enter your maxes. Everything can be changed later.</p>
        <Link to="/profile/new" className="btn btn-big">
          Get started
        </Link>
      </section>
      {canConnect && (
        <section className="card">
          <h2>Used it on another phone?</h2>
          <p className="muted small">If automatic backup was on, sign in and your training comes across.</p>
          <Link to="/settings/account" className="btn btn-quiet">
            Sign in
          </Link>
        </section>
      )}
      <RestoreSection />
      {import.meta.env.DEV && <DemoButton />}
    </>
  )
}

/**
 * Asked once, on a phone (or after restoring an old backup) that logged
 * several people. A workout that's going comes first.
 */
export function WhosePhone({ owner }: { owner: Owner }) {
  const [chosen, setChosen] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const name = owner.others.find((p) => p.id === chosen)?.name

  if (owner.training) {
    return (
      <>
        <h1>Workout in progress</h1>
        <p className="muted">Finish it as usual. After that, the app asks whose phone this is.</p>
        <Link to="/session" className="btn btn-big">
          Resume
        </Link>
      </>
    )
  }
  return (
    <>
      <h1>Whose phone is this?</h1>
      <p>Wigwam531 now keeps one person per phone, so it opens straight to your own training.</p>
      <section className="card">
        <ChoiceList
          label="Whose phone"
          value={chosen}
          onChange={setChosen}
          options={owner.others.map((p) => ({ value: p.id, title: p.name, ...(p.archived ? { description: 'Archived' } : {}) }))}
        />
        <p className="muted small">
          Nobody's training is deleted. Everyone else's stays on this phone, and Settings can save each of them a file to
          open on their own.
        </p>
        {error && <p className="error">{error}</p>}
        <button
          type="button"
          className="btn btn-big"
          disabled={!name || saving}
          onClick={() => {
            setSaving(true)
            claimPhone(chosen).catch((e: unknown) => {
              setError((e as Error).message)
              setSaving(false)
            })
          }}
        >
          {name ? `This is ${name}'s phone` : 'Pick someone'}
        </button>
      </section>
      <BackupSection />
    </>
  )
}
