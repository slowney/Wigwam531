import { Link } from 'react-router'
import { canConnect, loadAccountStatus, needsAttention, type AccountStatus } from '../db/account.ts'
import { agoText } from './format.ts'
import { useLive, useNow } from './hooks.ts'

/** How the backup is doing, in a few words. */
export function statusLine(s: AccountStatus, now: number): string {
  if (s.stopped === 'signedOut') return 'Signed out, so nothing is being saved to it'
  if (s.stopped === 'trialOver') return 'The trial is over, so nothing is being saved to it'
  if (s.waiting > 0) return `${s.waiting} ${s.waiting === 1 ? 'change' : 'changes'} waiting for a connection`
  return s.savedAt === undefined ? 'On' : `Everything saved ${agoText(s.savedAt, now)}`
}

export function AccountSection() {
  const status = useLive(() => loadAccountStatus(), [])
  const now = useNow(30_000)
  if (!canConnect || status === undefined) return null
  if (status === null) {
    return (
      <section className="card">
        <h2>Automatic backup</h2>
        <p className="muted small">
          Off. Turn it on and every set is copied to an account of yours as you log it, so a lost phone or a deleted app
          doesn't take your training with it.
        </p>
        <Link to="/settings/account" className="btn">
          Turn on
        </Link>
      </section>
    )
  }
  return (
    <section className="card">
      <h2>Automatic backup</h2>
      <ul className="list">
        <li>
          <Link to="/settings/account" className="list-row">
            <span className="grow stack">
              <span className={needsAttention(status, now) ? 'warn-text' : undefined}>{statusLine(status, now)}</span>
              <span className="muted small">{status.email}</span>
            </span>
            <span className="chev" aria-hidden="true">
              ›
            </span>
          </Link>
        </li>
      </ul>
    </section>
  )
}

/** On Home, only when it needs its owner to do something. */
export function AccountReminder() {
  const status = useLive(() => loadAccountStatus(), [])
  const now = useNow(15_000)
  // Just opened, it may only need a moment to send what's waiting.
  if (!status || !needsAttention(status, now) || (!status.stopped && performance.now() < 20_000)) return null
  return (
    <section className="backup-banner">
      <p className="no-margin small grow">
        {status.stopped
          ? `Automatic backup has stopped. ${statusLine(status, now)}.`
          : `Nothing has reached your account since ${agoText(status.savedAt ?? now, now)}. Open the app with a connection to catch up.`}
      </p>
      {status.stopped && (
        <Link to="/settings/account" className="btn btn-small">
          Fix it
        </Link>
      )}
    </section>
  )
}
