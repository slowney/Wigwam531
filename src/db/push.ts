import { SENDER } from './connection.ts'
import { seal, toText } from './seal.ts'

// This phone's address for notifications, and sending to someone else's. The
// address comes from the phone's maker, who also delivers: Apple, for an iPhone.

/** Where one phone gets its notifications, and what scrambles them so that only it can read them. */
export interface Address {
  /** Worked out from the rest, so a phone that gets a new address is a new one. */
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

/** `browser`: only the app on the home screen can have them. `blocked`: turned off in the phone's own settings. */
export type PushState = 'ready' | 'browser' | 'tooOld' | 'blocked'

export function pushState(): PushState {
  if (typeof Notification === 'undefined' || !('PushManager' in window) || !('serviceWorker' in navigator)) {
    return window.matchMedia('(display-mode: standalone)').matches ? 'tooOld' : 'browser'
  }
  return Notification.permission === 'denied' ? 'blocked' : 'ready'
}

const REOPEN = "This phone isn't ready for that yet. Close the app, open it again and try once more."

async function manager(): Promise<PushManager> {
  // There's none in the dev build, and it can take a moment the first time the app is opened.
  const none = new Promise<undefined>((done) => setTimeout(done, 5_000))
  const worker = await Promise.race([navigator.serviceWorker.ready, none])
  if (!worker) throw new Error(REOPEN)
  return worker.pushManager
}

async function addressOf(subscription: PushSubscription): Promise<Address> {
  const { endpoint } = subscription
  const [p256dh, auth] = [subscription.getKey('p256dh'), subscription.getKey('auth')]
  if (!p256dh || !auth) throw new Error(REOPEN)
  const id = toText(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))).slice(0, 16)
  return { id, endpoint, p256dh: toText(p256dh), auth: toText(auth) }
}

/** The address this phone has, if any. iOS sometimes takes it away without saying so. */
export async function currentAddress(): Promise<Address | undefined> {
  if (pushState() !== 'ready' || Notification.permission !== 'granted') return undefined
  const subscription = await (await manager()).getSubscription()
  return subscription ? addressOf(subscription) : undefined
}

/** Asks for one. The first time, the phone asks its owner, and only right after a tap. */
export async function askForAddress(): Promise<Address> {
  // Before anything else that takes time, or it no longer counts as being right after the tap.
  if ((await Notification.requestPermission()) !== 'granted') throw new Error("The phone said no, so notifications stay off. You can change that in the iPhone's Settings.")
  const push = await manager()
  const { key } = (await (await fetch(`${SENDER}/key`)).json()) as { key: string }
  const old = await push.getSubscription()
  const signed = old?.options.applicationServerKey
  if (old && signed && toText(signed) === key) return addressOf(old)
  await old?.unsubscribe()
  return addressOf(await push.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
}

export type Send = (to: Omit<Address, 'id'>, message: string, seconds: number) => Promise<void>

/** Hands a message over. Throws if it's worth trying again; a phone that's gone isn't. */
export const send: Send = async (to, message, seconds) => {
  const body = toText(await seal(message, to))
  // As plain text the browser doesn't ask for permission first, so it still goes out if the app is closed right after.
  const answer = await fetch(`${SENDER}/send`, { method: 'POST', body: JSON.stringify({ to: to.endpoint, body, ttl: seconds }), keepalive: true })
  if (!answer.ok) throw new Error(`The sender said ${answer.status}.`)
  const { status } = (await answer.json()) as { status: number }
  if (status === 429 || status >= 500) throw new Error(`The push service said ${status}.`)
}
