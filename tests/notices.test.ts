import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportBackup } from '../src/db/backup.ts'
import { acceptDuel, askDuel, declineDuel, loadChallenges, quitDuel } from '../src/db/challenges.ts'
import { acceptInvitation, createGroup, endGroup, invite, leaveGroup, removeFromGroup } from '../src/db/group.ts'
import { loadNotices, refreshAddress, sendNotices, setTellsBests, setWants, tellBests } from '../src/db/notices.ts'
import type { Address, Send } from '../src/db/push.ts'
import { seal, toBytes, toText } from '../src/db/seal.ts'
import { logSet, setFromPlan } from '../src/db/logging.ts'
import { finishSession, startSession } from '../src/db/sessions.ts'
import { joinWorkout, loadTogether } from '../src/db/together.ts'
import { newBests, noticeText, type NoticeKind } from '../src/engine/notices.ts'
import type { HistorySet } from '../src/engine/session.ts'
import pushFile from '../public/push.js?raw'
import worker, { type Env } from '../sender/worker.ts'
import { Garage, type GaragePhone } from './garage.ts'
import { doWorkout, lifts, planFor } from './helpers.ts'

const DAY = 86_400_000
const HOUR = 3_600_000

describe('how a notification reads', () => {
  it.each([
    ['asked', 'Kim challenges you to a duel', 'Bench press. Say yes with a goal of your own.'],
    ['yes', 'Kim said yes', 'Your duel on Bench press is on.'],
    ['no', 'Kim said no', 'No duel on Bench press this time.'],
    ['quit', 'Kim quit your duel', "Bench press. It's a win for you."],
    ['over', 'Your duel with Kim is over', 'Bench press. Open the app to see how it ended.'],
  ] as const)('%s', (event, title, body) => {
    expect(noticeText('Kim', { kind: 'challenges', event, lift: 'Bench press' })).toEqual({ title, body })
  })

  it('says how a duel ended, from the side of whoever reads it', () => {
    const ended = { kind: 'challenges', event: 'result', lift: 'Squat', yours: '300 of 290', theirs: 'no sets' } as const
    expect(noticeText('Kim', { ...ended, outcome: 'win' })).toEqual({ title: 'You won your duel with Kim', body: 'Squat. You: 300 of 290. Kim: no sets.' })
    expect(noticeText('Kim', { ...ended, outcome: 'loss' }).title).toBe('Kim won your duel')
    expect(noticeText('Kim', { ...ended, outcome: 'tie' }).title).toBe('Your duel with Kim is a tie')
  })

  it('puts all of a workout in one', () => {
    const bench = { lift: 'Bench Press', weight: 245, reps: 3 }
    expect(noticeText('Kim', { kind: 'bests', bests: [bench] })).toEqual({ title: 'Kim: new best', body: 'Bench Press 245 × 3' })
    expect(noticeText('Kim', { kind: 'bests', bests: [bench, { lift: 'Squat', weight: 315, reps: 5 }] })).toEqual({
      title: 'Kim: 2 new bests',
      body: 'Bench Press 245 × 3, Squat 315 × 5',
    })
  })
})

describe('the new bests of a workout', () => {
  let n = 0
  const set = (sessionId: string, weight: number, reps: number, more: Partial<HistorySet> = {}): HistorySet => ({
    id: String(++n),
    exerciseId: 'squat',
    sessionId,
    weight,
    reps,
    warmup: false,
    at: n,
    prescribedReps: 1,
    amrap: true,
    ...more,
  })
  const found = (history: HistorySet[], quiet: string[] = []) => newBests(history, 'now', ['squat'], new Set(quiet)).map((s) => [s.weight, s.reps])

  it('is the best set of each lift, once', () => {
    expect(found([set('old', 200, 3), set('now', 205, 5), set('now', 210, 6), set('now', 190, 8)])).toEqual([[210, 6]])
  })

  it('has nothing for a first time, doing only what the plan says, a deload, or another lift', () => {
    expect(found([set('now', 205, 5)])).toEqual([])
    expect(found([set('old', 200, 3), set('now', 225, 3, { prescribedReps: 3 })])).toEqual([])
    expect(found([set('old', 200, 3), set('now', 225, 5, { weekId: 'light' })], ['light'])).toEqual([])
    expect(found([set('old', 200, 3), set('now', 225, 5, { exerciseId: 'curl' })])).toEqual([])
  })
})

describe('scrambling', () => {
  const P256 = { name: 'ECDH', namedCurve: 'P-256' }
  const point = (text: string) => ({ x: toText(toBytes(text).slice(1, 33)), y: toText(toBytes(text).slice(33)) })
  const pair = async (publicText: string, d: string) => ({
    publicKey: await crypto.subtle.importKey('raw', toBytes(publicText), P256, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d, ...point(publicText) }, P256, true, ['deriveBits']),
  })

  it('gives exactly what the standard does for its example (RFC 8291)', async () => {
    const keys = await pair(
      'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
      'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    )
    const to = {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    }
    const sealed = await seal('When I grow up, I want to be a watermelon', to, { keys, salt: toBytes('DGv6ra1nlYgDCS1FRnbzlw') })
    expect(toText(sealed)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    )
  })
})

describe('the sender', () => {
  const PAGE = 'https://slowney.github.io/Wigwam531/'
  const APPLE = 'https://web.push.apple.com/abc'
  let env: Env
  const passed: Array<{ url: string; init: RequestInit }> = []
  let answer = 201

  beforeEach(async () => {
    const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair
    env = { VAPID: JSON.stringify(await crypto.subtle.exportKey('jwk', keys.privateKey)), PAGES: `${PAGE} http://localhost:5173/x/` }
    passed.length = 0
    answer = 201
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
      passed.push({ url: String(url), init })
      return new Response(null, { status: answer })
    })
  })
  afterEach(() => void vi.unstubAllGlobals())

  const post = (message: unknown, origin = 'https://slowney.github.io') =>
    worker.fetch(new Request('https://sender.example/send', { method: 'POST', headers: { Origin: origin }, body: JSON.stringify(message) }), env)

  it('passes a message on as it came, signed with the key it gives out', async () => {
    const { key } = (await (await worker.fetch(new Request('https://sender.example/key'), env)).json()) as { key: string }
    const response = await post({ to: APPLE, body: 'c2VhbGVk', ttl: 3600 })
    expect(await response.json()).toEqual({ status: 201 })
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://slowney.github.io')
    const [{ url, init }] = passed as [{ url: string; init: RequestInit }]
    const headers = new Headers(init.headers)
    expect(url).toBe(APPLE)
    expect(new TextDecoder().decode(init.body as Uint8Array)).toBe('sealed')
    expect(headers.get('TTL')).toBe('3600')
    expect(headers.get('Content-Encoding')).toBe('aes128gcm')

    const [, said, sign, k] = /^vapid t=(.+)\.([\w-]+), k=([\w-]+)$/.exec(headers.get('Authorization')!)!
    expect(k).toBe(key)
    const claims = JSON.parse(new TextDecoder().decode(toBytes(said!.split('.')[1]!)))
    expect(claims).toMatchObject({ aud: 'https://web.push.apple.com', sub: PAGE })
    // Apple refuses more than a day.
    expect(claims.exp - Date.now() / 1000).toBeLessThan(86_400)
    const check = await crypto.subtle.importKey('raw', toBytes(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, check, toBytes(sign!), new TextEncoder().encode(said))).toBe(true)
  })

  it('only reaches push services', async () => {
    for (const to of [
      'https://example.com/',
      'http://web.push.apple.com/abc',
      'https://web.push.apple.com.example.com/',
      'https://web.push.apple.com:8443/',
      'https://user@web.push.apple.com/',
      'https://localhost/',
      'not an address',
      undefined,
    ]) {
      expect((await post({ to, body: 'c2VhbGVk', ttl: 60 })).status).toBe(400)
    }
    for (const to of ['https://fcm.googleapis.com/fcm/send/x', 'https://wns2-am3p.notify.windows.com/w/?token=x', 'https://updates.push.services.mozilla.com/x']) {
      expect((await post({ to, body: 'c2VhbGVk', ttl: 60 })).status).toBe(200)
    }
    expect(passed).toHaveLength(3)
  })

  it('only takes messages from the app, and nothing that is not one', async () => {
    expect((await post({ to: APPLE, body: 'c2VhbGVk' }, 'https://example.com')).status).toBe(403)
    expect((await post({ to: APPLE, body: '<not scrambled>' })).status).toBe(400)
    expect((await post({ to: APPLE, body: 'x'.repeat(7000) })).status).toBe(400)
    expect((await post(null)).status).toBe(400)
    expect((await worker.fetch(new Request('https://sender.example/'), env)).status).toBe(404)
    expect(passed).toEqual([])
  })

  it('tells what the push service said', async () => {
    answer = 410
    expect(await (await post({ to: APPLE, body: 'c2VhbGVk' })).json()).toEqual({ status: 410 })
    vi.stubGlobal('fetch', () => Promise.reject(new Error('no')))
    expect((await post({ to: APPLE, body: 'c2VhbGVk' })).status).toBe(502)
  })
})

describe('showing one', () => {
  type Handler = (event: Record<string, unknown>) => void
  function worker(open: Array<Record<string, unknown>> = []) {
    const on: Record<string, Handler> = {}
    const shown: unknown[] = []
    const opened: string[] = []
    const self = {
      addEventListener: (name: string, handler: Handler) => (on[name] = handler),
      registration: { scope: 'https://x.test/app/', showNotification: async (...args: unknown[]) => void shown.push(args) },
      clients: { matchAll: async () => open, openWindow: async (url: string) => void opened.push(url) },
    }
    new Function('self', pushFile)(self)
    const send = async (name: string, event: Record<string, unknown>) => {
      let wait: unknown
      on[name]!({ ...event, waitUntil: (p: unknown) => (wait = p) })
      await wait
    }
    return { send, shown, opened }
  }

  it('shows what came in, and something whatever comes in', async () => {
    const { send, shown } = worker()
    const notification = { title: 'Kim: new best', body: 'Squat 300 × 3', tag: 'a', navigate: 'https://x.test/app/#/group' }
    await send('push', { data: { json: () => ({ web_push: 8030, notification }) } })
    await send('push', { data: null })
    // A newer iPhone shows it by itself. Anything from here would take its place.
    await send('push', { data: null, notification })
    expect(shown).toMatchObject([
      ['Kim: new best', { body: 'Squat 300 × 3', tag: 'a', data: { navigate: 'https://x.test/app/#/group' } }],
      ['Wigwam531', {}],
    ])
  })

  it('opens the app, or leaves going there to a page that is open', async () => {
    const tapped = { notification: { close: () => {}, data: { navigate: 'https://x.test/app/#/group' } } }
    const closed = worker()
    await closed.send('notificationclick', tapped)
    expect(closed.opened).toEqual(['https://x.test/app/#/group'])
    const said: unknown[] = []
    const open = worker([{ postMessage: (m: unknown) => said.push(m), focus: async () => {} }])
    await open.send('notificationclick', tapped)
    expect(open.opened).toEqual([])
    expect(said).toEqual([{ goTo: 'https://x.test/app/#/group' }])
  })
})

// ── Between phones ─────────────────────────────────────────────────────────

const NOW = 1_780_000_000_000
let clock = NOW
let garage: Garage
let ann: GaragePhone
let bo: GaragePhone
let cy: GaragePhone
let group: string
/** What reached each phone, by the name in its address. */
let got: Record<string, string[]>
/** Phones that can't be reached. */
let down: Set<string>

const address = (name: string): Address => ({ id: `id-${name}`, endpoint: `https://web.push.apple.com/${name}`, p256dh: 'p', auth: 'a' })
const deliver: Send = async (to, message) => {
  const name = to.endpoint.split('/').at(-1)!
  if (down.has(name)) throw new Error('no')
  const { web_push, notification } = JSON.parse(message)
  expect(web_push).toBe(8030)
  expect(notification.navigate).toMatch(/^https:\/\/.+#\/(challenges|group)$/)
  ;(got[name] ??= []).push(`${notification.title}. ${notification.body}`)
}
const meet = (...phones: GaragePhone[]) => garage.meet(clock, ...(phones.length ? phones : [ann, bo, cy]))
const send = async (...phones: GaragePhone[]) => {
  for (const p of phones.length ? phones : [ann, bo, cy]) await sendNotices(p.db, clock, deliver)
}
const turnOn = (phone: GaragePhone, name: string, ...wants: NoticeKind[]) => setWants(wants, address(name), phone.db, clock)
const phonesIn = () => garage.rows('phones').map((r) => (r['endpoint'] as string).split('/').at(-1)).sort()

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  clock = NOW
  got = {}
  down = new Set()
  garage = new Garage()
  ann = await garage.person('Ann', lifts(200, 250, 120, 300))
  bo = await garage.person('Bo', lifts(150, 200, 100, 250))
  cy = await garage.person('Cy', lifts(150, 200, 100, 250))
  for (const p of [ann, bo, cy]) await doWorkout(p.db, [{ profileId: p.me, dayId: 'd1', star: 3 }], clock - 7 * DAY)
  group = await createGroup('Garage', ann.db)
  for (const [name, p] of [['Bo', bo], ['Cy', cy]] as const) await invite(group, { name, email: p.account }, ann.db)
  await meet()
  for (const p of [bo, cy]) await acceptInvitation(group, p.db)
  await meet()
})
afterEach(() => {
  vi.useRealTimers()
  expect(garage.refused).toBe(0)
})

describe('turning them on', () => {
  it('shares where to send, and takes it away again', async () => {
    expect(await loadNotices(bo.me, bo.db)).toEqual({ state: 'ready', leader: 'Ann', wants: [], lost: false, tellsBests: true })
    await turnOn(bo, 'bo', 'challenges')
    await meet()
    expect(phonesIn()).toEqual(['bo'])
    expect((await loadNotices(bo.me, bo.db)).wants).toEqual(['challenges'])
    await turnOn(bo, 'bo')
    await meet()
    expect(phonesIn()).toEqual([])
  })

  it('keeps someone’s two phones apart', async () => {
    await turnOn(bo, 'bo', 'challenges')
    await meet()
    await turnOn(bo, 'tablet', 'bests')
    await meet()
    expect(phonesIn()).toEqual(['bo', 'tablet'])
  })

  it('goes with whoever leaves, is taken out, or when the group ends, and is off in the next group', async () => {
    for (const [p, name] of [[ann, 'ann'], [bo, 'bo'], [cy, 'cy']] as const) await turnOn(p, name, 'bests')
    await meet()
    await leaveGroup(group, bo.db)
    await meet()
    expect(phonesIn()).toEqual(['ann', 'cy'])
    await removeFromGroup(group, { account: cy.account }, ann.db)
    await meet()
    expect(phonesIn()).toEqual(['ann'])
    await endGroup(group, ann.db)
    await meet()
    expect(phonesIn()).toEqual([])
    expect((await loadNotices(ann.me, ann.db)).state).toBe('none')
    await createGroup('Another', ann.db)
    await meet()
    expect(await loadNotices(ann.me, ann.db)).toMatchObject({ state: 'ready', wants: [] })
    expect(phonesIn()).toEqual([])
  })

  it('waits for the leader’s phone to let someone invited by an older version', async () => {
    for (const m of garage.rows('members')) if (m['email'] === bo.account) m['permissions'] = { add: ['cards', 'nowTraining', 'challenges'] }
    await garage.sync(bo)
    expect((await loadNotices(bo.me, bo.db)).state).toBe('waiting')
    await expect(turnOn(bo, 'bo', 'bests')).rejects.toThrow("You're not in a group that can do this yet.")
    await meet()
    expect((await loadNotices(bo.me, bo.db)).state).toBe('ready')
  })

  it('notices when the phone has a new address, or none', async () => {
    await turnOn(bo, 'bo', 'bests')
    await meet()
    await refreshAddress(address('bo-2'), bo.db)
    await meet()
    expect(phonesIn()).toEqual(['bo-2'])
    await refreshAddress(undefined, bo.db)
    await meet()
    expect(phonesIn()).toEqual([])
    expect(await loadNotices(bo.me, bo.db)).toMatchObject({ wants: ['bests'], lost: true })
  })

  it('freshens a phone that is used once a week at most, and forgets one that is not', async () => {
    await turnOn(bo, 'old', 'bests')
    await meet()
    clock += HOUR
    await turnOn(bo, 'bo', 'bests')
    await meet()
    const at = () => garage.rows('phones').map((r) => r['at'])
    expect(at()).toEqual([NOW, NOW + HOUR])
    clock += 8 * DAY
    await meet()
    expect(at()).toEqual([NOW, clock])
    clock += 60 * DAY
    await meet()
    expect(phonesIn()).toEqual(['bo'])
  })

  it('stays out of backups', async () => {
    await turnOn(bo, 'bo', 'bests')
    expect(Object.keys((await exportBackup(bo.db)).tables)).not.toContain('phones')
  })
})

describe('what someone is told', () => {
  const endsAt = NOW + 60 * DAY
  const ask = () => askDuel({ to: bo.account, exerciseId: 'bench-press', goal: 240, endsAt }, ann.db, clock)
  beforeEach(async () => {
    await turnOn(ann, 'ann', 'challenges', 'bests')
    await turnOn(bo, 'bo', 'challenges')
    await turnOn(cy, 'cy', 'challenges', 'bests')
    await meet()
  })

  it('goes to the two in a duel, and nobody else', async () => {
    const id = await ask()
    await send()
    expect(got).toEqual({ bo: ['Ann challenges you to a duel. Bench press. Say yes with a goal of your own.'] })
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await send()
    expect(got['ann']).toEqual(['Bo said yes. Your duel on Bench press is on.'])
    await meet()
    await quitDuel(id, ann.db, ++clock)
    await quitDuel(id, ann.db, ++clock)
    await meet()
    await send()
    expect(got['bo']!.slice(1)).toEqual(["Ann quit your duel. Bench press. It's a win for you."])
    expect(got['ann']).toHaveLength(1)
    expect(got['cy']).toBeUndefined()
  })

  it('says when someone turns it down', async () => {
    const id = await ask()
    await meet()
    await declineDuel(id, bo.db, ++clock)
    await declineDuel(id, bo.db, ++clock)
    await send()
    expect(got['ann']).toEqual(['Bo said no. No duel on Bench press this time.'])
  })

  it('says a duel is over, and then how it ended, each to the one who does not know', async () => {
    const id = await ask()
    await meet()
    await acceptDuel(id, 180, bo.db, ++clock)
    await meet()
    await send()
    got = {}
    // They're used in the meantime, so they aren't forgotten.
    clock = endsAt - DAY
    await meet()
    clock = endsAt + HOUR
    await meet(ann)
    await meet(ann)
    await send()
    expect(got).toEqual({ bo: ['Your duel with Ann is over. Bench press. Open the app to see how it ended.'] })
    clock += HOUR
    await meet(bo)
    await meet()
    await send()
    expect(got['ann']).toEqual(['Your duel with Bo is a tie. Bench press. You: no sets. Bo: no sets.'])
    expect(got['bo']).toHaveLength(1)
    expect((await loadChallenges(bo.me, bo.db)).results).toHaveLength(1)
  })

  it('keeps trying for as long as it is news, and never sends one twice', async () => {
    await turnOn(bo, 'tablet', 'challenges')
    await meet()
    await ask()
    down.add('bo')
    await send()
    await send()
    expect(got).toEqual({ tablet: [expect.stringContaining('Ann challenges you')] })
    down.clear()
    await send()
    await send()
    expect(got['bo']).toHaveLength(1)
    expect(got['tablet']).toHaveLength(1)

    down.add('bo')
    got = {}
    await askDuel({ to: bo.account, exerciseId: 'squat', goal: 300, endsAt }, ann.db, clock)
    await send()
    clock += 3 * DAY
    down.clear()
    await send()
    expect(got['bo']).toBeUndefined()
  })

  it('is each other person’s new bests, once a workout', async () => {
    // Squats for the first time, so there's nothing to beat.
    const first = await doWorkout(ann.db, [{ profileId: ann.me, dayId: 'd2', star: 9 }], clock)
    await tellBests(first, ann.db, clock)
    await send()
    expect(got).toEqual({})
    const better = await doWorkout(ann.db, [{ profileId: ann.me, dayId: 'd3', star: 9 }], (clock += DAY))
    await tellBests(better, ann.db, clock)
    await tellBests(better, ann.db, clock)
    await send()
    await tellBests(better, ann.db, clock)
    await send()
    expect(got).toEqual({ cy: [expect.stringMatching(/^Ann: new best\. Overhead press \d+ × 9$/)] })
  })

  it('says nothing for someone who would rather not', async () => {
    await setTellsBests(ann.me, false, ann.db)
    expect((await loadNotices(ann.me, ann.db)).tellsBests).toBe(false)
    const workout = await doWorkout(ann.db, [{ profileId: ann.me, dayId: 'd3', star: 9 }], (clock += DAY))
    await tellBests(workout, ann.db, clock)
    await send()
    expect(got).toEqual({})
    await setTellsBests(ann.me, true, ann.db)
    await tellBests(workout, ann.db, clock)
    await send()
    expect(Object.keys(got)).toEqual(['cy'])
  })

  it('leaves out the ones who were there', async () => {
    await turnOn(bo, 'bo', 'bests')
    await meet()
    const mine = await startSession([{ profileId: ann.me, dayId: 'd3' }], 'home', ann.db, ++clock)
    await meet()
    const { joinable } = await loadTogether(cy.db, clock)
    await joinWorkout({ profileId: cy.me, dayId: 'd2' }, joinable[0]!, false, cy.db, ++clock)
    await meet()
    const entry = (await ann.db.entries.where('sessionId').equals(mine).first())!
    const slot = (await planFor(ann.db, ann.me, entry.id)).slots[0]!
    const [index, set] = [...slot.sets.entries()].find(([, s]) => s.progression)!
    await logSet(setFromPlan(entry, slot, index, set, { weight: set.weight!, reps: 9 }), undefined, ann.db, ++clock)
    await meet()
    await finishSession(mine, ann.db, ++clock)
    await tellBests(mine, ann.db, clock)
    await send()
    expect(Object.keys(got)).toEqual(['bo'])
  })
})
