/**
 * Words set too weak or too small to read in LIGHT mode (`unpairedLight` holds the dark side). Measured on white and on
 * the pale tints these inks land under 4.5 to 1: a palette colour's 300 to 600 steps, any ink thinned with `/NN`, a
 * faded box, and white cards' grey 400s and 500s. 11px is the kit's smallest size for a word that isn't in a chip.
 */
const WEAK_INK =
  /^text-(?:(?:red|rose|orange|amber|yellow|green|emerald|teal|sky|blue|indigo|violet|purple|pink|forest)-(?:300|400|500|600)|(?:stone|gray|slate|zinc|neutral)-(?:300|400|500)|[a-z][a-z\d-]*\/\d+)$/
/** Any ink a class sets, a named one (`text-primary`) too; a size, an alignment or a wrap shares the prefix and is none. */
const INK =
  /^text-(?!(?:xs|sm|base|lg|xl|\dxl|left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)(?:\/|$))[a-z][a-z\d-]*(?:\/\d+)?$/
const FADED = /^opacity-(?:[1-9]|[1-8]\d)$/
const TOO_SMALL = /^text-\[(?:\d|10)(?:\.\d+)?px\]$/

const ownWords = (el: Element) =>
  [...el.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent)
    .join('')
    .trim()

/** `words: class` for every element that has words of its own and sets, or inherits, a weak class. Chips are skipped. */
export function weakInk(root: Element): string[] {
  const found: string[] = []
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const words = ownWords(el)
    if (!words || el.closest('.rounded-full.truncate, .rounded.truncate')) continue
    let ink: string | undefined
    for (let at: Element | null = el; at && root.contains(at); at = at.parentElement) {
      const own = [...at.classList]
      for (const token of own)
        if (FADED.test(token) || (at === el && TOO_SMALL.test(token)))
          found.push(`${words.slice(0, 30)}: ${token}`)
      // The nearest box that sets an ink decides it; a dark: ink never says anything about light mode.
      ink ??= own.find((token) => INK.test(token))
    }
    if (ink && WEAK_INK.test(ink)) found.push(`${words.slice(0, 30)}: ${ink}`)
  }
  return found
}
