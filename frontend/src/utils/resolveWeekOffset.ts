import type { ForecastPoint, WeekOption } from '../types/forecast'

/**
 * Resolve the picked point when weekOptions change (e.g., year switch or initial load).
 * Returns the new point to use, or undefined if no change needed.
 *
 * Day 1 of an opening stays picked in a season that has it, else the page goes to today's point. A week is never
 * resolved to one.
 *
 * @param current - Current point (a day offset, an opening, or null = "Today")
 * @param newOptions - Week options for the selected year
 * @param todayWeek - Today's week number in the current season (from the
 *   latest year's Today entry). Used to find the equivalent week when
 *   switching to a past season.
 */
export function resolveWeekOffset(
  current: ForecastPoint,
  newOptions: WeekOption[],
  todayWeek: number | null
): number | null | undefined {
  if (newOptions.length === 0) return undefined

  const hasTodayOption = newOptions.some((o) => o.is_today)
  const weeks = newOptions.filter((o) => !o.opening)
  const isOpening = typeof current === 'string'

  if (isOpening && newOptions.some((o) => o.opening === current)) return undefined

  // Current season with Today → live mode (null)
  if ((current === null || isOpening) && hasTodayOption) return isOpening ? null : undefined

  // Past season (no Today): find the equivalent of today's week
  if (current === null || isOpening) {
    if (todayWeek !== null) {
      return findClosestWeek(weeks, todayWeek)
    }
    // todayWeek not yet loaded — caller should wait before remapping
    return undefined
  }

  // Specific week selected — check if it exists in new options
  const match = weeks.find((o) => o.day_offset === current)
  if (match) return undefined

  // No exact match — find closest week by week_number
  return findClosestWeek(weeks, Math.floor(current / 7) + 1)
}

function findClosestWeek(options: WeekOption[], targetWeek: number): number {
  const closest = options.reduce((prev, curr) =>
    Math.abs(curr.week_number - targetWeek) < Math.abs(prev.week_number - targetWeek) ? curr : prev
  )
  return closest.day_offset
}
