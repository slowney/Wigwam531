import { liveQuery } from 'dexie'
import { findExercise } from '../data/exercises.ts'
import { makeCard, type Card } from '../engine/card.ts'
import { same } from '../engine/same.ts'
import { currentTms } from '../engine/tms.ts'
import { db as defaultDb, getSetting, live, newId, ownFields, setSetting, type CardRow, type SharedProgramRow, type WigwamDb } from './db.ts'
import { newVersion, packProgram, takeGroupProgram } from './following.ts'
import { loadOwner } from './owner.ts'
import { detachFollower, loadProgram } from './profiles.ts'
import { loadTraining } from './progress.ts'
import { activeSession } from './sessions.ts'

// The garage's group: the people who train together, each on their own phone
// and account. All they share is a card each (engine/card.ts) and the leader's
// program. Read "The garage's group" in docs/SYNC.md before changing any of it.
//
// The server keeps to these, whatever a phone asks for: only its members can
// read what's in a group, a member can only write their own card, and only
// the leader can change anything else. A save goes through whole or not at all,
// so nothing here may ever be in the same transaction as anyone's training.

/** The sync service's own tables, as far as they matter here. */
interface Realm {
  realmId: string
  name?: string
  /** The leader's account. The server sees to it that it's really theirs. */
  owner?: string
  kind?: string
  /** What the invitation email calls it. */
  represents?: string
  /** The leader's name, for people who aren't in yet. */
  by?: string
}
interface Member {
  id: string
  realmId: string
  userId?: string
  email?: string
  name?: string
  invite?: boolean
  accepted?: Date | string
  rejected?: Date | string
  permissions?: { add?: string[] }
}

/** There may be other kinds one day (see "Two ways to train together"). */
const GARAGE = 'garage'
/** Someone in it may put their own card in, what they're training, their part of a challenge and their phone's address, and nothing else. */
const MAY = { add: ['cards', 'nowTraining', 'challenges', 'phones'] }

/** The group this phone's owner said yes to here, until their card is in it. */
const JOINING = 'joiningGroup'
/** They followed a group's program, and it's gone. */
const LOST = 'lostGroup'

const realms = (db: WigwamDb) => db.table<Realm, string>('realms')
const members = (db: WigwamDb) => db.table<Member, string, Omit<Member, 'id'>>('members')
const cardId = (groupId: string, account: string) => `${groupId}/${account}`
/** Everyone has one part of each challenge. `game` says which challenge, and has no slash in it. */
export const partId = (groupId: string, game: string, account: string) => `${groupId}/${game}/${account}`
export const whosePart = (row: { id: string; realmId: string }): string =>
  row.id.slice(row.id.indexOf('/', row.realmId.length + 1) + 1)

interface Account {
  id: string
  email?: string
  signedIn: boolean
}

async function whoAmI(db: WigwamDb): Promise<Account | undefined> {
  if (!db.synced) return undefined
  const logins = (await db.table('$logins').toArray()) as Array<{ userId?: string; email?: string; isLoggedIn?: boolean }>
  const login = logins.find((l) => l.isLoggedIn) ?? logins[0]
  return login?.userId ? { id: login.userId, email: login.email, signedIn: login.isLoggedIn === true } : undefined
}

/** A group as one account stands in it. */
interface Place {
  realm: Realm
  leads: boolean
  /** Their own rows on the list of members. */
  own: Member[]
  /** The server has them down as in it, whatever they've been told. */
  member: boolean
  /** Everyone who said yes, by account. */
  accounts: Set<string>
  state: 'in' | 'invited' | 'saidNo'
}

async function placesOf(me: Account, db: WigwamDb): Promise<Place[]> {
  const all = await members(db).toArray()
  const joining = await getSetting<string | undefined>(JOINING, undefined, db)
  const out: Place[] = []
  for (const realm of await realms(db).filter((r) => r.kind === GARAGE).toArray()) {
    const list = all.filter((m) => m.realmId === realm.realmId)
    const own = list.filter((m) => m.userId === me.id || (m.email !== undefined && m.email === me.email))
    const leads = realm.owner === me.id
    // The server fills in the account once it has let them in.
    const member = leads || own.some((m) => m.accepted && m.userId)
    const accepted = own.some((m) => m.accepted)
    // Saying yes in the email isn't enough. They wouldn't have been told what's shared.
    const agreed = joining === realm.realmId || (await db.cards.get(cardId(realm.realmId, me.id))) !== undefined
    out.push({
      realm,
      leads,
      own,
      member,
      accounts: new Set([me.id, ...list.flatMap((m) => (m.accepted && m.userId ? [m.userId] : []))]),
      state: leads || (accepted && agreed) ? 'in' : own.some((m) => m.rejected) && !accepted ? 'saidNo' : 'invited',
    })
  }
  return out
}

/**
 * The group this phone's owner can put something of theirs in. Undefined until
 * the server would take it, since a save it refuses is gone from the phone.
 */
export async function placeFor(table: 'nowTraining' | 'challenges' | 'phones', db: WigwamDb): Promise<{ account: string; realmId: string } | undefined> {
  const me = await whoAmI(db)
  const place = me?.signedIn ? (await placesOf(me, db)).find((p) => p.state === 'in' && p.member) : undefined
  if (!me || !place) return undefined
  if (!place.leads && !place.own.some((m) => m.permissions?.add?.includes(table))) return undefined
  return { account: me.id, realmId: place.realm.realmId }
}

/** Where they can show what they're training: the row that's theirs. */
export async function placeToShow(db: WigwamDb): Promise<{ id: string; realmId: string } | undefined> {
  const place = await placeFor('nowTraining', db)
  return place && { id: cardId(place.realmId, place.account), realmId: place.realmId }
}

const placeOf = async (groupId: string, db: WigwamDb): Promise<{ me: Account; place: Place }> => {
  const me = await whoAmI(db)
  const place = me && (await placesOf(me, db)).find((p) => p.realm.realmId === groupId)
  if (!me || !place) throw new Error("That group isn't there any more.")
  return { me, place }
}

// ── What the screens show ──────────────────────────────────────────────────

export interface GroupPerson extends Card {
  account: string
  mine: boolean
  leads: boolean
}

export interface GroupGuest {
  account?: string
  /** Their row, to take it back by. */
  id: string
  name: string
  email?: string
  /** `yes`: they agreed, but haven't opened the app since. */
  answer: 'none' | 'no' | 'yes'
}

export interface Group {
  id: string
  name: string
  /** Whether this phone's owner leads it. */
  leads: boolean
  /** The leader's name. */
  leader: string
  /** Yourself first. */
  people: GroupPerson[]
  /** For the leader: who's been invited and isn't in it yet. */
  guests: GroupGuest[]
  /** What the shared program is called, once there is one. */
  program?: string
  /** Whether this phone's owner follows it. */
  follows: boolean
  /** They've said yes, and the server hasn't heard yet. */
  waiting: boolean
}

export interface Invitation {
  groupId: string
  group: string
  /** Who's asking. */
  from: string
}

export interface GroupState {
  /** Nothing can be shared without an account. */
  connected: boolean
  email?: string
  group?: Group
  invitation?: Invitation
}

const nameOf = (realm: Realm) => realm.name ?? 'Garage'

export async function loadGroupState(profileId: string, db: WigwamDb = defaultDb): Promise<GroupState> {
  const me = await whoAmI(db)
  if (!me) return { connected: false }
  const places = await placesOf(me, db)
  const place = places.find((p) => p.state === 'in')
  const asked = places.find((p) => p.state === 'invited')
  return {
    connected: true,
    email: me.email,
    ...(place ? { group: await groupAt(place, me, profileId, db) } : {}),
    ...(asked ? { invitation: { groupId: asked.realm.realmId, group: nameOf(asked.realm), from: asked.realm.by ?? 'Someone' } } : {}),
  }
}

async function groupAt({ realm, leads, member, accounts }: Place, me: Account, profileId: string, db: WigwamDb): Promise<Group> {
  const id = realm.realmId
  const cards = await db.cards.filter((c) => c.realmId === id).toArray()
  const people = cards.flatMap((c): GroupPerson[] => {
    const account = c.id.slice(id.length + 1)
    return accounts.has(account) ? [{ ...cardOf(c), account, mine: account === me.id, leads: account === realm.owner }] : []
  })
  const rank = (p: GroupPerson) => (p.mine ? 0 : p.leads ? 1 : 2)
  const shown = new Set(people.map((p) => p.account))
  const guests = (await members(db).toArray()).filter((m) => m.realmId === id && m.invite && !(m.userId && shown.has(m.userId)))
  return {
    id,
    name: nameOf(realm),
    leads,
    leader: people.find((p) => p.leads)?.name ?? realm.by ?? 'The leader',
    people: people.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)),
    guests: leads
      ? guests.map((m) => ({
          id: m.id,
          name: m.name ?? m.email ?? 'Someone',
          ...(m.userId ? { account: m.userId } : {}),
          ...(m.email ? { email: m.email } : {}),
          answer: m.accepted ? 'yes' : m.rejected ? 'no' : 'none',
        }))
      : [],
    program: (await db.sharedPrograms.get(id))?.program.name,
    follows: (await db.programs.get(profileId))?.followsGroup === id,
    waiting: !member,
  }
}

/** Whose program they follow, if it's their group's. */
export async function loadLeader(profileId: string, db: WigwamDb = defaultDb): Promise<string | undefined> {
  const { group } = await loadGroupState(profileId, db)
  return group?.follows ? group.leader : undefined
}

/** Whether to say that the group whose program they followed is gone. */
export const loadLostGroup = (db: WigwamDb = defaultDb): Promise<boolean> => getSetting(LOST, false, db)
export const forgetLostGroup = (db: WigwamDb = defaultDb): Promise<void> => setSetting(LOST, false, db)

// ── Making, joining and leaving ────────────────────────────────────────────

async function signedIn(db: WigwamDb): Promise<Account> {
  const me = await whoAmI(db)
  // The sync service doesn't keep track of what's saved while signed out, so it would never be sent.
  if (!me?.signedIn) throw new Error('Sign in to automatic backup first.')
  return me
}

async function noOtherGroup(me: Account, db: WigwamDb): Promise<void> {
  const other = (await placesOf(me, db)).find((p) => p.state === 'in')
  if (other) throw new Error(`You're in ${nameOf(other.realm)} already. Leave that one first.`)
}

export async function createGroup(name: string, db: WigwamDb = defaultDb): Promise<string> {
  const me = await signedIn(db)
  await noOtherGroup(me, db)
  const leader = (await loadOwner(db)).me
  if (!leader) throw new Error("There's no training on this phone yet.")
  const realmId = `rlm~${newId()}`
  // The server puts whoever makes it on the list of members by itself.
  await realms(db).add({ realmId, name: name.trim() || 'Garage', kind: GARAGE, represents: 'a garage group', by: leader.name })
  await forgetLostGroup(db)
  return realmId
}

export async function renameGroup(groupId: string, name: string, db: WigwamDb = defaultDb): Promise<void> {
  if (name.trim()) await realms(db).update(groupId, { name: name.trim() })
}

export async function invite(groupId: string, person: { name: string; email: string }, db: WigwamDb = defaultDb): Promise<void> {
  const me = await signedIn(db)
  const email = person.email.trim().toLowerCase()
  const name = person.name.trim()
  if (!name) throw new Error('Who is it?')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That doesn't look like an email address.")
  if (email === me.email) throw new Error("That's you.")
  await db.transaction('rw', members(db), async () => {
    const before = await members(db).filter((m) => m.realmId === groupId && m.email === email).toArray()
    if (before.some((m) => m.accepted)) throw new Error(`${name} is in the group already.`)
    if (before.some((m) => !m.rejected)) throw new Error(`${name} has been invited already.`)
    // Someone who said no can only be asked again with a new invitation.
    for (const m of before) await members(db).delete(m.id)
    await members(db).add({ realmId: groupId, name, email, invite: true, permissions: MAY } as Omit<Member, 'id'>)
  })
}

/** Says yes, having seen what's shared. Their card goes in once the server has let them in. */
export async function acceptInvitation(groupId: string, db: WigwamDb = defaultDb): Promise<void> {
  const me = await signedIn(db)
  await noOtherGroup(me, db)
  const { place } = await placeOf(groupId, db)
  await setSetting(JOINING, groupId, db)
  // Old news, now that they're in one again.
  await forgetLostGroup(db)
  const asked = place.own.find((m) => !m.accepted)
  if (asked && !place.own.some((m) => m.accepted)) await members(db).update(asked.id, { accepted: new Date() })
}

export async function declineInvitation(groupId: string, db: WigwamDb = defaultDb): Promise<void> {
  await signedIn(db)
  const { place } = await placeOf(groupId, db)
  // Said yes in the email, and no here. Then they're in it by now, and have to leave.
  if (place.own.some((m) => m.accepted)) return leaveGroup(groupId, db)
  for (const m of place.own) await members(db).update(m.id, { rejected: new Date() })
}

/** Everything someone has in the group. Only what's there: the server might refuse to delete what isn't. */
async function takeDown(groupId: string, account: string, db: WigwamDb): Promise<void> {
  const id = cardId(groupId, account)
  if (await db.cards.get(id)) await db.cards.delete(id)
  if (await db.nowTraining.get(id)) await db.nowTraining.delete(id)
  const theirs = (row: { id: string; realmId: string }) => row.realmId === groupId && whosePart(row) === account
  await db.challenges.bulkDelete(await db.challenges.filter(theirs).primaryKeys())
  await db.phones.bulkDelete(await db.phones.filter(theirs).primaryKeys())
}

/** A follower keeps a copy of the program as it is now. */
async function keepProgram(groupId: string, db: WigwamDb): Promise<void> {
  for (const row of await db.programs.toArray()) if (row.followsGroup === groupId) await detachFollower(row.profileId, db)
}

export async function leaveGroup(groupId: string, db: WigwamDb = defaultDb): Promise<void> {
  const { id } = await signedIn(db)
  const { place } = await placeOf(groupId, db)
  if (place.leads) return endGroup(groupId, db)
  await keepProgram(groupId, db)
  await db.settings.delete(JOINING)
  // The card first: once they're out of it, it isn't theirs to take away.
  await db.transaction('rw', [db.cards, db.nowTraining, db.challenges, db.phones, members(db)], async () => {
    await takeDown(groupId, id, db)
    for (const m of place.own) await members(db).delete(m.id)
  })
}

/** Takes an invitation back, or takes someone out. What's theirs goes with them, and what's in their account isn't touched. */
export async function removeFromGroup(groupId: string, who: { account?: string; id?: string }, db: WigwamDb = defaultDb): Promise<void> {
  await signedIn(db)
  await db.transaction('rw', [db.cards, db.nowTraining, db.challenges, db.phones, members(db)], async () => {
    if (who.account) await takeDown(groupId, who.account, db)
    const rows = await members(db)
      .filter((m) => m.realmId === groupId && ((who.account !== undefined && m.userId === who.account) || m.id === who.id))
      .toArray()
    for (const m of rows) await members(db).delete(m.id)
  })
}

/** For the leader. Everyone keeps their own training, and the program they were running. */
export async function endGroup(groupId: string, db: WigwamDb = defaultDb): Promise<void> {
  await signedIn(db)
  await keepProgram(groupId, db)
  await db.settings.delete(JOINING)
  await db.transaction('rw', [db.cards, db.nowTraining, db.challenges, db.phones, db.sharedPrograms, realms(db)], async () => {
    await db.cards.filter((c) => c.realmId === groupId).delete()
    await db.nowTraining.filter((t) => t.realmId === groupId).delete()
    await db.challenges.filter((c) => c.realmId === groupId).delete()
    await db.phones.filter((p) => p.realmId === groupId).delete()
    await db.sharedPrograms.delete(groupId)
    // The list of members goes with it.
    await realms(db).delete(groupId)
  })
}

/** For when the account itself is emptied: nothing of theirs may be left in a group. */
export async function leaveEveryGroup(db: WigwamDb): Promise<void> {
  const me = await whoAmI(db)
  for (const { realm, state } of me ? await placesOf(me, db) : []) if (state !== 'saidNo') await leaveGroup(realm.realmId, db)
}

// ── Keeping it up to date ──────────────────────────────────────────────────

/** A row's card, without what's only there to keep it. */
function cardOf(row: CardRow): Card {
  const { id: _, at: __, ...card } = ownFields(row)
  return card as Card
}

async function cardNow(profileId: string, follows: boolean, db: WigwamDb): Promise<Card | undefined> {
  const training = await loadTraining(profileId, db)
  if (!training) return undefined
  const { profile, program, lifts, sets, tmHistory, weeks, deloads } = training
  return makeCard({
    profile,
    program: program?.name,
    follows,
    lifts,
    tms: currentTms(tmHistory),
    sets,
    weeks,
    deloads,
    nameOf: (id) => (id.startsWith('custom-') ? findExercise(id)?.name : undefined),
  })
}

/** What there is to do. Reads as little as it can, since it's worked out again whenever any of it changes. */
export interface GroupWork {
  /** Take over the leader's latest version, or the last one if the group is gone. */
  take?: 'version' | 'copy'
  card?: { id: string; realmId: string; card: Card }
  program?: Pick<SharedProgramRow, 'id' | 'realmId' | 'program' | 'exercises' | 'schemes'>
  /** People invited by an older version of the app, who may not share everything this one does yet. */
  allow?: string[]
}

export async function groupWork(db: WigwamDb = defaultDb): Promise<GroupWork> {
  const me = await whoAmI(db)
  if (!me?.signedIn) return {}
  const owner = (await loadOwner(db)).me
  if (!owner) return {}
  const places = await placesOf(me, db)
  const row = await db.programs.get(owner.id)
  if (row?.followsGroup && !places.some((p) => p.member && p.realm.realmId === row.followsGroup)) return { take: 'copy' }
  const place = places.find((p) => p.state === 'in' && p.member)
  if (!place) return {}

  const work: GroupWork = {}
  const realmId = place.realm.realmId
  if ((await newVersion(owner.id, db)) === 'ready') work.take = 'version'
  if (place.leads) {
    // Only once they're in: changing an invitation might send it again.
    const old = (await members(db).toArray()).filter(
      (m) => m.realmId === realmId && m.accepted && m.permissions && !MAY.add.every((t) => m.permissions?.add?.includes(t)),
    )
    if (old.length) work.allow = old.map((m) => m.id)
    const program = await loadProgram(owner.id, db)
    const packed = program && (await packProgram(program, db))
    const shared = await db.sharedPrograms.get(realmId)
    const { program: p, exercises, schemes } = shared ?? {}
    if (packed && !same(packed, { program: p, exercises, schemes })) work.program = { id: realmId, realmId, ...packed }
  }
  // Every set would change it, and each change is a save to the server. So it waits for the end, before reading a single
  // set, except for the first one: without it the others don't see them at all.
  const id = cardId(realmId, me.id)
  const shown = await db.cards.get(id)
  if (!shown || !(await activeSession(db))) {
    const now = await cardNow(owner.id, row?.followsGroup !== undefined, db)
    const old = shown && cardOf(shown)
    // Another phone of theirs may have a newer version of the app, and a better idea of what goes on it.
    if (now && !(old && (old.version > now.version || same(old, now)))) work.card = { id, realmId, card: now }
  }
  return work
}

/** Each of these is a save of its own: if the server refuses one, the others still count. */
export async function doGroupWork(work: GroupWork, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const owner = (await loadOwner(db)).me
  if (!owner) return
  if (work.take === 'version') await takeGroupProgram(owner.id, db, now)
  if (work.take === 'copy') {
    await detachFollower(owner.id, db, now)
    await setSetting(LOST, true, db)
  }
  if (work.allow) await members(db).bulkUpdate(work.allow.map((key) => ({ key, changes: { permissions: MAY } })))
  if (work.program) await db.sharedPrograms.put({ ...work.program, at: now })
  if (work.card) {
    await db.cards.put({ ...work.card.card, id: work.card.id, realmId: work.card.realmId, at: now })
    // Being asked again one day means being told again.
    await db.settings.delete(JOINING)
  }
}

/** What there is to do right now, for when someone is looking. */
export const settleGroup = async (db: WigwamDb = defaultDb): Promise<void> => doGroupWork(await groupWork(db), db)

/** Long enough for a run of taps in the program editor to go out as one change. */
const SETTLE = 4_000
/** Opening the app comes first. */
const START = 1_500

/** Shares what changed here, and takes over what the leader changed, for as long as the app is open. */
export function keepGroup(db: WigwamDb = defaultDb): void {
  if (!db.synced) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const watch = () =>
    liveQuery(live(() => groupWork(db))).subscribe({
      next: (work) => {
        clearTimeout(timer)
        if (work.take) void doGroupWork({ take: work.take }, db).catch((e: unknown) => console.error('Following failed', e))
        else if (work.card || work.program || work.allow) {
          timer = setTimeout(() => void doGroupWork(work, db).catch((e: unknown) => console.error('Sharing failed', e)), SETTLE)
        }
      },
      error: (e: unknown) => console.error('The group could not be read', e),
    })
  setTimeout(watch, START)
}
