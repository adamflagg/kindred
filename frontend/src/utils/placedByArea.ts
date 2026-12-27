import type { ValidationStatistics } from '../services/solver'

/**
 * Placed of enrolled for Check Bunking and its PDF, one row per group. All-gender is a row only when someone is
 * enrolled in an all-gender session; empty when the statistics predate the field.
 */
export function placedByAreaRows(statistics: Pick<ValidationStatistics, 'placed_by_area'>) {
  const areas = statistics.placed_by_area
  if (!areas) return []
  return [
    { label: 'Girls', ...areas.girls },
    { label: 'Boys', ...areas.boys },
    ...(areas.all_gender.enrolled > 0 ? [{ label: 'All-gender', ...areas.all_gender }] : []),
  ]
}
