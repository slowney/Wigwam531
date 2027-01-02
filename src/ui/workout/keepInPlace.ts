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
/** Where the accessories begin. */
export const ACCESSORIES_ID = 'workout-accessories'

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

/** Whether these are the same ones in another order. One that comes or goes, from someone else's phone say, isn't a move. */
export function isReordered(before: ReadonlyArray<string>, after: ReadonlyArray<string>): boolean {
  return before.length === after.length && before.some((id, i) => id !== after[i]) && before.every((id) => after.includes(id))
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
 *
 * Moving an accessory takes it away from where it was tapped, so then the page
 * goes to where it went: under the next set, or with a main lift up, to the
 * start of the accessories. `order` is their ids.
 */
export function useKeepInPlace(key: string | undefined, order: ReadonlyArray<string>, header: RefObject<HTMLElement | null>): void {
  const lastKey = useRef<string>(undefined)
  const lastTop = useRef<number>(undefined)
  const lastOrder = useRef(order)
  useLayoutEffect(() => {
    const head = header.current
    const scroller = head?.closest('.scroller')
    if (!head || !scroller) return
    const top = document.getElementById(LIFTS_ID)?.offsetTop
    const grew = top === undefined || lastTop.current === undefined ? 0 : top - lastTop.current
    lastTop.current = top
    const moved = isReordered(lastOrder.current, order)
    lastOrder.current = order
    const sameSet = key === lastKey.current
    lastKey.current = key
    if (sameSet && grew) scroller.scrollTop += grew
    if (sameSet && !moved) return
    const target = [NEXT_SET_ID, NEXT_CARD_ID, WORKOUT_END_ID].map((id) => document.getElementById(id)).find(Boolean)
    if (!target) return
    const resting = head.querySelector('.restbar') !== null
    const from = scroller.getBoundingClientRect().top
    const clear = head.offsetHeight + (resting ? 0 : REST_ROOM)
    const box = target.getBoundingClientRect()
    const accessories = document.getElementById(ACCESSORIES_ID)?.getBoundingClientRect().top
    if (sameSet && accessories !== undefined && box.top < accessories) {
      // A main lift is up, and that's not where anyone moving accessories is looking.
      const hidden = from + clear - accessories
      if (hidden > 0) scroller.scrollTop -= hidden
      return
    }
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const undo = document.getElementById(UNDO_ABOVE_ID)?.getBoundingClientRect().top
    scroller.scrollTop = scrollFor(
      { scrollTop: scroller.scrollTop, height: scroller.clientHeight },
      { top: box.top - from, bottom: box.bottom - from },
      clear + leadOver(rem, undo === undefined ? undefined : box.top - undo),
    )
  })
}
