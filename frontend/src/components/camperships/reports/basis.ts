/** True when a report's figures span both bases: only then does a P or r badge tell the reader anything. */
export function isMixedBasis(bases: Iterable<'P' | 'r'>): boolean {
  const seen = new Set(bases)
  return seen.has('P') && seen.has('r')
}

export const BASIS_WORDS = {
  P: 'P (awarded = Posted)',
  r: 'r (as reported, typed once)',
  mixed: "P = the dashboard's Posted · r = as reported, typed once",
} as const
