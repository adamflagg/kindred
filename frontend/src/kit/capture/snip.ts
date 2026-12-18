// Capture helper for the covered sweep: the normalised HTML of just the named elements, so a
// heavy host (a panel, a modal) is proved by the face it draws and not by everything around it.
import { normalisedHtml, type NormaliseOptions } from './renderSnapshot'

export function snip(els: readonly Element[], options?: NormaliseOptions): string {
  const holder = document.createElement('div')
  for (const el of els) holder.appendChild(el.cloneNode(true))
  return normalisedHtml(holder, options)
}
