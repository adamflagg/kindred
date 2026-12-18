// Shared by the picker family's commit-A capture tests (pickers.*.capture.test.tsx).
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

/**
 * Headless UI's transition state attributes. A closing or just-closed Listbox panel carries them for a
 * timing-dependent moment (`data-closed` came and went between two runs), so they cannot be pinned.
 * Set in commit A, before any fixture was final.
 */
export const PICKER_UNSTABLE: readonly string[] = [
  'data-closed',
  'data-enter',
  'data-leave',
  'data-transition',
]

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
export function capture(name: string, el: Element | null | undefined): void {
  if (!el) throw new Error(`capture ${name}: element not found`)
  expectFixture('picker', name, normalisedOuterHtml(el, { dropAttributes: PICKER_UNSTABLE }))
}

export function must<T extends Element>(el: T | null | undefined, what: string): T {
  if (!el) throw new Error(`not found: ${what}`)
  return el
}
