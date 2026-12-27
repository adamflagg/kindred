/** A colour made for a white page: a pale fill, line or rule, or dark ink, under any variant (`hover:`). */
const LIGHT =
  /^(?:[a-z-]+:)*(?:(?:bg|border|divide)-(?:white|[a-z]+-(?:50|100|200|300))|text-[a-z]+-(?:600|700|800|900|950))(?:\/\d+)?$/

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
      const property = token.replace(/-(?:white|[a-z]+-\d+)(?:\/\d+)?$/, '-')
      if (!darks.some((d) => d.startsWith(property)))
        found.push(`${el.textContent.slice(0, 30)}: ${token}`)
    }
  }
  return found
}
