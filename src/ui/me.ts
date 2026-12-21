import { createContext, useContext } from 'react'
import type { ProfileRow } from '../db/db.ts'

/** Whose phone this is. App provides it to every screen that needs someone to show. */
export const Me = createContext<ProfileRow | undefined>(undefined)

export function useMe(): ProfileRow {
  const me = useContext(Me)
  if (!me) throw new Error('This screen needs to know whose phone it is.')
  return me
}
