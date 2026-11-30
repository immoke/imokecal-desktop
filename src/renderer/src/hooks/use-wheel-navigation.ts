import React, { useCallback, useRef } from 'react'
import {
  monthWheelStep, WHEEL_DELTA_THRESHOLD, WHEEL_GESTURE_GAP_MS, wheelNavigation, type ScrollerMetrics
} from '../lib/wheel-navigation'

interface WheelNavigationOptions {
  onPrev?: () => void
  onNext?: () => void
  onMonths?: (months: number) => void
  /**
   * A scroll container inside the region this is attached to, when there is
   * one. The wheel only defers to it while the pointer is actually inside it -
   * wheeling over the day names next to it navigates at once.
   */
  scrollerRef?: React.RefObject<HTMLElement | null>
}

/**
 * Wheel-to-navigate. Month and Year attach it to their root, Day and Week to
 * their header band - their hour grid keeps the wheel for scrolling hours.
 *
 * Returns a handler for `onWheel`; the step maths lives in
 * `lib/wheel-navigation.ts` and is unit-tested without a DOM.
 */
export function useWheelNavigation({
  onPrev,
  onNext,
  onMonths,
  scrollerRef
}: WheelNavigationOptions): (e: React.WheelEvent) => void {
  const lastWheelAt = useRef(0)
  const monthRemainder = useRef(0)

  return useCallback(
    (e: React.WheelEvent) => {
      const target = e.target as Node | null

      // React bubbles events through the component tree, so a wheel inside a
      // portalled overlay this view rendered (the day peek popover, the drop
      // action menu) arrives here too. Those scroll themselves; DOM
      // containment is what tells them apart from the canvas.
      if (target && !e.currentTarget.contains(target)) return
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      if (onMonths) {
        const now = Date.now()
        const newGesture = now - lastWheelAt.current >= WHEEL_GESTURE_GAP_MS
        const previous = newGesture ? 0 : monthRemainder.current
        const pixels = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 100 : 1)
        const step = monthWheelStep(pixels, previous)
        const singleStep = !step.months && newGesture && Math.abs(pixels) >= WHEEL_DELTA_THRESHOLD
        monthRemainder.current = singleStep ? 0 : step.remainder
        lastWheelAt.current = now
        if (singleStep || step.months) onMonths(step.months || Math.sign(pixels))
        return
      }

      const el = scrollerRef?.current ?? null
      const inside = el !== null && target !== null && el.contains(target)
      const scroller: ScrollerMetrics | null =
        inside && el
          ? { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
          : null

      const outcome = wheelNavigation({
        deltaY: e.deltaY,
        now: Date.now(),
        lastWheelAt: lastWheelAt.current,
        scroller
      })
      lastWheelAt.current = outcome.lastWheelAt

      if (outcome.step === 1) onNext?.()
      else if (outcome.step === -1) onPrev?.()
    },
    [onPrev, onNext, onMonths, scrollerRef]
  )
}
