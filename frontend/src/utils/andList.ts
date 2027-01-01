/** "a", "a and b", "a, b and c"; with `or`, "a, b or c". */
export function andList(items: readonly string[], word: 'and' | 'or' = 'and'): string {
  return items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1) ?? ''}`
}
