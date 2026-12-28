import type { ForecastPick, WeekOption } from '../types/forecast'

/** What an option reads the page at. An opening's day can also be a week's last, so its name is what's picked. */
export const pointOf = (option: WeekOption) =>
  option.is_final ? 'final' : (option.opening ?? option.day_offset)

/** The weeks themselves: neither Day 1 of an opening nor Final, which only stand among them. */
export const isWeek = (option: WeekOption) => typeof pointOf(option) === 'number'

/**
 * Resolve the picked point when weekOptions change (e.g., year switch or initial load).
 * Returns the new point to use, or undefined if no change needed.
 *
 * Day 1 of an opening, or Final, stays picked in a season that has it, else the page goes to today's point. A week is
 * never resolved to one. The week today is in is Today, never a day: a day would read it as a past week.
 *
 * @param current - Current point (a day offset, an opening, Final, Today by name, or null = nothing picked)
 * @param newOptions - Week options for the selected year, once loaded. None means its registration has not opened,
 *   so nothing stays picked
 * @param todayWeek - Today's week number in the current season (from the
 *   latest year's Today entry). Used to find the equivalent week when
 *   switching to an older season.
 * @param older - A newer season exists. Such a season opens on that one's week even while its own weeks still run (its
 *   last program is in December, the next season's sign-ups open in November), so its Today is 'today', not null.
 */
export function resolveWeekOffset(
  current: ForecastPick,
  newOptions: WeekOption[],
  todayWeek: number | null,
  older = false
): ForecastPick | undefined {
  if (newOptions.length === 0) return current === null ? undefined : null

  const weeks = newOptions.filter(isWeek)
  const today = older ? 'today' : null
  const landOn = (week: number) => {
    const closest = findClosestWeek(weeks, week)
    return closest.is_today ? today : closest.day_offset
  }

  if (typeof current === 'number') {
    const match = weeks.find((o) => o.day_offset === current)
    if (match) return match.is_today ? today : undefined
    // No exact match — find closest week by week_number
    return landOn(Math.floor(current / 7) + 1)
  }

  if (current !== null && newOptions.some((o) => pointOf(o) === current)) return undefined

  if (newOptions.some((o) => o.is_today)) {
    if (!older) return current === null ? undefined : null
    if (current === 'today') return undefined
    // Final and Today both read the season as it is now
    if (current === 'final') return today
    // No newer season's week to open on
    if (todayWeek === null) return current === null ? undefined : null
  }

  // The equivalent of today's week. Not yet loaded: the caller should wait before remapping
  return todayWeek === null ? undefined : landOn(todayWeek)
}

function findClosestWeek(options: WeekOption[], targetWeek: number): WeekOption {
  return options.reduce((prev, curr) =>
    Math.abs(curr.week_number - targetWeek) < Math.abs(prev.week_number - targetWeek) ? curr : prev
  )
}
