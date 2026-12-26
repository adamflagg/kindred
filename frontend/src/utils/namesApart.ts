/**
 * THE ONE RULE for names that would print the same (owner, 2026-12-23, #2790).
 *
 * Each item brings its names, shortest first, ending in its full name. Items whose names would read the same all
 * move to their next longer one, until none do. Two items with one full name are one thing listed twice (or cannot be
 * told apart at all), so they never move each other.
 */
export function namesApart(items: ReadonlyArray<readonly string[]>): string[] {
  const at = items.map(() => 0)
  const label = (i: number) => items[i]?.[at[i] ?? 0] ?? ''
  const full = (i: number) => items[i]?.at(-1) ?? ''
  for (;;) {
    const owners = new Map<string, Set<string>>()
    items.forEach((_, i) => {
      owners.set(label(i), (owners.get(label(i)) ?? new Set()).add(full(i)))
    })
    const longer = items.flatMap((names, i) =>
      (owners.get(label(i))?.size ?? 0) > 1 && (at[i] ?? 0) < names.length - 1 ? [i] : []
    )
    if (longer.length === 0) return items.map((_, i) => label(i))
    for (const i of longer) at[i] = (at[i] ?? 0) + 1
  }
}
