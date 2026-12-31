/**
 * Where the last edit was asked from, so its question can open there: the plan comes back from the server first, and
 * by then a refetch may have taken the button away. Whatever starts an edit records itself. A picker's rows do not: the
 * button that opened the picker asked. A drop records the card it landed on.
 */
import { pageWidth } from '../../kit/pageWidth'
import type { AnchorRect } from '../../kit/useAnchoredOverlay'

let asker: { el: Element; was: AnchorRect } | null = null

function rectOf(el: Element): AnchorRect {
  const { top, left, width, height } = el.getBoundingClientRect()
  return { top, left, width, height }
}

export function recordAsker(el: Element): void {
  asker = { el, was: rectOf(el) }
}

/** For tests: nothing has asked. */
export function forgetAsker(): void {
  asker = null
}

const within = (at: number, size: number, screen: number) =>
  Math.max(0, Math.min(at, screen - size))

/** The asking button's place now, or its last one when it is gone; always on the screen. */
export function askedAt(): AnchorRect {
  if (!asker) {
    return { top: window.innerHeight / 3, left: pageWidth() / 2, width: 0, height: 0 }
  }
  const { top, left, width, height } = asker.el.isConnected ? rectOf(asker.el) : asker.was
  return {
    top: within(top, height, window.innerHeight),
    left: within(left, width, pageWidth()),
    width,
    height,
  }
}
