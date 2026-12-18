// Shared by the table capture tests (plan 04): serialises each matched element itself, so its own
// class attribute is in the fixture. `frame` climbs that many parents first (a look's wrap slot).
import { normalisedHtml } from './renderSnapshot'

export function tablesOf(root: Element, selector = 'table', frame = 0): string {
  const found = Array.from(root.querySelectorAll(selector))
  if (found.length === 0) throw new Error(`tablesOf: nothing matched "${selector}"`)
  return found
    .map((el) => {
      let target: Element = el
      for (let i = 0; i < frame; i += 1) {
        if (!target.parentElement) throw new Error('tablesOf: frame climbs past the root')
        target = target.parentElement
      }
      const holder = document.createElement('div')
      holder.appendChild(target.cloneNode(true))
      return normalisedHtml(holder)
    })
    .join('\n\n')
}
