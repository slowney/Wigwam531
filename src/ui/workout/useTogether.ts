import { useEffect, useMemo, useState } from 'react'
import type { SessionRow } from '../../db/db.ts'
import { isLive, loadTogether, onLiveChange, showTraining, type Together } from '../../db/together.ts'
import { whoseTurn, type NowTraining } from '../../engine/together.ts'
import { useLive } from '../hooks.ts'
import { nowOf, onlyStarted } from './now.ts'
import type { View } from './view.ts'

/** A connection that drops for a moment isn't worth a word. */
const NOTICE_MS = 10_000

export interface TrainingTogether extends Together {
  /** Whose go it is on the bar. Undefined unless at least two are on their main lifts. */
  turn?: NowTraining
  /** The others' sets may be behind. */
  offline: boolean
}

/** The others in this workout, and tells them what this phone's owner is doing. */
export function useTogether(session: SessionRow | undefined, views: View[]): TrainingTogether | undefined {
  const together = useLive(() => loadTogether(), [])
  const { me, shows, others } = together ?? {}
  const view = views.find((v) => v.person.profile.id === me)
  const mine = useMemo(() => (session && view && shows ? nowOf(view, session) : undefined), [session, view, shows])
  const company = (others?.length ?? 0) > 0
  useEffect(() => {
    if (mine) void showTraining(company ? mine : onlyStarted(mine)).catch((e: unknown) => console.error("The others couldn't be told", e))
  }, [mine, company])
  const offline = useOffline(company)
  return useMemo(
    () => together && { ...together, turn: mine && others?.length ? whoseTurn([mine, ...others]) : undefined, offline },
    [together, others, mine, offline],
  )
}

function useOffline(watch: boolean): boolean {
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    if (!watch) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      if (isLive()) {
        clearTimeout(timer)
        timer = undefined
        setOffline(false)
      } else timer ??= setTimeout(() => setOffline(true), NOTICE_MS)
    }
    check()
    const stop = onLiveChange(check)
    return () => {
      stop()
      clearTimeout(timer)
      setOffline(false)
    }
  }, [watch])
  return offline
}
