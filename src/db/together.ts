import { liveQuery } from 'dexie'
import { findExercise } from '../data/exercises.ts'
import type { AccessoryPick } from '../engine/plan.ts'
import { isApart } from '../engine/extra.ts'
import { same } from '../engine/same.ts'
import { activeRestrictions, restricts } from '../engine/suggest.ts'
import { knownAs, newSize, STALE_MS, TOGETHER_VERSION, trainingWith, workoutToJoin, type NowPick, type NowSize, type NowTraining } from '../engine/together.ts'
import type { Exercise } from '../engine/types.ts'
import { MAX_SUPERSET, rememberedPick, setsCap } from './accessories.ts'
import { db as defaultDb, live, ownFields, ownTable, type EntryRow, type NowTrainingRow, type SessionRow, type WigwamDb } from './db.ts'
import { learnDay } from './followDay.ts'
import { placeToShow } from './group.ts'
import { loadRatings, syncCustomExercises } from './library.ts'
import { loadOwner } from './owner.ts'
import { loadRestrictions } from './restrictions.ts'
import { activeSession, linkOf, type Participant, startSession } from './sessions.ts'

// Training together, each on their own phone (see engine/together.ts). Everyone
// logs their own workout, exactly as they would alone. All that's added is a
// row in the group saying what they're doing right now, which only their own
// phone writes. Like everything the group shares, it's never saved together
// with anyone's training.

export interface Together {
  /** Whose phone this is. */
  me?: string
  /** The group sees what they're training. */
  shows: boolean
  /** Everyone in the workout they're in, themselves left out. */
  others: NowTraining[]
  /** Workouts others in the group have going without them, the people in each together. */
  joinable: NowTraining[][]
  /** People whose app is newer than this one, so there's no telling what theirs says. */
  newer: string[]
  /** Picks the others shared that don't suit them. They decide. */
  offers: Offer[]
}

export interface Offer {
  entryId: string
  pick: NowPick
  /** Who picked it. */
  from: string
  why: 'hidden' | 'restricted'
  /** Theirs, if it isn't built in. */
  exercise?: Exercise
}

const plain = (row: NowTrainingRow): NowTraining => {
  const { id: _, at: __, ...training } = ownFields(row)
  return training as NowTraining
}

interface Around {
  me?: string
  shows: boolean
  session?: SessionRow
  /** The others in the group, and whether they're in the same workout. */
  with: NowTraining[]
  without: NowTraining[]
  newer: string[]
}

async function lookAround(db: WigwamDb, now: number): Promise<Around> {
  const place = await placeToShow(db)
  const owner = (await loadOwner(db)).me
  const me = owner?.id
  if (!place || !me) return { me, shows: false, with: [], without: [], newer: [] }
  const rows = (await db.nowTraining.toArray()).filter(
    (r) => r.realmId === place.realmId && r.id !== place.id && now - Math.max(r.at, r.startedAt) < STALE_MS,
  )
  const readable = rows.filter((r) => r.version <= TOGETHER_VERSION).map(plain)
  const session = await activeSession(db)
  const theirs = session?.participants.includes(me) ? session : undefined
  const others = theirs ? trainingWith(linkOf(theirs), readable) : []
  return {
    me,
    // Someone who keeps it to themselves still has to be seen by whoever they train with.
    shows: !owner.quietTraining || theirs?.joined !== undefined || others.length > 0,
    session: theirs,
    with: others.sort((a, b) => a.startedAt - b.startedAt),
    without: readable.filter((r) => !others.includes(r)),
    newer: rows.filter((r) => r.version > TOGETHER_VERSION).map((r) => r.name),
  }
}

export async function loadTogether(db: WigwamDb = defaultDb, now = Date.now()): Promise<Together> {
  const around = await lookAround(db, now)
  const left = around.without.filter((r) => r.finishedAt === undefined).sort((a, b) => a.startedAt - b.startedAt)
  const joinable: NowTraining[][] = []
  while (left.length) {
    const first = left.shift()!
    const group = [first, ...trainingWith(first, left)]
    for (const person of group) if (left.includes(person)) left.splice(left.indexOf(person), 1)
    joinable.push(group)
  }
  return {
    me: around.me,
    shows: around.shows,
    others: around.with,
    joinable,
    newer: around.newer,
    offers: (await picksFor(around, db, now))?.offers ?? [],
  }
}

/** Tells the group what this phone's owner is doing. Nothing happens unless it changed. */
export async function showTraining(training: NowTraining, db: WigwamDb = defaultDb, now = Date.now()): Promise<void> {
  const place = await placeToShow(db)
  if (!place) return
  const shown = await db.nowTraining.get(place.id)
  // Another phone of theirs may have a newer version of the app.
  if (shown && (shown.version > training.version || same(plain(shown), training))) return
  // Finished, or kept to themselves, since the screen last looked.
  if ((await db.sessions.get(training.workout))?.status !== 'active' || !(await lookAround(db, now)).shows) return
  await db.nowTraining.put({ ...training, id: place.id, realmId: place.realmId, at: now })
}

/** Whether the group sees when they're training. Turned off, a workout that's showing goes too (`togetherWork`). */
export const setShowsTraining = async (profileId: string, shows: boolean, db: WigwamDb = defaultDb): Promise<void> => {
  await db.profiles.update(profileId, { quietTraining: shows ? undefined : true })
}

// ── Joining ────────────────────────────────────────────────────────────────

/** Whose accessories someone joining can have: whoever started it, among the ones doing the same kind of day (`isApart`). */
export function picksToCopy(people: ReadonlyArray<NowTraining>, apart: boolean): { from: NowTraining; picks: NowPick[] } | undefined {
  const from = people.find((p) => (p.extra ?? false) === apart && p.picks.length > 0)
  return from && { from, picks: from.picks }
}

/** Starts this person's own workout, as part of the one the others have going. */
export async function joinWorkout(
  participant: Participant,
  people: NowTraining[],
  samePicks: boolean,
  db: WigwamDb = defaultDb,
  now = Date.now(),
): Promise<string> {
  const { profileId } = participant
  if (participant.follow) await learnDay(participant.follow, db)
  return db.transaction('rw', tables(db), async () => {
    const id = await startSession([participant], 'home', db, now)
    await link(id, profileId, people, samePicks, db)
    return id
  })
}

/** For two people who each started by themselves. Nothing either has done changes. */
export async function trainTogether(
  sessionId: string,
  profileId: string,
  people: NowTraining[],
  samePicks: boolean,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', tables(db), () => link(sessionId, profileId, people, samePicks, db))
}

const tables = (db: WigwamDb) => [db.sessions, db.entries, db.sets, db.weeks, db.programs, db.profiles, db.savedDays, db.exercises, db.trainingMaxes, db.ratings, db.restrictions]

async function link(sessionId: string, profileId: string, people: NowTraining[], samePicks: boolean, db: WigwamDb): Promise<void> {
  const [first] = people
  const session = await db.sessions.get(sessionId)
  if (!first || session?.status !== 'active') return
  await db.sessions.update(sessionId, { joined: workoutToJoin(first) })
  const entry = await entryOf(sessionId, profileId, db)
  if (!entry) return
  const theirs = picksToCopy(people, isApart(entry))
  const copy = samePicks ? theirs : undefined
  const sizes = sizesFrom(people, entry)
  await db.entries.update(entry.id, {
    // What they changed before joining was for themselves, so it's no news to the others.
    accessories: entry.accessories.map(({ sized, ...a }) => (sized?.own ? { ...a, sized } : a)),
    sizesSince: theirs && !copy ? Math.max(0, ...sizes.map((s) => s.at)) : undefined,
  })
  // Whatever they've picked so far is dealt with now. Only what comes after is news.
  const seen = people.flatMap((p) => p.picks.map((x) => x.id))
  await take({ entryId: entry.id, picks: copy?.picks ?? [], from: copy ? [copy.from] : [], seen, sizes }, db)
}

const entryOf = async (sessionId: string, profileId: string, db: WigwamDb): Promise<EntryRow | undefined> =>
  (await db.entries.where('sessionId').equals(sessionId).toArray()).find((e) => e.profileId === profileId)

// ── Accessories for everyone ───────────────────────────────────────────────

type Source = Pick<NowTraining, 'exercises' | 'supersets'>

interface Taking {
  entryId: string
  picks: NowPick[]
  /** Whose they are, for the exercises and supersets that come with them. */
  from: Source[]
  /** Dealt with, whether or not they're taken. */
  seen: string[]
  /** Sets and reps the others changed. */
  sizes: TheirSize[]
}

/** With who changed it. */
type TheirSize = NowSize & { by: string }

/** Someone on an extra day isn't doing the same workout, so accessories stay apart. */
const alike = (people: NowTraining[], entry: EntryRow) => people.filter((p) => (p.extra ?? false) === isApart(entry))
const sizesFrom = (people: NowTraining[], entry: EntryRow): TheirSize[] =>
  alike(people, entry).flatMap((p) => (p.sizes ?? []).map((s) => ({ ...s, by: p.name })))

/** Which of the others' shared picks to take over, which to ask about, and what they changed the sets and reps to. */
async function picksFor(around: Around, db: WigwamDb, now: number): Promise<{ take?: Taking; offers: Offer[] } | undefined> {
  const { session, me } = around
  const entry = session && me ? await entryOf(session.id, me, db) : undefined
  if (!entry || !me) return undefined
  const done = new Set(entry.taken)
  // Someone who swapped it for something else has it covered.
  const have = new Set(entry.accessories.flatMap((a) => [a.exerciseId, knownAs(a)]))
  const found: Taking = { entryId: entry.id, picks: [], from: [], seen: [], sizes: sizesFrom(around.with, entry) }
  const offers: Offer[] = []
  const resized = entry.accessories.some((a) => newSize(a, found.sizes, entry.sizesSince))
  const people = alike(around.with, entry).filter((p) => p.picks.some((x) => x.shared && !done.has(x.id)))
  if (people.length === 0) return { offers, ...(resized ? { take: found } : {}) }
  const ratings = await loadRatings(me, db)
  const restrictions = activeRestrictions(await loadRestrictions(me, db), now)
  for (const person of people) {
    for (const pick of person.picks) {
      if (!pick.shared || done.has(pick.id)) continue
      const theirs = person.exercises.find((e) => e.id === pick.exerciseId)
      const exercise = findExercise(pick.exerciseId) ?? theirs
      // From a newer version of the app: it's there once this one is updated.
      if (!exercise) continue
      if (have.has(pick.exerciseId)) found.seen.push(pick.id)
      else if (ratings.get(pick.exerciseId)?.hidden || restrictions.some((r) => restricts(r, exercise))) {
        if (offers.some((o) => o.pick.exerciseId === pick.exerciseId)) continue
        const why = ratings.get(pick.exerciseId)?.hidden ? 'hidden' : 'restricted'
        offers.push({ entryId: entry.id, pick, from: person.name, why, ...(theirs ? { exercise: theirs } : {}) })
      } else {
        have.add(pick.exerciseId)
        found.seen.push(pick.id)
        found.picks.push(pick)
        if (!found.from.includes(person)) found.from.push(person)
      }
    }
  }
  return { offers, ...(found.seen.length || resized ? { take: found } : {}) }
}

/**
 * Adds others' picks to someone's workout, at their own usual sets and reps if
 * they've done it before. A pick keeps its id, so however often it's
 * offered, and to however many of someone's phones, it's one pick. Sets and
 * reps someone changed today go before what's usual.
 */
async function take(taking: Taking, db: WigwamDb): Promise<void> {
  const { entryId, from } = taking
  await db.transaction('rw', [db.entries, db.exercises, db.sessions, db.sets, db.weeks], async () => {
    const entry = await db.entries.get(entryId)
    if (entry?.status !== 'active') return
    const week = await db.weeks.get(entry.weekId)
    const cap = setsCap(week)
    let accessories = [...entry.accessories]
    for (const pick of taking.picks) {
      if (accessories.some((a) => a.id === pick.id || a.exerciseId === pick.exerciseId || knownAs(a) === pick.exerciseId)) continue
      if (!findExercise(pick.exerciseId)) await learn(from, pick.exerciseId, db)
      const { sets, reps } = (await rememberedPick(entry.profileId, pick.exerciseId, db)) ?? pick
      accessories.push({ id: pick.id, exerciseId: pick.exerciseId, sets: Math.min(sets, cap), reps: [reps[0], reps[1]] } satisfies AccessoryPick)
    }
    const resized = new Map(accessories.flatMap((a) => {
      const size = newSize(a, taking.sizes, entry.sizesSince)
      return size ? [[a.id, size] as const] : []
    }))
    if (resized.size > 0) {
      const logged = (await db.sets.where('entryId').equals(entryId).toArray()).filter((s) => !s.warmup)
      accessories = accessories.map((a) => {
        const size = resized.get(a.id)
        if (!size) return a
        // Nothing they've done already may fall outside it. A plain deload does half the sets (planAccessory).
        const last = Math.max(0, ...logged.filter((s) => s.slotId === a.id).map((s) => s.index + 1))
        const did = week?.type === 'deload' && !week.deload ? last * 2 - 1 : last
        const sameKind = (findExercise(a.exerciseId)?.unit === 'seconds') === (size.seconds ?? false)
        return {
          ...a,
          sets: Math.max(did, Math.min(size.sets, cap)),
          reps: sameKind ? [size.reps[0], size.reps[1]] : a.reps,
          sized: { at: size.at, by: size.by },
        } satisfies AccessoryPick
      })
    }
    const supersets = [...(entry.supersets ?? [])]
    for (const theirs of from.flatMap((p) => p.supersets)) {
      const fresh = theirs.some((id) => taking.picks.some((p) => p.id === id))
      const whole = theirs.every((id) => accessories.some((a) => a.id === id) && !supersets.flat().includes(id))
      if (fresh && whole && theirs.length > 1 && theirs.length <= MAX_SUPERSET) supersets.push(theirs)
    }
    await db.entries.update(entryId, {
      ...(accessories.length > entry.accessories.length || resized.size > 0 ? { accessories } : {}),
      ...(supersets.length > (entry.supersets?.length ?? 0) ? { supersets } : {}),
      taken: [...new Set([...(entry.taken ?? []), ...taking.seen])],
    })
  })
  if (taking.picks.some((p) => !findExercise(p.exerciseId))) await syncCustomExercises(db)
}

/** An exercise someone made themselves, into this person's own library. */
async function learn(from: Source[], exerciseId: string, db: WigwamDb): Promise<void> {
  const exercise = from.flatMap((p) => p.exercises).find((e) => e.id === exerciseId)
  const library = ownTable(db, 'exercises')
  if (exercise && !(await library.get(exerciseId))) await library.add({ ...exercise, createdAt: Date.now() })
}

/** Their answer to a pick that doesn't suit them. The one who picked it isn't told. */
export async function answerOffer(offer: Offer, yes: boolean, db: WigwamDb = defaultDb): Promise<void> {
  const from = offer.exercise ? [{ exercises: [offer.exercise], supersets: [] }] : []
  await take({ entryId: offer.entryId, picks: yes ? [offer.pick] : [], from, seen: [offer.pick.id], sizes: [] }, db)
}

// ── Keeping it up to date ──────────────────────────────────────────────────

interface TogetherWork {
  /** Their own workout is over, or theirs alone to see: take it down, or say so while the others go on. */
  over?: { id: string; finishedAt?: number }
  take?: Taking
}

export async function togetherWork(db: WigwamDb = defaultDb, now = Date.now()): Promise<TogetherWork> {
  const place = await placeToShow(db)
  if (!place) return {}
  const work: TogetherWork = {}
  const around = await lookAround(db, now)
  const shown = await db.nowTraining.get(place.id)
  if (shown) {
    const session = await db.sessions.get(shown.workout)
    if (session?.status !== 'active') {
      const others = (await db.nowTraining.toArray()).filter(
        (r) => r.realmId === place.realmId && r.id !== place.id && r.finishedAt === undefined && now - r.at < STALE_MS,
      )
      const goesOn = session?.endedAt !== undefined && trainingWith(shown, others).length > 0
      if (!goesOn) work.over = { id: shown.id }
      else if (shown.finishedAt === undefined) work.over = { id: shown.id, finishedAt: session.endedAt }
    } else if (!around.shows) work.over = { id: shown.id }
  }
  const taking = (await picksFor(around, db, now))?.take
  if (taking) work.take = taking
  return work
}

/** A save each: one is the group's and the other their own. */
export async function doTogetherWork(work: TogetherWork, db: WigwamDb = defaultDb): Promise<void> {
  if (work.over) {
    const { id, finishedAt } = work.over
    if (finishedAt === undefined) await db.nowTraining.delete(id)
    else await db.nowTraining.update(id, { finishedAt, next: undefined, rest: undefined })
  }
  if (work.take) await take(work.take, db)
}

/** Opening the app comes first. */
const START = 1_500
/** How often to ask while the live connection is down. */
const ASK = 15_000
/** The add-on goes quiet after three minutes without a touch, which is one long rest. */
const TOUCH = 60_000

/** Takes over what the others picked and changed, and keeps the connection live while training together, for as long as the app is open. */
export function keepTogether(db: WigwamDb = defaultDb): void {
  if (!db.synced) return
  const watch = () => {
    let working = Promise.resolve()
    liveQuery(live(() => togetherWork(db))).subscribe({
      next: (work) => {
        if (work.over || work.take) {
          working = working.then(() => doTogetherWork(work, db)).catch((e: unknown) => console.error('Training together failed', e))
        }
      },
      error: (e: unknown) => console.error("The others' workouts could not be read", e),
    })
    let stop: (() => void) | undefined
    liveQuery(live(async () => (await lookAround(db, Date.now())).with.length > 0)).subscribe({
      next: (together) => {
        if (together) stop ??= stayLive(db)
        else {
          stop?.()
          stop = undefined
        }
      },
      error: (e: unknown) => console.error("The others' workouts could not be read", e),
    })
  }
  setTimeout(watch, START)
}

/**
 * The add-on saves battery in two ways that don't suit a garage: it goes quiet
 * during a long rest, and it can wait up to a minute after losing signal
 * before it's live again. Measured on real phones in the server trial.
 */
function stayLive(db: WigwamDb): () => void {
  const catchUp = () => {
    if (document.visibilityState === 'visible' && navigator.onLine && !isLive(db)) {
      void db.cloud.sync({ purpose: 'pull', wait: false }).catch(() => {})
    }
  }
  const online = () => {
    // The connection isn't always usable the moment the phone says it is.
    catchUp()
    setTimeout(catchUp, 3_000)
  }
  const touch = () => {
    if (document.visibilityState === 'visible') window.dispatchEvent(new MouseEvent('mousemove'))
  }
  window.addEventListener('online', online)
  const asking = setInterval(catchUp, ASK)
  const touching = setInterval(touch, TOUCH)
  return () => {
    window.removeEventListener('online', online)
    clearInterval(asking)
    clearInterval(touching)
  }
}

export const isLive = (db: WigwamDb = defaultDb): boolean => db.synced && db.cloud.webSocketStatus.value === 'connected'

/** Tells whenever the live connection comes or goes. Returns a way to stop. */
export function onLiveChange(changed: () => void, db: WigwamDb = defaultDb): () => void {
  if (!db.synced) return () => {}
  const watching = db.cloud.webSocketStatus.subscribe(changed)
  return () => watching.unsubscribe()
}
