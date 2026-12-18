// Shared helpers for the plan 06 toolbar capture tests (commit A).
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'

/** A detached div holding clones of each element, in order. */
export function boxOf(...els: Element[]): Element {
  const host = document.createElement('div')
  for (const el of els) host.appendChild(el.cloneNode(true))
  return host
}

/** The element's whole outer markup (shell included), normalised. */
export function outer(el: Element | null | undefined): string {
  if (!el) throw new Error('no element to pin')
  return normalisedOuterHtml(el)
}

/** Several elements' outer markup, normalised, as one string. */
export function outerAll(...els: Element[]): string {
  return normalisedHtml(boxOf(...els))
}

export function need<T extends Element>(el: T | null | undefined, what: string): T {
  if (!el) throw new Error(`capture anchor missing: ${what}`)
  return el
}
