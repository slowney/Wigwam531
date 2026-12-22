import { liveQuery } from 'dexie'
import { exerciseName, findExercise } from '../data/exercises.ts'
import { NEWS_FOR, newBests, noticeText, type Notice, type NoticeKind } from '../engine/notices.ts'
import { same } from '../engine/same.ts'
import { trainingWith } from '../engine/together.ts'
import { SENDER } from './connection.ts'
import { db as defaultDb, getSetting, live, newId, ownFields, setSetting, type PhoneRow, type WigwamDb } from './db.ts'
import { loadGroupState, partId, placeFor, whosePart } from './group.ts'
import { loadOwner } from './owner.ts'
import { askForAddress, currentAddress, send as sendNow, type Address, type Send } from './push.ts'
import { loadDeloadWeekIds } from './weeks.ts'

// Notifications (see "Notifications" in docs/SYNC.md). A phone that wants them
// keeps a row in the group with its address and what it wants to hear about,
// which only that phone writes. Whoever's phone something happens on sends it
// to those addresses. What's still to be sent waits in settings, on this phone.

/** Goes up when older phones could no longer send to it. */
const PHONE_VERSION = 1

/** What this phone wants to be told, and where. Off again in another group, until it's chosen there. */
interface Choice {
  group?: string
  wants: NoticeKind[]
  address?: Address
}
const CHOICE = 'notices'
const choiceOf = (db: WigwamDb) => getSetting<Choice>(CHOICE, { wants: [] }, db)

/** A row is kept fresh, so that the ones of phones nobody uses any more can be told apart. */
const FRESHEN = 7 * 86_400_000
const FORGET = 60 * 86_400_000

const rowId = (realmId: string, address: Address, account: string) => partId(realmId, `phone-${address.id}`, account)

// ── This phone's own ───────────────────────────────────────────────────────

export interface Notices {
  /** `waiting`: in a group, but the server wouldn't take anything yet (see `placeFor`). */
  state: 'none' | 'waiting' | 'ready'
  leader?: string
  wants: NoticeKind[]
  /** This phone wants them, but has no address any more. */
  lost: boolean
  /** Whether the others hear of this person's new bests. */
  tellsBests: boolean
}

export async function loadNotices(profileId: string, db: WigwamDb = defaultDb): Promise<Notices> {
  const { group } = await loadGroupState(profileId, db)
  const place = await placeFor('phones', db)
  const choice = await choiceOf(db)
  const wants = place && choice.group === place.realmId ? choice.wants : []
  return {
    state: !group ? 'none' : place ? 'ready' : 'waiting',
    ...(group ? { leader: group.leader } : {}),
    wants,
    lost: wants.length > 0 && !choice.address,
    tellsBests: !(await db.profiles.get(profileId))?.quietBests,
  }
}

export const setTellsBests = async (profileId: string, tells: boolean, db: WigwamDb = defaultDb): Promise<void> => {
  await db.profiles.update(profileId, { quietBests: tells ? undefined : true })
}

/** What this phone wants to be told from now on. Without an address there's nowhere to send it. */
export async function setWants(wants: NoticeKind[], address: Address | undefined, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const place = await placeFor('phones', db)
  if (!place) throw new Error("You're not in a group that can do this yet.")
  await setSetting(CHOICE, { group: place.realmId, wants, ...(address ? { address } : {}) } satisfies Choice, db)
  await doNoticeWork(await noticeWork(db, now), db)
}

/** From a tap, since the phone may have to ask. */
export async function changeWants(wants: NoticeKind[], db: WigwamDb = defaultDb): Promise<void> {
  await setWants(wants, wants.length ? await askForAddress() : (await choiceOf(db)).address, db)
}

/** The address can change, or go, without anyone being told. So it's looked up again at every launch. */
export async function refreshAddress(address: Address | undefined, db: WigwamDb = defaultDb): Promise<void> {
  const { address: old, ...choice } = await choiceOf(db)
  if (same(old, address)) return
  const place = await placeFor('phones', db)
  await setSetting(CHOICE, { ...choice, ...(address ? { address } : {}) } satisfies Choice, db)
  if (!place || !old || old.id === address?.id) return
  const key = rowId(place.realmId, old, place.account)
  if (await db.phones.get(key)) await db.phones.delete(key)
}

export interface NoticeWork {
  put?: PhoneRow
  drop: string[]
}

/** Whether this phone's row in the group is as it should be. */
export async function noticeWork(db: WigwamDb = defaultDb, now = Date.now()): Promise<NoticeWork> {
  const place = await placeFor('phones', db)
  if (!place) return { drop: [] }
  const { group, wants, address } = await choiceOf(db)
  const own = (await db.phones.toArray()).filter((p) => p.realmId === place.realmId && whosePart(p) === place.account)
  const id = address && rowId(place.realmId, address, place.account)
  const wanted = id !== undefined && group === place.realmId && wants.length > 0
  const drop = own.filter((p) => (p.id === id ? !wanted : now - p.at > FORGET)).map((p) => p.id)
  if (!wanted || !address) return { drop }
  const { endpoint, p256dh, auth } = address
  const put: PhoneRow = { id, realmId: place.realmId, at: now, version: PHONE_VERSION, endpoint, p256dh, auth, wants }
  const shown = own.find((p) => p.id === id)
  const fresh = shown && now - shown.at < FRESHEN && same({ ...ownFields(shown), at: now }, ownFields(put))
  return { drop, ...(fresh ? {} : { put }) }
}

/** The group's, so it's never saved together with anyone's training. */
export async function doNoticeWork(work: NoticeWork, db: WigwamDb = defaultDb): Promise<void> {
  if (work.drop.length) await db.phones.bulkDelete(work.drop)
  if (work.put) await db.phones.put(work.put)
}

// ── Telling the others ─────────────────────────────────────────────────────

interface Outgoing {
  id: string
  kind: NoticeKind
  /** The one it's for. Everyone, if it isn't said. */
  to?: string
  /** People who know already. */
  not: string[]
  title: string
  body: string
  /** The screen it opens. */
  screen: string
  at: number
  /** Phones that have it. */
  sent: string[]
}
interface Outbox {
  waiting: Outgoing[]
  /** The last workout whose bests were told: finishing it again isn't news. */
  told?: string
}
const OUTBOX = 'noticesToSend'
const outbox = (db: WigwamDb) => getSetting<Outbox>(OUTBOX, { waiting: [] }, db)
const changeOutbox = (change: (box: Outbox) => Outbox, db: WigwamDb) =>
  db.transaction('rw', db.settings, async () => setSetting(OUTBOX, change(await outbox(db)), db))

interface Telling {
  to?: string
  not?: string[]
  workout?: string
}

/**
 * Puts it with what's to be sent. It never fails: whatever it's about is done
 * by now, and someone not hearing of it doesn't undo that.
 */
export async function tell(notice: Notice, { to, not = [], workout }: Telling, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  if (!SENDER) return
  try {
    const me = (await loadOwner(db)).me
    if (!me || !(await placeFor('phones', db))) return
    const screen = notice.kind === 'bests' ? '/group' : '/challenges'
    const one: Outgoing = { id: newId(), kind: notice.kind, not, ...noticeText(me.name, notice), screen, at: now, sent: [], ...(to ? { to } : {}) }
    await changeOutbox((box) => ({ ...box, waiting: [...box.waiting, one], ...(workout ? { told: workout } : {}) }), db)
  } catch (e) {
    console.error('Telling the others failed', e)
  }
}

export const liftFor = (exerciseId: string, name?: string): string => (findExercise(exerciseId) ? exerciseName(exerciseId) : (name ?? 'a lift'))

/** Tells the group about this workout's new bests, on the lifts it sees anyway. Once, however many there are. */
export async function tellBests(sessionId: string, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  if (!SENDER) return
  const me = (await loadOwner(db)).me
  const place = await placeFor('phones', db)
  const session = await db.sessions.get(sessionId)
  if (!me || me.quietBests || !place || !session?.participants.includes(me.id) || (await outbox(db)).told === sessionId) return
  const card = await db.cards.get(`${place.realmId}/${place.account}`)
  const lifts = card?.lifts ?? []
  const history = (await Promise.all(lifts.map((l) => db.sets.where('[profileId+exerciseId]').equals([me.id, l.exerciseId]).toArray()))).flat()
  const found = newBests(history, sessionId, lifts.map((l) => l.exerciseId), await loadDeloadWeekIds(me.id, db))
  if (found.length === 0) return
  const others = (await db.nowTraining.toArray()).filter((r) => r.realmId === place.realmId && r.profileId !== me.id)
  // They were there.
  const not = trainingWith({ workout: session.id, joined: session.joined }, others).map((r) => r.id.slice(r.realmId.length + 1))
  const bests = found.map((s) => ({ lift: liftFor(s.exerciseId, lifts.find((l) => l.exerciseId === s.exerciseId)?.name), weight: s.weight, reps: s.reps }))
  await tell({ kind: 'bests', bests }, { not, workout: sessionId }, db, now)
}

/** The app's own address, for what a tap on it opens. */
const home = () => (typeof location === 'undefined' ? 'https://example.com/' : new URL(import.meta.env.BASE_URL, location.origin).href)

/** The first two lines are how newer iPhones know to show it by themselves. Others go through public/push.js. */
const messageOf = ({ id, title, body, screen }: Pick<Outgoing, 'id' | 'title' | 'body' | 'screen'>): string =>
  JSON.stringify({ web_push: 8030, notification: { title, body, tag: id, navigate: `${home()}#${screen}` } })

/** Sends what's waiting. What doesn't get through stays for the next time, until it's old news. */
export async function sendNotices(db: WigwamDb = defaultDb, now = Date.now(), send: Send = sendNow): Promise<void> {
  const { waiting } = await outbox(db)
  const place = await placeFor('phones', db)
  for (const one of waiting) {
    const lasts = NEWS_FOR[one.kind]
    const phones = (await db.phones.toArray()).filter((p) => {
      const account = whosePart(p)
      const meant = one.to ? one.to === account : account !== place?.account && !one.not.includes(account)
      return meant && p.realmId === place?.realmId && p.wants.includes(one.kind) && p.version <= PHONE_VERSION && now - p.at < FORGET && !one.sent.includes(p.id)
    })
    const old = now - one.at > lasts
    const sent = old
      ? []
      : await Promise.all(
          phones.map((p) =>
            send(p, messageOf(one), Math.round((one.at + lasts - now) / 1000)).then(
              () => p.id,
              () => undefined,
            ),
          ),
        )
    const done = old || !sent.includes(undefined)
    await changeOutbox(
      (box) => ({
        ...box,
        waiting: box.waiting.flatMap((o) => (o.id !== one.id ? [o] : done ? [] : [{ ...o, sent: [...o.sent, ...sent.filter((id) => id !== undefined)] }])),
      }),
      db,
    )
  }
}

/** To this phone itself, the whole way round, to see that it works. */
export async function tryOne(db: WigwamDb = defaultDb): Promise<void> {
  const { address } = await choiceOf(db)
  if (!address) throw new Error('Turn them on first.')
  await sendNow(address, messageOf({ id: 'try', title: 'It works', body: "This is how you'll hear from the others.", screen: '/group' }), 60)
}

/** Opening the app comes first. */
const START = 2_000

/** Keeps this phone's address up to date and sends what's waiting, for as long as the app is open. */
export function keepNotices(db: WigwamDb = defaultDb): void {
  if (!db.synced || !SENDER) return
  let working = Promise.resolve()
  const go = () => {
    working = working.then(() => sendNotices(db)).catch((e: unknown) => console.error('Notifications could not be sent', e))
  }
  const start = async () => {
    const { wants } = await choiceOf(db)
    // Asking again without a tap works as long as its owner said yes before.
    const address = await currentAddress()
      .then((found) => found ?? (wants.length && Notification.permission === 'granted' ? askForAddress() : undefined))
      .catch(() => undefined)
    await refreshAddress(address, db)
    liveQuery(live(() => noticeWork(db))).subscribe({
      next: (work) => {
        if (work.put || work.drop.length) void doNoticeWork(work, db).catch((e: unknown) => console.error('Notifications could not be set up', e))
      },
      error: (e: unknown) => console.error('Notifications could not be read', e),
    })
    liveQuery(live(async () => (await outbox(db)).waiting.map((o) => o.id).join())).subscribe({ next: (ids) => ids && go(), error: () => {} })
    window.addEventListener('online', go)
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && go())
  }
  setTimeout(() => void start().catch((e: unknown) => console.error('Notifications could not be set up', e)), START)
}

/** A notification tapped while the app is open: the page goes there itself, without loading again. */
export function followTaps(): void {
  navigator.serviceWorker?.addEventListener('message', (e: MessageEvent<{ goTo?: string } | undefined>) => {
    const to = e.data?.goTo
    if (to?.startsWith(home())) location.hash = new URL(to).hash
  })
}
