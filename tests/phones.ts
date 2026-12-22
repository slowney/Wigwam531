// Two phones and a server, without the server. It follows the rules measured
// on the real one (see "Trial results" in docs/SYNC.md): changes arrive one save
// at a time, an update touches only the fields it names, and a save that adds
// a row whose id is taken is refused whole, and then gone from the phone.
import type { DBCore, DBCoreMutateRequest, DBCoreTransaction } from 'dexie'
import { GROUP_TABLES, openDb, TABLES, type WigwamDb } from '../src/db/db.ts'
import { freshDb } from './helpers.ts'

export type Row = Record<string, unknown>
export type Op = { table: string } & (
  | { type: 'add' | 'put'; rows: Row[] }
  | { type: 'update'; keys: unknown[]; changes: Row }
  | { type: 'delete'; keys: unknown[] }
)

/** Settings are about the phone itself, so they stay on it. */
const SHARED = TABLES.filter((t) => t !== 'settings')
const idOf = (key: unknown) => JSON.stringify(key)

export class Phone {
  readonly db: WigwamDb
  /** The ones the server is told about. */
  private readonly tables: readonly string[]
  /** What it has saved since it last heard from the server, one list per save. */
  saves: Op[][] = []
  private recording = true
  private last?: DBCoreTransaction

  constructor(db: WigwamDb = freshDb(), tables: readonly string[] = SHARED) {
    this.db = db
    this.tables = tables
    // Below the hooks, so it sees rows with their owner filled in.
    this.db.use({ stack: 'dbcore', name: 'record', level: 1, create: (core) => this.watch(core) })
  }

  private watch(core: DBCore): DBCore {
    return {
      ...core,
      table: (name) => {
        const table = core.table(name)
        if (!this.tables.includes(name)) return table
        return {
          ...table,
          mutate: async (req) => {
            if (this.recording) this.record(name, req, (row) => table.schema.primaryKey.extractKey!(row))
            return table.mutate(req)
          },
        }
      },
    }
  }

  private record(table: string, req: DBCoreMutateRequest, keyOf: (row: unknown) => unknown): void {
    if (req.trans !== this.last) this.saves.push([])
    this.last = req.trans
    const save = this.saves.at(-1)!
    if (req.type === 'delete') save.push({ table, type: 'delete', keys: [...req.keys] })
    else if (req.type === 'deleteRange') throw new Error('Clear a table on one phone, not two.')
    else if (req.type === 'put' && req.changeSpec) {
      save.push({ table, type: 'update', keys: req.values.map(keyOf), changes: structuredClone(req.changeSpec) as Row })
    } else save.push({ table, type: req.type, rows: structuredClone([...req.values]) as Row[] })
  }

  /** Becomes what the server has. */
  async receive(tables: Map<string, Map<string, Row>>): Promise<void> {
    this.recording = false
    await this.db.transaction('rw', this.tables.map((t) => this.db.table(t)), async () => {
      for (const t of this.tables) {
        await this.db.table(t).clear()
        await this.db.table(t).bulkAdd([...(tables.get(t)?.values() ?? [])])
      }
    })
    this.recording = true
  }

  async contents(): Promise<Record<string, unknown[]>> {
    const out: Record<string, unknown[]> = {}
    for (const t of this.tables) out[t] = await this.db.table(t).toArray()
    return out
  }
}

/**
 * An account's database without the server, with the tables the add-on makes.
 * Like the real one, it writes whose a row is on the row it's handed.
 */
export function freshAccount(email?: string): WigwamDb {
  const db = openDb(`account-${crypto.randomUUID()}`, { addons: [] })
  const synced = [...TABLES, ...GROUP_TABLES].filter((t) => t !== 'settings')
  const mine = email ?? 'someone@example.com'
  db.version(100).stores({
    $logins: 'userId',
    $syncState: '',
    realms: 'realmId',
    members: 'id',
    ...Object.fromEntries(synced.map((t) => [`$${t}_mutations`, '++rev'])),
  })
  for (const name of [...synced, 'realms', 'members']) {
    db.table(name).hook('creating', (key, row: Row) => {
      row['owner'] ??= mine
      row['realmId'] ??= mine
      return key === undefined ? `mmb-${crypto.randomUUID()}` : undefined
    })
  }
  if (email) db.on('populate', (tx) => void tx.table('$logins').add({ userId: email, email, isLoggedIn: true }))
  return db
}

export class Server {
  private tables = new Map<string, Map<string, Row>>(SHARED.map((t) => [t, new Map()]))
  refused = 0

  async sync(phone: Phone): Promise<void> {
    for (const save of phone.saves.splice(0)) this.apply(save, phone.db)
    await phone.receive(structuredClone(this.tables))
  }

  private apply(save: Op[], db: WigwamDb): void {
    const keyOf = (table: string, row: Row) => {
      const path = db.table(table).schema.primKey.keyPath as string | string[]
      return idOf(Array.isArray(path) ? path.map((p) => row[p]) : row[path])
    }
    if (save.some((op) => op.type === 'add' && op.rows.some((row) => this.tables.get(op.table)!.has(keyOf(op.table, row))))) {
      this.refused++
      return
    }
    for (const op of save) {
      const table = this.tables.get(op.table)!
      if (op.type === 'delete') for (const key of op.keys) table.delete(idOf(key))
      else if (op.type === 'update') {
        // Nothing to change if another phone has deleted it.
        for (const key of op.keys) if (table.has(idOf(key))) setFields(table.get(idOf(key))!, structuredClone(op.changes))
      } else for (const row of op.rows) table.set(keyOf(op.table, row), row)
    }
  }
}

export function setFields(row: Row, changes: Row): void {
  for (const [path, value] of Object.entries(changes)) {
    const parts = path.split('.')
    const field = parts.pop()!
    let at = row
    for (const part of parts) at = (at[part] ??= {}) as Row
    if (value === undefined) delete at[field]
    else at[field] = value
  }
}
