import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import type { ForecastPick, ForecastPoint } from '../types/forecast'
import { pointOf, resolveWeekOffset } from '../utils/resolveWeekOffset'
import { useCurrentYear } from './useCurrentYear'
import { useWeekOptions } from './useWeekOptions'

const WEEK_PARAM = 'week'
const NAMED: readonly unknown[] = ['priority', 'early', 'open', 'final', 'today']

/** `?week=35`, `early`, `final` or `today`; null (nothing picked) for anything else. A week is read at its last day. */
function parseWeek(raw: string | null): ForecastPick {
  if (NAMED.includes(raw)) return raw as ForecastPick
  if (raw === null || !/^\d{1,2}$/.test(raw)) return null
  const week = Number(raw)
  return week === 0 ? -1 : week * 7 - 1
}

const weekOf = (point: ForecastPick) =>
  typeof point === 'number' ? String(Math.floor(point / 7) + 1) : point

/**
 * What Forecast is read at, and the menu it is picked from. The pick is in the link (`week=`), so it outlives the page:
 * the first time a season is opened, the layout takes the page away while it asks whether anyone is in it. The page's own
 * choice, today's week, is never written there, or a later visit would take it for a pick.
 */
export function useForecastPoint() {
  const { currentYear, availableYears } = useCurrentYear()
  const [searchParams, setSearchParams] = useSearchParams()
  const picked = parseWeek(searchParams.get(WEEK_PARAM))
  const { data: weekOptions, isPending } = useWeekOptions(currentYear)

  // Always know "today's week" from the latest (current) season — React Query
  // deduplicates when currentYear === latestYear, so no extra fetch in that case
  const latestYear = Math.max(0, ...availableYears)
  const { data: latestYearOptions = [], isPending: latestPending } = useWeekOptions(latestYear)
  const todayWeek = latestYearOptions.find((o) => o.is_today)?.week_number ?? null

  const older = currentYear < latestYear

  const setPick = (point: ForecastPick) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        const week = weekOf(point)
        if (week === null) next.delete(WEEK_PARAM)
        else next.set(WEEK_PARAM, week)
        return next
      },
      { replace: true }
    )

  // Where the pick lands in this season; undefined when it stands. Only once the season's weeks have loaded: while they
  // load, or when they fail to, the pick is kept. Read while drawing, so once they are known another season's day is
  // never asked for
  const moved = weekOptions && resolveWeekOffset(picked, weekOptions, todayWeek, older)
  const landed = moved === undefined ? picked : moved
  // The link follows a pick that landed elsewhere, so it does not come back behind the season. A name this season does
  // not have leaves the link: the week it lands on is the page's own choice. Today by name is no such choice
  useEffect(() => {
    if (picked === null || weekOf(landed) === weekOf(picked)) return
    setPick(typeof picked === 'string' && landed !== 'today' ? null : landed)
  })

  // A name picked in another season is asked for only once this one is known to have it
  const offered =
    typeof landed !== 'string' ||
    (weekOptions ?? []).some((o) => (landed === 'today' ? o.is_today : pointOf(o) === landed))
  const point = offered && landed !== 'today' ? landed : null
  // Nothing picked reads the season as it is now, which is its Final once its weeks have run out
  const over = weekOptions?.some((o) => o.is_final) ?? false
  // An older season with nothing picked, or a name it does not have, opens on the newest season's week
  const opensOnNewest = older && (landed === null || !offered)

  return {
    point: point === null && over ? ('final' as const) : point,
    /** Null is Today, which an older season's link says by name. */
    setPoint: (next: ForecastPoint) => setPick(next === null && older ? 'today' : next),
    weekOptions: weekOptions ?? [],
    /**
     * Ask for nothing yet: the pick is a name this season is not yet known to have, or the week an older season opens on
     * is not known. Its count as of now would show first, then change by itself.
     */
    waiting: (isPending && !offered) || (opensOnNewest && (isPending || latestPending)),
  }
}
