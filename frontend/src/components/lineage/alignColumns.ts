/**
 * How far to push each row down so joined cards sit across from each other (spec 4.3). A difference of up to 14 px
 * stays, as a gentle slope in the line; closing every one would leave blank gaps. Numbers only: `useBookLayout`
 * measures the rows and writes the margins.
 */
const SLOPE = 14

export interface AlignItem {
  key: string
  /** Its top with no row pushed down. */
  top: number
}

/** One row of a column: a card, a ghost, or a frame with everything in it. */
export interface AlignBlock {
  items: readonly AlignItem[]
}

/** The margin over each row, older column and newer column. `links` run from a newer key to an older one. */
export function alignColumns(
  older: readonly AlignBlock[],
  newer: readonly AlignBlock[],
  links: ReadonlyArray<{ from: string; to: string }>
): { older: number[]; newer: number[] } {
  const margins = { older: older.map(() => 0), newer: newer.map(() => 0) }
  const at = new Map<string, { row: number; top: number }>()
  newer.forEach((block, row) => {
    for (const item of block.items) at.set(item.key, { row, top: item.top })
  })
  const pushed = (of: readonly number[], row: number) =>
    of.slice(0, row + 1).reduce((sum, m) => sum + m, 0)

  // A newer row is pushed at most once, or the second of its lines would undo the first.
  const used = new Set<number>()
  older.forEach((block, row) => {
    for (const item of block.items) {
      const across = links.flatMap((l) => (l.to === item.key ? (at.get(l.from) ?? []) : []))
      if (!across.length) continue
      const now = across.map((a) => ({ row: a.row, top: a.top + pushed(margins.newer, a.row) }))
      const highest = now.reduce((x, y) => (x.top <= y.top ? x : y))
      const gap = highest.top - (item.top + pushed(margins.older, row))
      if (gap > SLOPE) margins.older[row] = (margins.older[row] ?? 0) + gap
      else if (gap < -SLOPE && !used.has(highest.row)) {
        margins.newer[highest.row] = (margins.newer[highest.row] ?? 0) - gap
      }
      for (const a of across) used.add(a.row)
      break
    }
  })
  return margins
}
