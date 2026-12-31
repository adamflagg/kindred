/**
 * A picked session the season on screen did not run (the season was changed, or an old link opened): said above the
 * page, never quietly dropped (#3513). With no picked session left, what the page shows.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router'
import { useCurrentYear } from '../../hooks/useCurrentYear'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import { useMetricsSessions, type MetricsSession } from '../../hooks/useMetricsSessions'
import { useSessionLineages } from '../../hooks/useSessionLineages'
import { scopeWho, severalWords } from '../../pages/metrics/scopeLine'
import { groupOf } from '../../utils/analyticsPick'
import { andList } from '../../utils/andList'
import { noProgramIn } from '../../utils/noProgramIn'
import { hasLength } from '../../utils/sessionTypePredicates'
import { sameSessionIn } from '../../utils/sessionLineage'
import { getSessionLengthCategory } from '../../utils/sessionUtils'
import { COMPARE_OFF, LENGTH_ONLY_FILTERS } from './metricsControls'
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

/** The earlier seasons a page counts beside this one, oldest first. */
function seasonsBeside(
  pathname: string,
  search: string,
  currentYear: number,
  compareYear: number | null
): number[] {
  const back = (n: number) => Array.from({ length: n }, (_, i) => currentYear - n + i)
  // Trends > Overview's five seasons, Day 1's three
  if (pathname === '/analytics/trends') return back(4)
  if (pathname === '/analytics/registration/day1') return back(2)
  // Velocity and Trends > Cancellations keep the seasons ticked there in the address
  if (pathname.startsWith('/analytics/trends/')) {
    const ticked = new URLSearchParams(search).get('priors') ?? ''
    return ticked
      .split(',')
      .map(Number)
      .filter((year) => year > 0)
      .sort((a, b) => a - b)
      .slice(-SEASONS_READ)
  }
  // Pages with Compare set no other season beside this one while it is off
  if (pathname.startsWith('/analytics/registration/'))
    return compareYear === null || COMPARE_OFF.includes(pathname) ? [] : [compareYear]
  return back(1)
}

const SEASONS_READ = 6

/** Those seasons' own lists by year: while one loads, the query hands back another season's, which is left out. */
function useSeasonLists(years: readonly number[]): ReadonlyMap<number, readonly MetricsSession[]> {
  // A hook for each: how many may not change from one render to the next
  const reads = [
    useMetricsSessions(years[0] ?? 0),
    useMetricsSessions(years[1] ?? 0),
    useMetricsSessions(years[2] ?? 0),
    useMetricsSessions(years[3] ?? 0),
    useMetricsSessions(years[4] ?? 0),
    useMetricsSessions(years[5] ?? 0),
  ]
  return new Map(
    years.flatMap((year, i) => {
      const read = reads[i]
      return read?.data?.length && !read.isPlaceholderData ? [[year, read.data] as const] : []
    })
  )
}

/** What each season lacks, said once for the names that lack the same seasons: `[['Session 3'], '2024 or 2025']`. */
function lacking(
  lists: ReadonlyMap<number, readonly MetricsSession[]>,
  missingIn: (list: readonly MetricsSession[], year: number) => readonly string[]
): Array<[names: string[], years: string]> {
  const yearsOf = new Map<string, number[]>()
  for (const [year, list] of lists)
    for (const name of missingIn(list, year))
      yearsOf.set(name, [...(yearsOf.get(name) ?? []), year])
  const namesOf = new Map<string, string[]>()
  for (const [name, years] of yearsOf) {
    const said = andList(years.map(String), 'or')
    namesOf.set(said, [...(namesOf.get(said) ?? []), name])
  }
  return [...namesOf].map(([years, names]) => [names, years])
}

/**
 * The picked lengths these seasons ran no camp session of, in words; a season that ran none of them is left to the page's
 * own words. A session CampMinder no longer returns counts as run: the figures hold whoever is still in it.
 */
function lengthWords(
  lengths: readonly string[],
  lists: ReadonlyMap<number, readonly MetricsSession[]>
): string[] {
  const ran = (list: readonly MetricsSession[], length: string, camp: boolean) =>
    list.some(
      (s) =>
        hasLength(s.session_type) === camp &&
        getSessionLengthCategory(s.start_date, s.end_date) === length
    )
  return [false, true].flatMap((teensOnly) =>
    lacking(lists, (list) => {
      const missing = lengths.filter((length) => !ran(list, length, true))
      if (missing.length === lengths.length) return []
      return missing.filter((length) => ran(list, length, false) === teensOnly)
    }).map(([names, years]) => `${noProgramIn(names, years, teensOnly)}.`)
  )
}

/**
 * Several picked, and a season on the page ran only some of them: its figure holds those, and the line says which it does
 * not (#3513), a session by its lineage. Today and Forecast say it in their tables.
 */
export function PartNotRunLine() {
  const { pathname, search } = useLocation()
  const { currentYear } = useCurrentYear()
  const { pick, several, sessions, compareYear } = useMetricsSession()
  const lineages = useSessionLineages().data
  const said = several === null || LENGTH_ONLY_FILTERS.includes(pathname)
  const theirs = useSeasonLists(
    said ? [] : seasonsBeside(pathname, search, currentYear, compareYear)
  )
  const ours = useSeasonLists(said || pick.lengths.length === 0 ? [] : [currentYear])
  if (said) return null

  const notRun = (list: readonly MetricsSession[], year: number) => {
    // The picked sessions' own season is still on its way, or their lineages: nothing is known of them yet
    const known = pick.sessions.every((id) =>
      sessions.some((s) => s.cm_id === id && (s.year ?? currentYear) === currentYear)
    )
    if (!known || !lineages) return []
    return severalWords(
      {
        groups: pick.groups.filter((g) => !list.some((s) => groupOf(s.session_type) === g)),
        sessions: pick.sessions.filter(
          (id) => sameSessionIn(lineages, currentYear, id, year).length === 0
        ),
        lengths: [],
      },
      sessions
    ).names
  }
  const words =
    pick.lengths.length > 0
      ? [...lengthWords(pick.lengths, theirs), ...lengthWords(pick.lengths, ours)]
      : lacking(theirs, notRun).map(([names, years]) => `${andList(names)} didn’t run in ${years}.`)
  return words.length > 0 ? (
    <p className="text-muted-foreground mb-4 text-sm">{words.join(' ')}</p>
  ) : null
}
