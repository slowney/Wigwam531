// The server's side of a group, without the server. It keeps to what the real
// one did with pretend people in December 2026 (see "The garage's group" in
// docs/SYNC.md): who can read and change what, that a save with anything in it
// that isn't allowed is dropped whole, and what someone who's out stops seeing.
import type { DBCoreTransaction } from 'dexie'
import { GROUP_TABLES } from '../src/db/db.ts'
import { doGroupWork, groupWork } from '../src/db/group.ts'
import { challengeWork, doChallengeWork, hasWork } from '../src/db/challenges.ts'
import { doNoticeWork, noticeWork } from '../src/db/notices.ts'
import { doTogetherWork, loadTogether, showTraining, togetherWork } from '../src/db/together.ts'
import { loadPast, loadWorkout } from '../src/db/workout.ts'
import { nowOf, onlyStarted } from '../src/ui/workout/now.ts'
import { personOf, viewOf } from '../src/ui/workout/view.ts'
import { addLeader, lifts, type Tms } from './helpers.ts'
import { freshAccount, Phone, setFields, type Op, type Row } from './phones.ts'

const SHARED = ['realms', 'members', ...GROUP_TABLES]

export class GaragePhone extends Phone {
  readonly account: string
  me = ''

  constructor(account: string) {
    super(freshAccount(account), SHARED)
    this.account = account
    // If the server refuses a save, everything in it is gone from the phone.
    // So nobody's training may ever share one with something for the group.
    const kinds = new WeakMap<DBCoreTransaction, boolean>()
    this.db.use({
      stack: 'dbcore',
      name: 'keep apart',
      create: (core) => ({
        ...core,
        table: (name) => {
          const table = core.table(name)
          if (name === 'settings' || name.startsWith('$')) return table
          return {
            ...table,
            mutate: (req) => {
              const shared = SHARED.includes(name)
              if ((kinds.get(req.trans) ?? shared) !== shared) throw new Error(`${name} was saved together with what it has to be kept apart from`)
              kinds.set(req.trans, shared)
              return table.mutate(req)
            },
          }
        },
      }),
    })
  }

  /** What the app does by itself, until there's nothing left to do. */
  async settle(now: number): Promise<void> {
    for (let i = 0; i < 5; i++) {
      const work = await groupWork(this.db)
      const training = await togetherWork(this.db, now)
      await doGroupWork(work, this.db, now)
      await doTogetherWork(training, this.db)
      if (this.open) await this.show(now)
      const challenges = await challengeWork(this.db, now)
      await doChallengeWork(challenges, this.db, now)
      const phones = await noticeWork(this.db, now)
      await doNoticeWork(phones, this.db)
      if (Object.keys(work).length + Object.keys(training).length + phones.drop.length === 0 && !phones.put && !hasWork(challenges)) return
    }
    throw new Error('It never settles')
  }

  /** Whether the workout screen is showing. */
  open = true

  /** What the workout screen tells the others, as useTogether does. */
  async show(now: number): Promise<void> {
    const { session, people, gym } = await loadWorkout(undefined, this.db)
    const person = people.find((p) => p.profile.id === this.me)
    if (!session || !person) return
    const mine = nowOf(viewOf(personOf(person, await loadPast(session.id, this.db)), gym, now), session)
    const { others } = await loadTogether(this.db, now)
    await showTraining(others.length > 0 ? mine : onlyStarted(mine), this.db, now)
  }
}

export class Garage {
  private tables = new Map<string, Map<string, Row>>(SHARED.map((t) => [t, new Map()]))
  /** Saves it wouldn't take. */
  refused = 0

  rows = (table: string): Row[] => [...this.tables.get(table)!.values()]

  /** Someone with their training on a phone of their own, connected. */
  async person(name: string, tms: Tms = lifts(200, 250, 120, 300), presetId?: string): Promise<GaragePhone> {
    const phone = new GaragePhone(`${name.toLowerCase()}@example.com`)
    phone.me = await addLeader(phone.db, name, tms, 1, presetId)
    return phone
  }

  /** Sends what each has saved, lets each hear the rest, and does what follows from it. */
  async meet(now: number, ...phones: GaragePhone[]): Promise<void> {
    for (let round = 0; round < 3; round++) {
      for (const phone of phones) await this.sync(phone)
      for (const phone of phones) await phone.settle(now)
    }
    for (const phone of phones) await this.sync(phone)
  }

  async sync(phone: GaragePhone): Promise<void> {
    for (const save of phone.saves.splice(0)) {
      if (save.every((op) => this.allows(phone.account, op, save))) for (const op of save) this.apply(phone.account, op)
      else this.refused++
    }
    await phone.receive(structuredClone(this.seenBy(phone.account)))
  }

  private isMember = (account: string, realmId: unknown) =>
    this.rows('members').some((m) => m['realmId'] === realmId && m['userId'] === account && m['accepted'])

  /** Members add to the tables their invitation names. Without that the save is refused. */
  private mayAdd = (account: string, table: string, realmId: unknown) =>
    this.rows('members').some(
      (m) =>
        m['realmId'] === realmId &&
        m['userId'] === account &&
        m['accepted'] &&
        (m['permissions'] as { add?: string[] } | undefined)?.add?.includes(table),
    )

  private leads = (account: string, realmId: unknown) => this.tables.get('realms')!.get(realmId as string)?.['owner'] === account

  private allows(account: string, op: Op, save: Op[]): boolean {
    const table = this.tables.get(op.table)!
    const making = (realmId: unknown) => save.some((o) => o.table === 'realms' && 'rows' in o && o.rows.some((r) => r['realmId'] === realmId))
    const keyOf = (row: Row) => (op.table === 'realms' ? row['realmId'] : row['id']) as string
    const mayTouch = (row: Row): boolean => {
      if (this.leads(account, row['realmId'])) return !String(row['id']).startsWith('mmb-owner')
      if (['cards', 'nowTraining', 'challenges', 'phones'].includes(op.table)) return row['owner'] === account
      // Your own row: to answer an invitation, or to leave.
      return op.table === 'members' && (row['userId'] === account || row['email'] === account)
    }
    if ('rows' in op) {
      return op.rows.every((row) => {
        const old = table.get(keyOf(row))
        if (old) return mayTouch(old)
        if (op.table === 'realms') return row['owner'] === account
        return this.leads(account, row['realmId']) || making(row['realmId']) || this.mayAdd(account, op.table, row['realmId'])
      })
    }
    return op.keys.every((key) => {
      const row = table.get(key as string)
      if (!row) return true
      if (op.type === 'update' && op.table === 'members' && !this.leads(account, row['realmId'])) {
        return mayTouch(row) && Object.keys(op.changes).every((f) => f === 'accepted' || f === 'rejected')
      }
      return mayTouch(row)
    })
  }

  private apply(account: string, op: Op): void {
    const table = this.tables.get(op.table)!
    if (op.type === 'delete') {
      for (const key of op.keys) {
        table.delete(key as string)
        if (op.table === 'realms') for (const [id, m] of this.tables.get('members')!) if (m['realmId'] === key) this.tables.get('members')!.delete(id)
      }
    } else if (op.type === 'update') {
      for (const key of op.keys) {
        const row = table.get(key as string)
        if (!row) continue
        setFields(row, structuredClone(op.changes))
        if (op.table === 'members' && row['accepted']) row['userId'] ??= account
      }
    } else {
      for (const row of op.rows) {
        const id = (op.table === 'realms' ? row['realmId'] : row['id']) as string
        table.set(id, { ...structuredClone(row), owner: table.get(id)?.['owner'] ?? account })
        // Whoever makes a group is in it without being asked.
        if (op.table === 'realms') {
          this.tables.get('members')!.set(`mmb-owner-${id}`, { id: `mmb-owner-${id}`, realmId: id, owner: account, userId: account, accepted: new Date() })
        }
      }
    }
  }

  /** The accept link in the invitation email, tapped without opening the app. */
  acceptByEmail(account: string): void {
    for (const m of this.rows('members')) if (m['email'] === account) Object.assign(m, { accepted: new Date(), userId: account })
  }

  /** An invitation shows the group and who's in it. Only its members see what's shared. */
  private seenBy(account: string): Map<string, Map<string, Row>> {
    const all = this.rows('realms').map((r) => r['realmId'])
    const isIn = all.filter((id) => this.leads(account, id) || this.isMember(account, id))
    const asked = this.rows('members').filter((m) => m['email'] === account).map((m) => m['realmId'])
    return new Map(
      SHARED.map((name) => {
        const visible = ['realms', 'members'].includes(name) ? [...isIn, ...asked] : isIn
        return [name, new Map([...this.tables.get(name)!].filter(([, row]) => visible.includes(row['realmId'])))]
      }),
    )
  }
}
