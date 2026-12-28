/** The orders Geographic lists places in. */

export const byName = (a: { readonly name: string }, b: { readonly name: string }) =>
  a.name.localeCompare(b.name)

/** Most campers first; places with the same number by name. */
export const largestFirst = <T extends { readonly name: string; readonly count: number }>(
  a: T,
  b: T
) => b.count - a.count || byName(a, b)
