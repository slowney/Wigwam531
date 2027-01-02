import { useLayoutEffect, useRef, type RefObject } from 'react'

// Where the workout scrolls to: the next set, or its card if that's been
// folded by hand, or once every set is done, the Finish button.
export const NEXT_SET_ID = 'next-set'
export const NEXT_CARD_ID = 'next-card'
export const WORKOUT_END_ID = 'workout-end'
/** Undo for the set before, when it's right above the next one's card. */
export const UNDO_ABOVE_ID = 'undo-above'
/** Where the lifts begin: whatever comes or goes above it moves them all. */
export const LIFTS_ID = 'workout-lifts'

/** Left free for the rest bar while there isn't one, so the next set doesn't move as rests come and go. */
const REST_ROOM = 73
/** Above the next set: its lift's name, and what's been done of it. */
const LEAD_REM = 9.5
/** Kept clear under it when it only just fits. */
const FOOT = 12
/** Between the header and an Undo under it: no more than the page has there, or whatever's above it peeks out. */
const GAP = 8

/**
 * How much to show above the next set. Undo for the set before starts `undo`
 * px above it when it's there, and it's no use out of sight.
 */
export function leadOver(rem: number, undo = 0): number {
  return Math.max(LEAD_REM * rem, undo + GAP)
}

/**
 * How far to scroll so something starts `offset` down the view. If its end
 * would be cut off there, it goes higher: the buttons are at the bottom of it.
 * `top` and `bottom` are measured from the top of the view.
 */
export function scrollFor(
  view: { scrollTop: number; height: number },
  target: { top: number; bottom: number },
  offset: number,
): number {
  const inPlace = view.scrollTop + target.top - offset
  const wholeThing = view.scrollTop + target.bottom + FOOT - view.height
  return Math.max(0, inPlace, wholeThing)
}

/**
 * Keeps the check mark under the thumb: whenever `key` changes (another set,
 * another lifter), the next set is scrolled to the same place on the screen.
 * It jumps there before the change is painted, since sliding would move the
 * button while someone's reaching for it.
 *
 * Between those, the page stays where it was put. A rest bar coming or going
 * in the header moves everything under it, and so do the tabs once someone
 * else is training too, so that's scrolled back out.
 */
export function useKeepInPlace(key: string | undefined, header: RefObject<HTMLElement | null>): void {
  const lastKey = useRef<string>(undefined)
  const lastTop = useRef<number>(undefined)
  useLayoutEffect(() => {
    const head = header.current
    const scroller = head?.closest('.scroller')
    if (!head || !scroller) return
    const top = document.getElementById(LIFTS_ID)?.offsetTop
    const grew = top === undefined || lastTop.current === undefined ? 0 : top - lastTop.current
    lastTop.current = top
    if (key === lastKey.current) {
      if (grew) scroller.scrollTop += grew
      return
    }
    lastKey.current = key
    const target = [NEXT_SET_ID, NEXT_CARD_ID, WORKOUT_END_ID].map((id) => document.getElementById(id)).find(Boolean)
    if (!target) return
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const resting = head.querySelector('.restbar') !== null
    const from = scroller.getBoundingClientRect().top
    const box = target.getBoundingClientRect()
    const undo = document.getElementById(UNDO_ABOVE_ID)?.getBoundingClientRect().top
    scroller.scrollTop = scrollFor(
      { scrollTop: scroller.scrollTop, height: scroller.clientHeight },
      { top: box.top - from, bottom: box.bottom - from },
      head.offsetHeight + (resting ? 0 : REST_ROOM) + leadOver(rem, undo === undefined ? undefined : box.top - undo),
    )
  })
}
