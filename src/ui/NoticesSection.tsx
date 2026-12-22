import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { SENDER } from '../db/connection.ts'
import { changeWants, loadNotices, setTellsBests, tryOne } from '../db/notices.ts'
import { pushState, type PushState } from '../db/push.ts'
import type { NoticeKind } from '../engine/notices.ts'
import { useAct } from './components/DuelSheets.tsx'
import { useLive } from './hooks.ts'

const KINDS: Array<{ kind: NoticeKind; label: string; hint: string }> = [
  { kind: 'challenges', label: 'Challenges', hint: 'Someone challenges you, answers you or quits, or your duel ends.' },
  { kind: 'bests', label: 'New bests', hint: 'Someone beats their best on a main lift. One message a workout at most.' },
]

const CANT: Record<Exclude<PushState, 'ready'>, string> = {
  browser: 'They only work in the app on your home screen, not in the browser.',
  tooOld: 'This phone needs an update first: they work from iOS 16.4.',
  blocked: "They're turned off for this app on your phone. Turn them on in the iPhone's Settings, under Notifications, then Wigwam531.",
}

/** What the phone allows can change while the app is in the background. */
function usePushState(): PushState {
  const [state, setState] = useState(pushState)
  useEffect(() => {
    const look = () => setState(pushState())
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  return state
}

/** On the group's page: what this phone hears about, and whether the others hear of your bests. */
export function NoticesSection({ profileId }: { profileId: string }) {
  const data = useLive(() => loadNotices(profileId), [profileId])
  const phone = usePushState()
  const { busy, act, said } = useAct()
  const [sent, setSent] = useState(false)
  if (!SENDER || !data || data.state === 'none') return null
  const { wants, lost } = data
  const toggle = (kind: NoticeKind, on: boolean) => {
    setSent(false)
    void act(() => changeWants(on ? [...wants, kind] : wants.filter((w) => w !== kind)))
  }
  return (
    <section className="card">
      <h2>Notifications</h2>
      {data.state === 'waiting' ? (
        <p className="muted small">
          Not yet: {data.leader ?? 'the leader'}'s phone has to have this version of the app and be opened once. Then it works here too.
        </p>
      ) : phone !== 'ready' ? (
        <p className={phone === 'blocked' && wants.length ? 'small warn-text' : 'muted small'}>{CANT[phone]}</p>
      ) : (
        <>
          <p className="muted small">What this phone tells you about, even when the app is closed.</p>
          {KINDS.map(({ kind, label, hint }) => (
            <label key={kind} className="toggle notice-kind">
              <input type="checkbox" checked={wants.includes(kind)} disabled={busy} onChange={(e) => toggle(kind, e.target.checked)} />
              <span className="grow stack">
                <span>{label}</span>
                <span className="muted small">{hint}</span>
              </span>
            </label>
          ))}
          {lost && <p className="small warn-text">This phone stopped getting them. That happens sometimes.</p>}
          {wants.length > 0 && (
            <button
              type="button"
              className="btn btn-quiet btn-small"
              disabled={busy}
              onClick={() => void act(() => (lost ? changeWants(wants) : tryOne())).then((done) => setSent(done && !lost))}
            >
              {lost ? 'Turn them back on' : 'Send me one to try'}
            </button>
          )}
          {sent && <p className="muted small no-margin">On its way.</p>}
        </>
      )}
      {said}
      <label className="toggle notice-kind notice-own">
        <input type="checkbox" checked={data.tellsBests} onChange={(e) => void setTellsBests(profileId, e.target.checked)} />
        <span className="grow stack">
          <span>Tell the others about my new bests</span>
          <span className="muted small">Goes to the ones who turned that on, once a workout at most. They can see your numbers here either way.</span>
        </span>
      </label>
    </section>
  )
}

/** On the challenges page, for someone who might miss an answer. */
export function NoticesHint({ profileId }: { profileId: string }) {
  const data = useLive(() => loadNotices(profileId), [profileId])
  if (!SENDER || data?.state !== 'ready' || data.wants.includes('challenges') || pushState() !== 'ready') return null
  return (
    <p className="muted small">
      Want to hear when someone challenges you or answers? <Link to="/group">Turn on notifications</Link>
    </p>
  )
}
