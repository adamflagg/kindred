import type { ForecastPoint, WeekOption } from '../types/forecast'

/** What an option reads the page at. An opening's day can also be a week's last, so its name is what's picked. */
export const pointOf = (option: WeekOption) =>
  option.is_final ? 'final' : (option.opening ?? option.day_offset)

/**
 * Resolve the picked point when weekOptions change (e.g., year switch or initial load).
 * Returns the new point to use, or undefined if no change needed.
 *
 * Day 1 of an opening, or Final, stays picked in a season that has it, else the page goes to today's point. A week is
 * never resolved to one. The week today is in is Today (null), never a day: a day would read it as a past week.
 *
 * @param current - Current point (a day offset, an opening, Final, or null = "Today")
 * @param newOptions - Week options for the selected year, once loaded. None means its registration has not opened,
 *   so nothing stays picked
 * @param todayWeek - Today's week number in the current season (from the
 *   latest year's Today entry). Used to find the equivalent week when
 *   switching to a past season.
 */
export function resolveWeekOffset(
  current: ForecastPoint,
  newOptions: WeekOption[],
  todayWeek: number | null
): number | null | undefined {
  if (newOptions.length === 0) return current === null ? undefined : null

  const hasTodayOption = newOptions.some((o) => o.is_today)
  const weeks = newOptions.filter((o) => typeof pointOf(o) === 'number')
  const isNamed = typeof current === 'string'

  if (isNamed && newOptions.some((o) => pointOf(o) === current)) return undefined

  // Current season with Today → live mode (null)
  if ((current === null || isNamed) && hasTodayOption) return isNamed ? null : undefined

  // Past season (no Today): find the equivalent of today's week
  if (current === null || isNamed) {
    if (todayWeek !== null) {
      return findClosestWeek(weeks, todayWeek)
    }
    // todayWeek not yet loaded — caller should wait before remapping
    return undefined
  }

  // Specific week selected — check if it exists in new options
  const match = weeks.find((o) => o.day_offset === current)
  if (match) return match.is_today ? null : undefined

  // No exact match — find closest week by week_number
  return findClosestWeek(weeks, Math.floor(current / 7) + 1)
}

function findClosestWeek(options: WeekOption[], targetWeek: number): number | null {
  const closest = options.reduce((prev, curr) =>
    Math.abs(curr.week_number - targetWeek) < Math.abs(prev.week_number - targetWeek) ? curr : prev
  )
  return closest.is_today ? null : closest.day_offset
}
