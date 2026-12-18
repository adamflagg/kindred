import { absDollars, toCents } from '../../../kit/money'

/** D59's wording beside a Posted figure: "short $210" / "over $300"; null when CampMinder agrees. */
export function formatGap(locked: number, inCampMinder: number): string | null {
  const gap = toCents(inCampMinder) - toCents(locked)
  if (gap === 0) return null
  return `${gap < 0 ? 'short' : 'over'} ${absDollars(gap)}`
}
