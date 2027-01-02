import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { live } from '../db/db.ts'

/** Something from the database, loaded again whenever any of it changes. Undefined while it loads. */
export function useLive<T>(load: () => T | Promise<T>, deps: unknown[]): T | undefined {
  return useLiveQuery(live(load), deps)
}

/** Re-renders on a fixed beat, for countdowns. */
export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs, enabled])
  return now
}

const TAP_GUARD_MS = 400

/**
 * Tells a real tap from the second half of a double tap. That second tap
 * lands on whatever has just appeared under the finger: the next lifter's
 * check mark, or "Tap again to delete". Pass a key that changes whenever the
 * buttons do; for a moment after each change, the returned check says no.
 */
export function useTapGuard(key: string): () => boolean {
  const changedAt = useRef(-Infinity)
  useLayoutEffect(() => {
    changedAt.current = performance.now()
  }, [key])
  return useCallback(() => performance.now() - changedAt.current >= TAP_GUARD_MS, [])
}

/**
 * A value once what belongs with it is there, and the one before until then.
 * Something saved is known a few frames before the screen has loaded it, and
 * showing one without the other moves everything twice.
 */
export function useOnceReady<T>(value: T, ready: boolean): T {
  const [shown, setShown] = useState(value)
  if (ready && shown !== value) setShown(value)
  return ready ? value : shown
}

/**
 * Keeps the screen on while a workout is open, so rest countdowns stay in
 * view. iOS drops the lock whenever the app is hidden, so it's taken again
 * each time the app comes back.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | undefined
    let stopped = false
    const acquire = () => {
      if (stopped || document.visibilityState !== 'visible') return
      navigator.wakeLock.request('screen').then(
        (l) => {
          if (stopped) void l.release()
          else lock = l
        },
        // Refused (low power mode, say): the screen just sleeps as usual.
        () => {},
      )
    }
    acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release()
    }
  }, [active])
}
