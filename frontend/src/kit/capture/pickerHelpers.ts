import { act } from '@testing-library/react'
import { vi } from 'vitest'

// Shared by the picker family's commit-A capture tests (pickers.*.capture.test.tsx).
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

/**
 * Headless UI's transition state attributes. R5: none is dropped, because classes in these fixtures
 * (`data-[closed]:`, `data-closed:`, `data-leave:`) are keyed on them. Instead `settled` waits for
 * every enter/leave transition inside the captured element to finish, so the resting state is pinned.
 */
const TRANSITION_ATTRS = '[data-closed],[data-enter],[data-leave],[data-transition]'

/**
 * Resolves once no element inside (or being) `el` is mid-transition. Written as a poll rather than
 * `waitFor`, which hangs when a test has faked setTimeout (the analytics tests do).
 */
export async function settled(el: Element): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (!el.matches(TRANSITION_ATTRS) && !el.querySelector(TRANSITION_ATTRS)) return
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(50)
      else await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
  throw new Error('capture: element never finished its enter/leave transition')
}

/** The nearest common ancestor of the given elements. */
export function around(...els: Element[]): Element {
  const first = els[0]
  if (!first) throw new Error('around() needs at least one element')
  let node: Element | null = first
  while (node) {
    const candidate: Element = node
    if (els.every((el) => candidate.contains(el))) return candidate
    node = node.parentElement
  }
  throw new Error('around(): elements share no ancestor')
}

/** Captures `el` itself (its own tag and classes included) as the picker fixture `name`. */
export async function capture(name: string, el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error(`capture ${name}: element not found`)
  await settled(el)
  expectFixture('picker', name, normalisedOuterHtml(el))
}

export function must<T extends Element>(el: T | null | undefined, what: string): T {
  if (!el) throw new Error(`not found: ${what}`)
  return el
}
