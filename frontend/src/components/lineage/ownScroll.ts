/**
 * The scrolls the page makes by itself: to a card, and near an edge during a drag. A small confirm answers no to any
 * scroll outside it, so an edit waits until none of these can still arrive.
 */
import { prefersReducedMotion } from '../../utils/prefersReducedMotion'

/** Longer than a browser takes for a smooth scroll. */
const SMOOTH_MS = 1500
/** A scroll that is over at once still reports itself a frame later. */
const STEP_MS = 100

let until = -Infinity

/** For tests: nothing has scrolled. */
export function forgetOwnScroll(): void {
  until = -Infinity
}

const runsFor = (ms: number) => {
  until = Math.max(until, performance.now() + ms)
}

export function scrollToCard(card: Element): void {
  // jsdom has none.
  if (typeof card.scrollIntoView !== 'function') return
  runsFor(SMOOTH_MS)
  card.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
}

export function scrollBox(box: Element | Window, by: number): void {
  runsFor(STEP_MS)
  box.scrollBy(0, by)
}

/** Stops a scroll that may still run, and resolves when its last event is out; null when there is none. */
export function settleScroll(box: Element | null): Promise<void> | null {
  if (performance.now() > until) return null
  until = -Infinity
  box?.scrollTo({ top: box.scrollTop, behavior: 'instant' })
  window.scrollTo({ top: window.scrollY, behavior: 'instant' })
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}
