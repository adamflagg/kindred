// Shared by the field family's capture tests (09b). Not a kit piece.
import { DROP } from './formsSites'
import { normalisedOuterHtml } from './renderSnapshot'

export const FIELD_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea'

interface FieldSitesOptions {
  /** Serialise each field's parent instead of the field (for a field drawn with a glyph). */
  withParent?: boolean
  /** Keep only fields whose placeholder or aria-label matches. */
  only?: RegExp
}

/**
 * Every text, number, date, search, file and range field (and textarea) under `root`, in
 * document order. The field is the part the migration replaces, so the fixture pins the
 * element alone, or with its parent when `withParent` is set.
 */
export function fieldSites(root: ParentNode, options: FieldSitesOptions = {}): string {
  const seen = new Set<Element>()
  const parts: string[] = []
  for (const field of Array.from(root.querySelectorAll(FIELD_SELECTOR))) {
    if (options.only) {
      const name = `${field.getAttribute('placeholder') ?? ''} ${field.getAttribute('aria-label') ?? ''}`
      if (!options.only.test(name)) continue
    }
    const site = options.withParent ? field.parentElement : field
    if (!site || seen.has(site)) continue
    seen.add(site)
    parts.push(normalisedOuterHtml(site, { dropAttributes: DROP }))
  }
  if (parts.length === 0) throw new Error('no field found')
  return parts.join('\n')
}
