import { db as defaultDb, getSetting, setSetting, type EntryRow, type SessionRow, type WigwamDb } from './db.ts'

// What this phone's workout screen is showing: whose tab is open, whether it
// moves on by itself, and which exercises are folded. Saved, so a reload lands
// in the same place, but kept in settings and out of the workout's own rows:
// those are to be shared, and one phone's taps mustn't move another's screen.

const SCREEN = 'workoutScreen'

interface Saved {
  /** The workout the tab and Rotate were chosen in. */
  sessionId?: string
  activeProfileId?: string
  rotate?: boolean
  /** By entry id, then slot id: true is folded, false is opened. */
  folded?: Record<string, Record<string, boolean>>
}

export interface WorkoutScreen {
  /** Undefined for a day that's only planned. */
  activeProfileId?: string
  /** Jump to the next lifter's tab after each logged set. */
  rotate: boolean
  folded: (entry: EntryRow) => Record<string, boolean>
}

/** Falls back to what the rows say: how the workout started, or how it stood before this was kept here. */
export async function loadScreen(session: SessionRow | undefined, db: WigwamDb = defaultDb): Promise<WorkoutScreen> {
  const saved = await getSetting<Saved>(SCREEN, {}, db)
  const here = session && saved.sessionId === session.id ? saved : undefined
  return {
    activeProfileId: here?.activeProfileId ?? session?.activeProfileId,
    rotate: here?.rotate ?? session?.rotate ?? false,
    folded: (entry) => ({ ...entry.collapsed, ...saved.folded?.[entry.id] }),
  }
}

async function change(sessionId: string, changes: Pick<Saved, 'activeProfileId' | 'rotate'>, db: WigwamDb): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const saved = await getSetting<Saved>(SCREEN, {}, db)
    const same = saved.sessionId === sessionId ? saved : { folded: saved.folded }
    await setSetting(SCREEN, { ...same, sessionId, ...changes }, db)
  })
}

export const setActiveProfile = (sessionId: string, activeProfileId: string, db: WigwamDb = defaultDb): Promise<void> =>
  change(sessionId, { activeProfileId }, db)

export const setRotate = (sessionId: string, rotate: boolean, db: WigwamDb = defaultDb): Promise<void> =>
  change(sessionId, { rotate }, db)

/** Remembers an exercise folded or opened by hand. Workouts that are over are forgotten, so it stays small. */
export async function setCollapsed(
  entryId: string,
  slotId: string,
  collapsed: boolean,
  db: WigwamDb = defaultDb,
): Promise<void> {
  await db.transaction('rw', [db.settings, db.entries], async () => {
    const saved = await getSetting<Saved>(SCREEN, {}, db)
    const folded = { ...saved.folded, [entryId]: { ...saved.folded?.[entryId], [slotId]: collapsed } }
    for (const entry of await db.entries.bulkGet(Object.keys(folded))) {
      if (entry?.status === 'done' || entry?.status === 'empty') delete folded[entry.id]
    }
    await setSetting(SCREEN, { ...saved, folded }, db)
  })
}
