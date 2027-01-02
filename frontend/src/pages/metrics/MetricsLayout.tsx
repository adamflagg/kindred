/**
 * MetricsLayout - Shared layout wrapper for metrics module
 * Provides sticky navigation with primary tabs and conditional sub-nav
 * Wraps content with MetricsSessionProvider for unified session filtering
 */
import { Link, Outlet, useLocation, useSearchParams } from 'react-router'
import MetricsTypeTabs from '../../components/metrics/MetricsTypeTabs'
import MetricsSubNav from '../../components/metrics/MetricsSubNav'
import type { SubNavItem } from '../../components/metrics/MetricsSubNav'
import { MetricsSessionProvider } from '../../contexts/MetricsSessionContext'
import { RETENTION_SUB_NAV, REGISTRATION_SUB_NAV, TRENDS_SUB_NAV } from './metricsNav'
import { SeasonEmptyState } from '../../components/metrics/SeasonEmptyState'
import { LoadError } from '../../kit/QueryGuard'
import { useCurrentYear } from '../../hooks/useCurrentYear'
import { useSeasonHasRows } from '../../hooks/useSeasonHasRows'
import { useAnalyticsFreshness } from '../../hooks/useAnalyticsFreshness'
import { usePriorityRegDate } from '../../hooks/useRegistrationDates'
import { useViewSeason } from '../../hooks/useViewSeason'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import { usePickedParts } from '../../hooks/usePickedParts'
import { outsideSummer, scopeLine, scopeWords, type ScopeLine } from './scopeLine'
import { PageTitle } from '../../kit/PageTitle'
import { StickyNav } from '../../kit/AppNav'
import { NotRunLine, PartNotRunLine } from '../../components/metrics/NotRunLine'
import { UNFILTERED } from '../../components/metrics/metricsControls'
import { AnalyticsPrintFrame } from '../../components/metrics/AnalyticsPrintFrame'
import { EmptyPanel, LoadingBlock } from '../../kit/States'
import { KIT_LINK } from '../../kit/tokens'
import { hasLength, isTeenProgram } from '../../utils/sessionTypePredicates'
import { liveOnly } from '../../utils/retired'
import { noProgramIn } from '../../utils/noProgramIn'

/** Pages that count every part of a picked session that runs in parts (a split). */
const COUNTS_EVERY_PART = new Set([
  '/analytics/today',
  '/analytics/registration/overview',
  '/analytics/registration/geo',
  '/analytics/registration/waitlist',
  '/analytics/registration/cancellations',
  '/analytics/registration/day1',
  '/analytics/registration/forecast',
  '/analytics/trends',
  '/analytics/trends/velocity',
  '/analytics/trends/cancellations',
  '/analytics/retention',
])

/**
 * Pages that read one season against a length: with a length only teen programs run (they are not in a length), the
 * season has no program of it. Today says so itself, and the pages that span seasons keep the others' figures; Velocity
 * and Trends > Cancellations are here because their cards and tables hold this season against last year.
 */
const NEEDS_THE_LENGTH_THIS_SEASON = new Set([
  '/analytics/registration/overview',
  '/analytics/registration/geo',
  '/analytics/registration/waitlist',
  '/analytics/registration/availability',
  '/analytics/registration/cancellations',
  '/analytics/trends/velocity',
  '/analytics/trends/cancellations',
])

/**
 * The scope line for this page and session filter. Where a page counts every part of a split, the line names
 * them all: "other sessions not counted" must stay true.
 */
function useScopeLine(): ScopeLine & { outside: string } {
  const { pathname } = useLocation()
  const { currentYear } = useCurrentYear()
  const words = scopeWords(useMetricsSession())
  const parts = usePickedParts()
  if (parts !== null && COUNTS_EVERY_PART.has(pathname)) words.label = parts
  return {
    ...scopeLine(pathname, currentYear, words),
    outside: outsideSummer(pathname, words),
  }
}

/**
 * The page title and, under it, what the page counts (PR 4, pick 1A, replacing the subtitle):
 * "2026 · At Camp — Quests and Teens not counted · counted in campers · Summer only: …".
 * Inside the session provider, because the line follows the session filter.
 */
function MetricsHeader({ title }: { title: string }) {
  const line = useScopeLine()
  return (
    <PageTitle
      variant="metrics"
      title={title}
      subtitleTestId="metrics-scope-line"
      subtitle={
        <>
          <span className="text-foreground font-medium">{line.head}</span>
          {line.left && ` — ${line.left}`}
          {line.unit && ` · ${line.unit}`} · {line.outside}
        </>
      }
    />
  )
}

/**
 * Everything under the header, wrapped so Ctrl+P prints the page cleanly (PR 10). Inside the session
 * provider because the header line carries what the page counts, which follows the session filter.
 */
function PrintableBody({
  title,
  subNavItems,
  children,
}: {
  title: string
  subNavItems: SubNavItem[]
  children: React.ReactNode
}) {
  const location = useLocation()
  const { currentYear } = useCurrentYear()
  const line = useScopeLine()
  const sub = subNavItems.find((item) => item.path === location.pathname) ?? subNavItems[0]
  const path = ['Analytics', title, ...(sub ? [sub.label] : [])].join(' › ')
  const scope = [line.head.replace(/^[\d–-]+ · /, ''), line.left, line.outside]
    .filter(Boolean)
    .join(' — ')
  return (
    <AnalyticsPrintFrame path={path} season={currentYear} scope={scope}>
      {children}
    </AnalyticsPrintFrame>
  )
}

/**
 * The page body, gated on the viewed season having countable summer rows (PR 4, board 9 A).
 * After the Oct 26 rollover the new season has no sign-ups for weeks, and every page would
 * otherwise draw zeros under it. One gate here covers every page; the header, tabs, sub-nav,
 * picker and season bar stay. While the count loads, a spinner stands in so no zeros flash; if it
 * fails, an error with "Try again" does.
 */
function SeasonGatedOutlet() {
  const { currentYear } = useCurrentYear()
  const { hasRows, allCancelled, error, refetch } = useSeasonHasRows(currentYear)
  const freshness = useAnalyticsFreshness(currentYear)
  // Asked for only while the season is empty: year 0 leaves the query off.
  const priorityDate = usePriorityRegDate(hasRows === false ? currentYear : 0)
  const viewSeason = useViewSeason()
  const { pathname } = useLocation()
  const { pickedLengths, durationGroups, isLoading, sessions } = useMetricsSession()
  const inLength = pickedLengths.flatMap((d) => liveOnly(durationGroups.get(d) ?? []))
  const noProgram =
    pickedLengths.length > 0 &&
    !isLoading &&
    sessions.length > 0 && // a sessions list that failed to load is empty: never read that as no program
    NEEDS_THE_LENGTH_THIS_SEASON.has(pathname) &&
    !inLength.some((s) => hasLength(s.session_type))
      ? pickedLengths
      : null
  // A teen program of the length runs: it is not in a length, so the line points to Teens instead of "no program"
  const teensOnly = noProgram !== null && inLength.some(isTeenProgram)
  const [searchParams] = useSearchParams()
  const teensLink = new URLSearchParams(searchParams)
  teensLink.delete('duration')
  teensLink.set('view', 'teens')

  // Fails closed: a count that errored shows an error, never a normal-looking page (ub:PR#3219:0).
  if (error && hasRows === undefined) {
    return <LoadError label="season" error={error} onRetry={refetch} />
  }
  if (hasRows === undefined) {
    return <LoadingBlock testId="season-rows-loading" />
  }
  if (!hasRows) {
    return (
      <SeasonEmptyState
        year={currentYear}
        prior={currentYear - 1}
        allCancelled={allCancelled}
        neverSynced={freshness.kind === 'never'}
        priorityDate={priorityDate}
        onViewPrior={() => viewSeason(currentYear - 1)}
      />
    )
  }
  if (noProgram !== null) {
    return (
      <EmptyPanel
        title={`${noProgramIn(noProgram, currentYear, teensOnly)}${teensOnly ? '.' : ''}`}
        detail={
          teensOnly ? (
            <>
              Teen programs are under{' '}
              <Link to={{ pathname, search: `?${teensLink.toString()}` }} className={KIT_LINK}>
                Teens
              </Link>
              .
            </>
          ) : undefined
        }
      />
    )
  }
  return <Outlet />
}

export default function MetricsLayout() {
  const location = useLocation()

  // Determine which sub-nav to show based on current section
  const getSubNavItems = (): SubNavItem[] => {
    if (location.pathname.startsWith('/analytics/registration')) {
      return REGISTRATION_SUB_NAV
    }
    if (location.pathname.startsWith('/analytics/retention')) {
      return RETENTION_SUB_NAV
    }
    if (location.pathname.startsWith('/analytics/trends')) {
      return TRENDS_SUB_NAV
    }
    return []
  }

  const subNavItems = getSubNavItems()

  const title = location.pathname.startsWith('/analytics/today')
    ? 'Today'
    : location.pathname.startsWith('/analytics/retention')
      ? 'Retention'
      : location.pathname.startsWith('/analytics/trends')
        ? 'Trend Analysis'
        : 'Registration'

  return (
    <MetricsSessionProvider>
      <div className="bg-background min-h-screen">
        <div className="mx-auto max-w-7xl px-4 pt-4 pb-8 sm:px-6 lg:px-8">
          <MetricsHeader title={title} />

          <PrintableBody title={title} subNavItems={subNavItems}>
            {/* Sticky Navigation (tabs, filters: not on paper) */}
            <StickyNav appChrome>
              <MetricsTypeTabs />
              {subNavItems.length > 0 && <MetricsSubNav items={subNavItems} />}
            </StickyNav>

            {/* Page Content */}
            <div className="mt-6">
              {!UNFILTERED.includes(location.pathname) && (
                <>
                  <NotRunLine />
                  <PartNotRunLine />
                </>
              )}
              <SeasonGatedOutlet />
            </div>
          </PrintableBody>
        </div>
      </div>
    </MetricsSessionProvider>
  )
}
