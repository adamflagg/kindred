/** A colour made for a white page: a pale fill, line or rule, or dark ink (grey from 500), under any variant (`hover:`). */
const LIGHT =
  /^(?:[a-z-]+:)*(?:(?:bg|border(?:-[trblxyse])?|divide)-(?:white|[a-z]+-(?:50|100|200|300))|text-(?:stone|gray)-500|(?:text|decoration)-[a-z]+-(?:600|700|800|900|950))(?:\/\d+)?$/

/** A size (`[13px]`), a side or a line style: it shares a colour's prefix and is no colour. */
const NOT_A_COLOUR =
  /-(?:xs|sm|base|lg|xl|\dxl|\[[\d.]+[a-z%]*\]|left|right|center|[trblxy]|[xy]-\d|\d|dotted|dashed|solid)$/

/** The one side a border's colour is for, if it names one. */
const sideOf = (token: string) => /(?:^|:)border-([trblxyse])-/.exec(token)?.[1]

/**
 * Every light-page colour under `root` whose element gives dark mode nothing for the same property, as
 * "words: class". Such a colour stays pale, or stays dark ink, when the page around it turns dark.
 */
export function unpairedLight(root: Element): string[] {
  const found: string[] = []
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const tokens = [...el.classList]
    const darks = tokens.filter((t) => t.startsWith('dark:')).map((t) => t.slice('dark:'.length))
    for (const token of tokens) {
      if (token.startsWith('dark:') || !LIGHT.test(token)) continue
      const side = sideOf(token)
      const property = token
        .replace(/-(?:white|[a-z]+-\d+)(?:\/\d+)?$/, '-')
        .replace(/border-[trblxyse]-$/, 'border-')
      // A dark colour for the whole border covers every side; one for a side covers only that side.
      const covers = (d: string) => sideOf(d) === undefined || sideOf(d) === side
      if (!darks.some((d) => d.startsWith(property) && !NOT_A_COLOUR.test(d) && covers(d)))
        found.push(`${el.textContent.slice(0, 30)}: ${token}`)
    }
  }
  return found
}
