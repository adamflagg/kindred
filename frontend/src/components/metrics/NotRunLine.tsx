/**
 * A picked session the season on screen did not run (the season was changed, or an old link opened): said above the
 * page, never quietly dropped (#3513). With no picked session left, what the page shows.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router'
import { useCurrentYear } from '../../hooks/useCurrentYear'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import { useMetricsSessions, type MetricsSession } from '../../hooks/useMetricsSessions'
import { scopeWho } from '../../pages/metrics/scopeLine'
import { andList } from '../../utils/andList'
import { noProgramIn } from '../../utils/noProgramIn'
import { liveOnly } from '../../utils/retired'
import { hasLength } from '../../utils/sessionTypePredicates'
import { getSessionLengthCategory } from '../../utils/sessionUtils'
import { LENGTH_ONLY_FILTERS } from './metricsControls'
import { queryKeys } from '../../utils/queryKeys'
import { pickedSessionName } from '../../utils/sessionName'

export function NotRunLine() {
  const { currentYear } = useCurrentYear()
  const session = useMetricsSession()
  const queryClient = useQueryClient()
  const { notRun, pick } = session
  if (notRun.length === 0) return null

  // The season they were picked in has just been on screen, so its list is still here; a link opened cold has none.
  const seen = queryClient
    .getQueriesData<MetricsSession[]>({ queryKey: queryKeys.metricsSessionsRoot() })
    .flatMap(([, sessions]) => sessions ?? [])
  const names = notRun.flatMap((id) => seen.filter((s) => s.cm_id === id).slice(0, 1))
  const unnamed = notRun.length - names.length
  const words = [
    ...names.map(pickedSessionName),
    ...(unnamed > 0
      ? [
          `${String(unnamed)} ${names.length > 0 ? 'other ' : ''}picked session${unnamed === 1 ? '' : 's'}`,
        ]
      : []),
  ]
  const ending =
    pick.sessions.length > 0
      ? `, so ${notRun.length === 1 ? 'it isn’t' : 'they aren’t'} counted here.`
      : `. This page shows ${scopeWho(session)}.`
  return (
    <p className="text-muted-foreground mb-4 text-sm">
      {`${andList(words)} didn’t run in ${String(currentYear)}${ending}`}
    </p>
  )
}

/** Pages with Compare: they set no other season beside this one while it is off. */
const comparesOnlyWhenAsked = (pathname: string) =>
  pathname.startsWith('/analytics/registration/') && pathname !== '/analytics/registration/day1'

/** A season's own list: while one loads, the query hands back another season's. */
const ownList = (read: { data?: MetricsSession[] | undefined; isPlaceholderData?: boolean }) =>
  read.isPlaceholderData ? undefined : read.data

/** The picked lengths a season ran no camp session of, in words; null when it ran all of them, or none (the page's own words). */
function missingLengths(
  lengths: readonly string[],
  sessions: readonly MetricsSession[] | undefined,
  year: number
): string | null {
  if (!sessions) return null
  const live = liveOnly(sessions)
  const ofLength = (length: string, camp: boolean) =>
    live.some(
      (s) =>
        hasLength(s.session_type) === camp &&
        getSessionLengthCategory(s.start_date, s.end_date) === length
    )
  const missing = lengths.filter((length) => !ofLength(length, true))
  if (missing.length === 0 || missing.length === lengths.length) return null
  return `${noProgramIn(
    missing,
    year,
    missing.some((length) => ofLength(length, false))
  )}.`
}

/**
 * Several lengths picked, and a season on the page ran only some of them: its figure holds those, and the line says which
 * it does not (#3513). Today and Forecast say it in their tables by length.
 */
export function LengthNotRunLine() {
  const { pathname } = useLocation()
  const { currentYear } = useCurrentYear()
  const { pick, compareYear } = useMetricsSession()
  const said = pick.lengths.length < 2 || LENGTH_ONLY_FILTERS.includes(pathname)
  const other = comparesOnlyWhenAsked(pathname) ? compareYear : currentYear - 1
  const theirs = ownList(useMetricsSessions(said ? 0 : (other ?? 0)))
  const ours = ownList(useMetricsSessions(currentYear))
  if (said) return null
  const words = [
    other === null ? null : missingLengths(pick.lengths, theirs, other),
    missingLengths(pick.lengths, ours, currentYear),
  ].filter((line) => line !== null)
  return words.length > 0 ? (
    <p className="text-muted-foreground mb-4 text-sm">{words.join(' ')}</p>
  ) : null
}
