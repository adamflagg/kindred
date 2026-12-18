// Shared by the checkbox family's capture tests (09a). Not a kit piece.
import { normalisedOuterHtml } from './renderSnapshot'

export const BOX_SELECTOR = 'input[type="checkbox"], input[type="radio"], [role="switch"]'

/** Unstable attributes dropped from every forms capture. */
export const DROP = ['data-headlessui-state'] as const

/**
 * The markup around every checkbox / radio / switch under `root`: each box's enclosing
 * `<label>` (or its parent when it has none), de-duplicated, in document order. The box is
 * the part the migration replaces, so the fixture pins the box and what sits beside it.
 */
export function boxSites(root: ParentNode): string {
  const seen = new Set<Element>()
  const parts: string[] = []
  for (const box of Array.from(root.querySelectorAll(BOX_SELECTOR))) {
    const site = box.closest('label') ?? box.parentElement
    if (!site || seen.has(site)) continue
    seen.add(site)
    parts.push(normalisedOuterHtml(site, { dropAttributes: DROP }))
  }
  if (parts.length === 0) throw new Error('no checkbox, radio or switch found')
  return parts.join('\n')
}
