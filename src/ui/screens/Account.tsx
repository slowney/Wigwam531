import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate } from 'react-router'
import {
  canConnect,
  forgetCode,
  loadAccountStatus,
  needsAttention,
  sendCode,
  sentCode,
  signInAgain,
  turnOff,
  visitAccount,
  whatBlocks,
  type AccountStatus,
  type Blocked,
  type Training,
  type Visit,
} from '../../db/account.ts'
import { loadGroupState } from '../../db/group.ts'
import { statusLine } from '../AccountSection.tsx'
import { BackLink, ConfirmButton, MenuItem, TextInput } from '../components/forms.tsx'
import { formatDate, listed } from '../format.ts'
import { useLive, useNow } from '../hooks.ts'

/** Turning automatic backup on, and everything about it once it is. */
export function Account() {
  const data = useLive(async () => ({ status: await loadAccountStatus(), blocked: await whatBlocks() }), [])
  if (!canConnect) return <Navigate to="/settings" replace />
  if (!data) return null
  const { status, blocked } = data
  const newPhone = !blocked.owned && blocked.others.length === 0
  return (
    <>
      <BackLink to={newPhone ? '/' : '/settings'} label={newPhone ? 'Back' : 'Settings'} />
      <h1>{newPhone && !status ? 'Sign in' : 'Automatic backup'}</h1>
      {status ? <Connected status={status} /> : <Connect blocked={blocked} newPhone={newPhone} />}
    </>
  )
}

function Connect({ blocked, newPhone }: { blocked: Blocked; newPhone: boolean }) {
  const { training, others, owned } = blocked
  const [visit, setVisit] = useState<Visit>()

  // Leaving halfway leaves nothing behind.
  const latest = useRef(visit)
  latest.current = visit
  useEffect(() => () => void latest.current?.cancel(), [])

  if (!owned && !newPhone) {
    return (
      <section className="card">
        <p>An account is for one person, so the app needs to know whose phone this is first.</p>
        <Link to="/" className="btn">
          Pick who
        </Link>
      </section>
    )
  }
  if (others.length > 0) {
    return (
      <section className="card">
        <p className="no-margin">
          {listed(others)} {others.length === 1 ? 'is' : 'are'} on this phone too, and an account is for one person. Save each
          of them a file and remove them first, under <strong>Also on this phone</strong> in Settings.
        </p>
      </section>
    )
  }
  if (training) {
    return (
      <section className="card">
        <p>Finish the workout first, so there's nothing half done to copy.</p>
        <Link to="/session" className="btn">
          Resume it
        </Link>
      </section>
    )
  }
  if (visit) return <Arrived visit={visit} onLeave={() => void visit.cancel().then(() => setVisit(undefined))} />
  const intro = (
    <section className="card">
      {newPhone ? (
        <p className="no-margin">Brings your training to this phone, from the account your other one saves to.</p>
      ) : (
        <>
          <p>
            Every set, TM, bodyweight and note is copied to your own account as you log it. On a new phone you sign in, and
            it's all there. It works the same with no signal, and catches up later.
          </p>
          <p className="muted small no-margin">
            The copy is kept by Dexie Cloud, a database service in the US, under your email address. The app never shows it to
            anyone else, but it isn't sealed off: whoever runs the garage's database can look it up, and someone technical enough
            might too.
          </p>
        </>
      )}
    </section>
  )
  return <SignIn intro={intro} submit="Continue" onCode={async (code) => setVisit(await visitAccount(code))} />
}

/** Email, then the code that was sent to it. A fixed email is for signing in again. */
function SignIn(props: { intro?: ReactNode; email?: string; submit: string; onCode: (code: string) => Promise<void> }) {
  const [sent, setSent] = useState(() => sentCode()?.email)
  const [email, setEmail] = useState(props.email ?? sent ?? '')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const waiting = sent !== undefined && (props.email === undefined || sent === props.email)

  async function run(work: () => Promise<void>) {
    setError(undefined)
    setBusy(true)
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const send = () =>
    run(async () => {
      await sendCode(email)
      setCode('')
      setSent(sentCode()?.email)
    })
  const submit = (work: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault()
    void work()
  }

  if (!waiting) {
    return (
      <>
        {props.intro}
        <form className="card" onSubmit={submit(send)}>
          {props.email === undefined ? (
            <TextInput
              label="Email"
              value={email}
              onChange={setEmail}
              placeholder="you@example.com"
              input={{ type: 'email', inputMode: 'email', autoComplete: 'email', autoCapitalize: 'none' }}
            />
          ) : (
            <p>
              A code goes to <strong>{props.email}</strong>.
            </p>
          )}
          {error && <p className="error">{error}</p>}
          <button type="submit" className="btn btn-big" disabled={busy || !email.trim()}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
          <p className="muted small">There's no password. You type the code once, and this phone stays signed in.</p>
        </form>
      </>
    )
  }
  // On its own, so the keyboard doesn't cover it.
  return (
    <form className="card" onSubmit={submit(() => run(() => props.onCode(code)))}>
      <p>
        Sent to <strong>{sent}</strong>. It can take a minute, and may land in junk mail.
      </p>
      <TextInput
        label="Code"
        value={code}
        onChange={setCode}
        input={{ autoComplete: 'one-time-code', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false }}
      />
      {error && <p className="error">{error}</p>}
      <button type="submit" className="btn btn-big" disabled={busy || !code.trim()}>
        {busy ? 'Signing in…' : props.submit}
      </button>
      <div className="actions">
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void send()}>
          Send a new code
        </button>
        {props.email === undefined && (
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy}
            onClick={() => {
              forgetCode()
              setSent(undefined)
              setError(undefined)
            }}
          >
            Change email
          </button>
        )}
      </div>
    </form>
  )
}

const summary = (t: Training) =>
  `${t.workouts} ${t.workouts === 1 ? 'workout' : 'workouts'}${t.lastAt === undefined ? '' : `, the last on ${formatDate(t.lastAt)}`}`

/** Signed in, and looking at what's there. Most people only see this for a moment. */
function Arrived({ visit, onLeave }: { visit: Visit; onLeave: () => void }) {
  const { found, email } = visit
  const [error, setError] = useState<string>()
  const [working, setWorking] = useState<string>()

  async function finish(doing: string, work: () => Promise<void>, next?: string) {
    setError(undefined)
    setWorking(doing)
    try {
      await work()
      if (next) location.hash = next
      // The other database only opens with the app.
      location.reload()
    } catch (e) {
      setError((e as Error).message)
      setWorking(undefined)
    }
  }
  const upload = () => finish('Copying your training, then checking all of it arrived…', visit.keepPhones)
  const download = () => finish('Getting your training…', visit.keepAccounts, found.phone ? undefined : '/')

  // Nothing to ask: it goes up, or it comes down.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (found.kind === 'new') void upload()
    if (found.kind === 'ready') void download()
  })

  const leave = (
    <button type="button" className="btn btn-quiet" onClick={onLeave}>
      Use a different email
    </button>
  )
  const card = (children: ReactNode) => (
    <section className="card">
      {children}
      {error && <p className="error">{error}</p>}
    </section>
  )
  if (working) {
    return card(
      <>
        <p>{working}</p>
        <p className="muted small no-margin">Keep the app open. It only takes a moment.</p>
      </>,
    )
  }
  if (found.kind === 'empty') {
    return card(
      <>
        <p>
          Nothing is saved under <strong>{email}</strong> yet. If you've used the app before, check that it's the same address.
        </p>
        <button type="button" className="btn btn-big" onClick={() => void finish('Setting up…', visit.keepAccounts, '/profile/new')}>
          Start fresh with this email
        </button>
        <div className="actions">{leave}</div>
      </>,
    )
  }
  if (found.kind === 'someoneElse') {
    return card(
      <>
        <p>
          <strong>{email}</strong> already holds {found.account!.name}'s training ({summary(found.account!)}), and this phone has{' '}
          {found.phone!.name}'s. They can't share an account. Nothing was changed.
        </p>
        {leave}
      </>,
    )
  }
  if (found.kind === 'both') {
    const newer = (found.phone!.lastAt ?? 0) >= (found.account!.lastAt ?? 0)
    return card(
      <>
        <p>Your account and this phone don't have the same training. Which should be kept?</p>
        <dl className="facts">
          <dt>This phone</dt>
          <dd>{summary(found.phone!)}</dd>
          <dt>Your account</dt>
          <dd>{summary(found.account!)}</dd>
        </dl>
        <p className="muted small">
          {summary(found.phone!) === summary(found.account!) &&
            "The workouts look the same, so it's something smaller: a set you fixed, a TM, your bodyweight or a setting. "}
          The other one is replaced, here and on any other phone of yours. If you're not sure, save a backup in Settings first.
        </p>
        <div className="actions">
          <ConfirmButton
            primary={newer}
            label="Keep this phone's"
            confirmLabel="Tap again to replace the account's"
            onConfirm={() => void upload()}
          />
          <ConfirmButton
            primary={!newer}
            label="Keep the account's"
            confirmLabel="Tap again to replace this phone's"
            onConfirm={() => void download()}
          />
        </div>
      </>,
    )
  }
  // Only seen if it failed: these two start by themselves.
  return card(
    <div className="actions">
      <button type="button" className="btn" onClick={() => void (found.kind === 'new' ? upload() : download())}>
        Try again
      </button>
      {leave}
    </div>,
  )
}

function Connected({ status }: { status: AccountStatus }) {
  const now = useNow(15_000)
  const inGroup = useLive(async () => (await loadGroupState('')).group !== undefined, [])
  const [error, setError] = useState<string>()
  const [working, setWorking] = useState(false)

  function off(erase: boolean) {
    setError(undefined)
    setWorking(true)
    turnOff(erase).then(
      () => location.reload(),
      (e: unknown) => {
        setError((e as Error).message)
        setWorking(false)
      },
    )
  }

  return (
    <>
      <section className="card">
        <p className={needsAttention(status, now) ? 'warn-text' : undefined}>{statusLine(status, now)}.</p>
        <dl className="facts">
          <dt>Account</dt>
          <dd>{status.email}</dd>
          {status.daysLeft !== undefined && (
            <>
              <dt>Trial</dt>
              <dd>
                {status.daysLeft} {status.daysLeft === 1 ? 'day' : 'days'} of use left
              </dd>
            </>
          )}
        </dl>
        {(status.stopped === 'trialOver' || status.daysLeft !== undefined) && (
          <p className="muted small">
            The server gives a new address a trial. Whoever runs it for the garage can give this one a permanent place.
            {status.stopped && ' Until then, everything you log stays safe on this phone.'}
          </p>
        )}
      </section>

      {status.stopped === 'signedOut' && (
        <>
          <p>Sign in again to carry on. Nothing is lost: what you've logged is on this phone, and goes up once you're in.</p>
          <SignIn email={status.email} submit="Sign in" onCode={(code) => signInAgain(code).then(() => location.reload())} />
        </>
      )}

      <section className="card">
        <h2>Turn it off</h2>
        {working ? (
          <p className="no-margin">Bringing everything back to this phone…</p>
        ) : (
          <div className="menu">
            <MenuItem
              label="Turn off"
              hint={`Your training stays on this phone. The copy in your account stays too, but stops being updated.${inGroup ? ' Your group keeps seeing your last numbers, unless you leave it first.' : ''}`}
              confirm="Tap again to turn it off"
              onClick={() => off(false)}
            />
            <MenuItem
              label="Turn off and delete the copy"
              hint={`Your training stays on this phone only. Any other phone signed in to your account loses it.${inGroup ? ' You leave your group too, or end it if you lead it.' : ''}`}
              confirm="Tap again to delete the account's copy"
              onClick={() => off(true)}
            />
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </section>
    </>
  )
}
