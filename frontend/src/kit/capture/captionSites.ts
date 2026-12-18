// Shared by the editor family's capture tests (09c). Not a kit piece.
import { DROP } from './formsSites'
import { normalisedOuterHtml } from './renderSnapshot'

const CHECK = 'input[type="checkbox"], input[type="radio"]'

/**
 * Every field caption under `root`, in document order: each `<label>` / `<legend>` that does
 * not wrap a checkbox or radio (that is a checkbox's sentence, R3), the element a group names
 * through `aria-labelledby` (a dialog's title heading is not a field caption), and, for a bare `<label>` with no class of its own inside a
 * font-weighted wrapper, that wrapper (the face is on the wrapper), and the lodging section
 * heading. The caption is the part the migration replaces, so the fixture
 * pins it with what sits inside it.
 */
export function captionSites(root: ParentNode): string {
  const sites = new Set<Element>()
  for (const el of Array.from(root.querySelectorAll('label, legend'))) {
    if (el.querySelector(CHECK)) continue
    const parent = el.parentElement
    if (
      el.tagName === 'LABEL' &&
      !el.hasAttribute('class') &&
      parent &&
      /font-(medium|semibold)/.test(parent.getAttribute('class') ?? '')
    ) {
      sites.add(parent)
    } else {
      sites.add(el)
    }
  }
  // The lodging form's section heading: its `first:` classes tie the margin to the border.
  for (const heading of Array.from(root.querySelectorAll('[class*="first:border-t-0"]'))) {
    sites.add(heading)
  }
  for (const holder of Array.from(root.querySelectorAll('[aria-labelledby]'))) {
    for (const id of (holder.getAttribute('aria-labelledby') ?? '').split(/\s+/)) {
      const named = id ? holder.ownerDocument.getElementById(id) : null
      if (named && root.contains(named) && !/^H[1-6]$/.test(named.tagName)) sites.add(named)
    }
  }
  const ordered = Array.from(sites).filter(
    (el) => !Array.from(sites).some((other) => other !== el && other.contains(el))
  )
  ordered.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  if (ordered.length === 0) throw new Error('no caption found')
  return ordered.map((el) => normalisedOuterHtml(el, { dropAttributes: DROP })).join('\n')
}
