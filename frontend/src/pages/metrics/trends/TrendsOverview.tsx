/**
 * TrendsOverview - Display historical trends across multiple years.
 *
 * Shows:
 * - Multi-year enrollment analysis (default: last 5 years)
 * - Total enrollment over time
 * - New vs returning camper trends
 * - Gender distribution over time
 * - Year-by-year summary table
 * - Retention rate trend line (from retention-trends endpoint)
 * - Enrollment composition: gender, grade, summers at camp, first summer year
 * - Geographic distribution: city, school, synagogue (top 15 per category)
 */

import { formatShortDate } from '../../../kit/dates'
import { useMemo } from 'react'
import { useHistoricalTrends, useRegistrationMetrics } from '../../../hooks/useMetrics'
import { useRetentionTrends } from '../../../hooks/useRetentionTrends'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { TrendLineChart } from '../../../components/metrics/TrendLineChart'
import { MetricCard } from '../../../components/metrics/MetricCard'
import { RetentionRateLine } from '../../../components/metrics/RetentionRateLine'
import { VerticalStackedBarChart } from '../../../kit/charts/VerticalStackedBarChart'
import { VerticalGroupedBarChart } from '../../../kit/charts/VerticalGroupedBarChart'
import { aggregateCityEnrollmentByRegion, REGION_DISPLAY_NAMES } from '../../../utils/regionUtils'
import { getYearColor } from '../../../utils/yearColors'
import { synagogueAxisNames } from '../../../utils/chartLabels'
import { failedReads } from '../../../utils/failedReads'
import { namesApart } from '../../../utils/namesApart'
import { trendDirection } from '../../../utils/trendDirection'
import { firstSummerYearLabel } from '../../../utils/metricsTransforms'
import type { YearEnrollment } from '../../../types/metrics'
import { formatSignedCount, formatSignedPercent } from '../../../utils/numberFormat'
import { otherAnswersLast } from '../../../utils/otherAnswers'
import { YearByYearTable } from '../../../components/metrics/YearByYearTable'
import { lengthNotRunLine, samePointUnavailableLine } from '../../../utils/samePointUnavailable'
import { trendChange } from './trendChange'
import { yearNoteCount, type LiveCompare } from '../../../components/metrics/yearByYearRows'
import { AT_CAMP_TYPES } from '../../../utils/sessionTypePredicates'

import { AddedInSeasonsLine } from '../../../components/metrics/AddedInLine'
import { usePickedName } from '../../../hooks/useAddedIn'
import {
  AnotherIdentityLine,
  GenderFallbackSeasonsLine,
} from '../../../components/metrics/genderIdentityNotes'
import { groupCounts } from '../../../components/metrics/genderNotes'
import { genderGroupSegments } from '../../../components/metrics/genderColors'
import { groupColor, YEAR_PALETTE } from '../../../kit/charts/chartLook'
import { Busy, FailedLine, LoadError } from '../../../kit/QueryGuard'
import { FileNotes } from '../../../components/metrics/fileNotes'
import { andList } from '../../../utils/andList'
import { EmptyPanel, LoadingBlock } from '../../../kit/States'
import { Checkbox } from '@/kit/Checkbox'

interface GroupedChartItem {
  name: string
  [key: string]: string | number | null
}

/**
 * Build grouped bar chart data from YearEnrollment breakdown fields.
 *
 * Normal mode: categories on X-axis, years as grouped bars.
 * Inverted mode: years on X-axis, categories as grouped bars.
 */
function buildGroupedChartData(
  data: YearEnrollment[],
  breakdownKey: string,
  labelKey: string,
  topN: number,
  nameFormatter?: (key: string | number) => string,
  invertAxes?: boolean,
  sortCategories?: 'asc' | 'desc'
): {
  chartData: GroupedChartItem[]
  series: Array<{ key: string; label: string; color: string }>
} {
  const years = data.map((y) => y.year).sort((a, b) => a - b)
  const maxYear = Math.max(...years)

  // Access breakdown arrays via unknown cast to avoid strict type narrowing
  const getBreakdown = (yearData: YearEnrollment): Array<Record<string, unknown>> | undefined =>
    (yearData as unknown as Record<string, unknown>)[breakdownKey] as
      Array<Record<string, unknown>> | undefined

  // Collect all categories and their totals
  const categoryTotals = new Map<string, number>()
  for (const yearData of data) {
    const breakdown = getBreakdown(yearData)
    if (!breakdown) continue
    for (const item of breakdown) {
      const rawKey = item[labelKey]
      const key = rawKey != null ? String(rawKey) : ''
      if (!key) continue
      const rawCount = item['count']
      const count = typeof rawCount === 'number' ? rawCount : 0
      categoryTotals.set(key, (categoryTotals.get(key) ?? 0) + count)
    }
  }

  let topCategories = otherAnswersLast(
    Array.from(categoryTotals.entries()).sort((a, b) => b[1] - a[1]),
    ([key]) => key,
    topN
  ).map(([key]) => key)

  if (sortCategories) {
    const dir = sortCategories === 'asc' ? 1 : -1
    topCategories = topCategories.sort(
      (a, b) => dir * a.localeCompare(b, undefined, { numeric: true })
    )
  }

  if (invertAxes) {
    // Years on X-axis, categories as series
    const categoryDisplayNames = topCategories.map((key) =>
      nameFormatter ? nameFormatter(key) : key
    )
    const chartData: GroupedChartItem[] = years.map((year) => {
      const yearData = data.find((y) => y.year === year)
      const breakdown = yearData ? getBreakdown(yearData) : undefined
      const item: GroupedChartItem = { name: String(year) }
      topCategories.forEach((key, idx) => {
        const match = breakdown?.find((b) => String(b[labelKey]) === key)
        const rawCount = match?.['count']
        item[categoryDisplayNames[idx] ?? ''] = typeof rawCount === 'number' ? rawCount : 0
      })
      return item
    })
    const categorySeries = categoryDisplayNames.map((name, i) => ({
      key: name,
      label: name,
      color: groupColor(YEAR_PALETTE, i),
    }))
    return { chartData, series: categorySeries }
  }

  // Normal: categories on X-axis, years as series
  const chartData: GroupedChartItem[] = topCategories.map((key) => {
    const displayName = nameFormatter ? nameFormatter(key) : key
    const item: GroupedChartItem = { name: displayName }
    for (const yearData of data) {
      const breakdown = getBreakdown(yearData)
      const match = breakdown?.find((b) => String(b[labelKey]) === key)
      const rawCount = match?.['count']
      item[String(yearData.year)] = typeof rawCount === 'number' ? rawCount : 0
    }
    return item
  })
  const yearSeries = years.map((y) => ({
    key: String(y),
    label: String(y),
    color: getYearColor(y, maxYear),
  }))
  return { chartData, series: yearSeries }
}

export default function TrendsOverview() {
  const {
    expandedRetention,
    filterOptions,
    includeTeenPipeline,
    setIncludeTeenPipeline,
    scopeHasTeens,
    several,
  } = useMetricsSession()
  const { currentYear } = useCurrentYear()
  const pickedName = usePickedName()

  const numYearsDisplay = expandedRetention ? 5 : 3

  // Build explicit years param from currentYear context (defense in depth)
  const yearsParam = useMemo(() => {
    return Array.from({ length: 5 }, (_, i) => currentYear - 4 + i).join(',')
  }, [currentYear])

  // Historical trends (enrollment, new vs returning, gender lines)
  const historyRead = useHistoricalTrends({
    ...filterOptions,
    years: yearsParam,
  })
  const { data, isLoading, isPlaceholderData } = historyRead

  // While this season is live, its row compares with last year at the same registration day (decision 7,
  // ruling #66); the server says which basis it used, so a finished season reads final to final.
  const compareYear = currentYear - 1
  // The picked session's id belongs to this season: the server finds last year's sessions for it, as Overview's does
  const samePointRead = useRegistrationMetrics(compareYear, {
    ...filterOptions,
    ...(filterOptions.sessionCmId === undefined ? {} : { pickedIn: currentYear }),
    samePointOf: currentYear,
  })
  // Never the last pick's figure beside this one's row
  const samePointData = samePointRead.isPlaceholderData ? undefined : samePointRead.data
  // A length last year ran no camp session of has no figure to compare: no program, never a gain from nothing
  const lengthLine = lengthNotRunLine(filterOptions.duration, {
    primary: { year: currentYear },
    compare: {
      year: compareYear,
      length_not_run: samePointData?.length_not_run,
      length_teens_only: samePointData?.length_teens_only,
    },
  })
  const live: LiveCompare | null =
    lengthLine === null && samePointData?.prior_basis === 'same_point' && samePointData.as_of_date
      ? {
          year: currentYear,
          priorYear: compareYear,
          priorTotal: samePointData.total_enrolled,
          asOf: samePointData.as_of_date,
        }
      : null

  // Always fetch 5 years of retention trends for caching; slice when toggling
  const trendsRead = useRetentionTrends(currentYear, {
    numYears: 5,
    ...filterOptions,
    // Only meaningful in a teen scope; outside one the backend treats it as
    // inert, so don't let hidden state leak into the cache key.
    includeTeenPipeline: scopeHasTeens ? includeTeenPipeline : false,
  })
  const {
    data: trendsData,
    isLoading: trendsLoading,
    isPlaceholderData: trendsIsLastPick,
  } = trendsRead

  // Slice enrollment data based on expanded toggle (3 or 5 years)
  const enrollmentData = useMemo(() => {
    return (trendsData?.enrollment_by_year ?? []).slice(-numYearsDisplay)
  }, [trendsData?.enrollment_by_year, numYearsDisplay])

  // Augment enrollment data with by_region computed from by_city
  const enrollmentDataWithRegions = useMemo(() => {
    return enrollmentData.map((yearData) => ({
      ...yearData,
      by_region: aggregateCityEnrollmentByRegion(yearData.by_city ?? []),
    }))
  }, [enrollmentData])

  // Slice retention rate years to match display count
  const retentionYears = useMemo(() => {
    return (trendsData?.years ?? []).slice(-numYearsDisplay)
  }, [trendsData?.years, numYearsDisplay])

  // A finished season has no same day to wait for, but only this season's own read can say it is finished (or that its
  // registration dates can't be used)
  const samePointNeeded =
    trendsIsLastPick ||
    (trendsData?.prior_basis !== 'final' && trendsData?.prior_basis !== 'unavailable')
  const failed = failedReads({
    main: historyRead,
    beside: [trendsRead],
    compare: samePointNeeded ? { ...samePointRead, data: samePointData } : null,
    compareName: `${String(compareYear)} at the same registration day`,
    without: `${String(currentYear)}'s enrollment change is not shown`,
  })

  if (isLoading || trendsLoading) {
    return <LoadingBlock>Loading historical trends...</LoadingBlock>
  }

  const firstError = (data ? null : historyRead.error) ?? (trendsData ? null : trendsRead.error)
  if (firstError) {
    return <LoadError label="historical" error={firstError} onRetry={failed.retry} />
  }

  if (!data || data.years.length === 0) {
    return <EmptyPanel title="No historical data available for previous years." />
  }

  // Calculate summary metrics
  // #2898: gender identity in the five groups (#75 a); ruling 58's Gender field count is the note after the
  // Year-by-Year table's (genderNoteN), per season above 0 (#74 a), under each gender card and table and at
  // the page foot.
  const byGender = (rows: ReadonlyArray<{ gender: string; count: number }>) =>
    Object.fromEntries(rows.map((g) => [g.gender, g.count]))
  const fallbackSeasons = data.years.map((y) => ({
    season: y.year,
    count: y.gender_fallback_count ?? 0,
    of: y.total_enrolled,
  }))
  // The Year-by-Year table owns the notes, so the Gender note follows its column notes (and the live row's).
  // #3207 PR 11 (#90): the table gains Retention when the transitions have loaded; its note follows Cancel %'s.
  const retention = trendsData && trendsData.years.length > 0 ? trendsData : undefined
  // MG-8: a season whose registration dates can't be used has no comparison, and the server says so on
  // both reads (the newest row's change and the retention line): one line, no final-vs-final
  const unavailableLine =
    samePointUnavailableLine(currentYear, retention) ??
    samePointUnavailableLine(currentYear, samePointData) ??
    lengthLine
  // Their Cancelled and Cancel % are dashes: not counted, rather than none
  const cancellationsUnread = data.years.filter((y) => y.has_cancellation_data === false)
  // Earlier seasons whose registration dates could not be read: retention alone goes without them, and says so
  const datesUnread = (retention?.dates_unread ?? []).filter((y) =>
    data.years.some((shown) => shown.year === y)
  )
  // Last year has no same day to read (its dates failed, or none are set): nothing is compared with it there
  const lastYearHasNoDay =
    retention?.years.find((t) => t.to_year === currentYear - 1)?.same_point_rate === null
  // Until last year's same day is in, the live row has no change to show
  const samePointPending =
    samePointData === undefined && (trendsIsLastPick || retention?.prior_basis !== 'final')
  const tableNotes = yearNoteCount(live, retention !== undefined)
  const genderNoteN = fallbackSeasons.some((s) => s.count > 0) ? tableNotes + 1 : undefined
  // While the newest season is live, the retention line's live point and its change take the next note
  // (PM-9 A replaced #89's dashed same-day series)
  const samePoint =
    retention?.prior_basis === 'same_point' && retention.as_of_date
      ? {
          asOf: retention.as_of_date,
          noteN: (genderNoteN ?? tableNotes) + 1,
        }
      : undefined
  // Each card's line lists only the seasons it draws (#72 a: the chart's own count)
  const genderFooter = (
    counts: ReadonlyArray<Record<string, number>>,
    seasons: typeof fallbackSeasons = fallbackSeasons
  ) => (
    <>
      <AnotherIdentityLine counts={counts} />
      {genderNoteN !== undefined && <GenderFallbackSeasonsLine n={genderNoteN} seasons={seasons} />}
    </>
  )
  const compositionRows = enrollmentData.map((y) => {
    const groups = groupCounts(byGender(y.by_gender))
    return {
      name: String(y.year),
      total: Object.values(groups).reduce((a, b) => a + b, 0),
      ...groups,
    }
  })
  const latestYear = data.years.at(-1)
  const earliestYear = data.years[0]

  // With a session or a length picked, the change reads from the first season that ran it (a gain from nothing is no change)
  const picked =
    filterOptions.sessionCmId !== undefined ? 'session' : filterOptions.duration ? 'length' : null
  const change = trendChange(
    // A season camp cancelled whole is no start and no end to count from
    data.years.filter((y) => !y.cancelled_in_view),
    picked,
    Boolean(several)
  )

  const changePercent =
    change.kind === 'change' && change.percentChange !== null
      ? formatSignedPercent(change.percentChange)
      : undefined

  // What each earlier season adds to the picked session. The oldest row's retention follows the campers of the season
  // before it, which has no row here, so that season comes from the retention read: not while that still shows the last
  // pick, nor when the oldest row has no rate.
  const beforeOldest = trendsIsLastPick
    ? undefined
    : trendsData?.years.find((t) => t.to_year === earliestYear?.year && t.retention_rate !== null)
        ?.from_year
  const seasonsAdded = [
    ...data.years,
    ...(trendsData?.enrollment_by_year ?? []).filter((y) => y.year === beforeOldest),
  ]
    .map((y) => ({ year: y.year, added: y.added_in ?? [] }))
    .filter((season) => season.added.length > 0)

  const summerYearsFormatter = (key: string | number) => {
    const val = String(key)
    return val === '1' ? '1 Summer' : `${val} Summers`
  }

  const cancellationsWords = `The cancellations of ${andList(cancellationsUnread.map((y) => String(y.year)))} could not be loaded.`
  const datesWords = `The registration dates of ${andList(datesUnread.map(String))} could not be loaded, so ${String(currentYear)}'s retention is not compared with ${datesUnread.length > 1 ? 'them' : 'it'}.`
  const page = (
    // The Year-by-Year table mixes both reads, so the page dims until both show this pick
    <Busy
      busy={isPlaceholderData || trendsIsLastPick || failed.askingAgain}
      what={String(failed.askingAgain ? compareYear : currentYear)}
      steady
      refreshFailed={failed.error !== null}
      failedWords={failed.words}
      onRetry={failed.retry}
    >
      {cancellationsUnread.length > 0 && (
        <FailedLine onRetry={() => void historyRead.refetch()}>{cancellationsWords}</FailedLine>
      )}
      {datesUnread.length > 0 && (
        <FailedLine onRetry={() => void trendsRead.refetch()}>{datesWords}</FailedLine>
      )}
      <div className="space-y-6">
        {/* Summary Cards */}
        <div
          data-tour="trends-summary"
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
        >
          <MetricCard
            title="Years Analyzed"
            value={data.years.length}
            subtitle={`${earliestYear?.year ?? '?'} - ${latestYear?.year ?? '?'}`}
          />
          <MetricCard
            title="Latest Enrollment"
            value={latestYear?.cancelled_in_view ? '—' : (latestYear?.total_enrolled ?? 0)}
            subtitle={`${latestYear?.year ?? ''} total campers`}
          />
          {change.kind === 'change' ? (
            <>
              <MetricCard
                title="Total Change"
                value={formatSignedCount(change.totalChange)}
                subtitle={[
                  changePercent,
                  change.since === null
                    ? `over ${String(change.seasons)} years`
                    : `since ${String(change.since)}`,
                ]
                  .filter(Boolean)
                  .join(' ')}
                trend={trendDirection(change.totalChange)}
                trendValue={changePercent}
              />
              <MetricCard
                title="Avg. Annual Growth"
                value={formatSignedCount(change.avgGrowth)}
                subtitle="Campers per year"
                trend={trendDirection(change.avgGrowth)}
              />
            </>
          ) : (
            <>
              <MetricCard title="Total Change" value="—" subtitle={change.reason} />
              <MetricCard title="Avg. Annual Growth" value="—" subtitle={change.reason} />
            </>
          )}
        </div>

        {/* Every enrolled, cancelled and retention figure here reads these sessions, so the line comes before the charts */}
        {pickedName !== null && seasonsAdded.length > 0 && (
          <AddedInSeasonsLine name={pickedName} year={currentYear} seasons={seasonsAdded} />
        )}

        {/* Line Charts */}
        <div data-tour="trends-charts" className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <TrendLineChart
            title="Total Enrollment Over Time"
            data={data.years}
            metric="total"
            height={300}
          />
          <TrendLineChart
            title="New vs Returning Campers"
            data={data.years}
            metric="new_vs_returning"
            height={300}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <TrendLineChart
            title="Enrollment by Gender"
            data={data.years}
            metric="gender"
            height={300}
            footer={genderFooter(data.years.map((y) => byGender(y.by_gender)))}
          />
          {enrollmentData.length > 0 && (
            <VerticalStackedBarChart
              data={compositionRows}
              segments={genderGroupSegments(compositionRows)}
              footer={genderFooter(
                enrollmentData.map((y) => byGender(y.by_gender)),
                fallbackSeasons.filter((s) => enrollmentData.some((y) => y.year === s.season))
              )}
              title={`Gender Composition (${numYearsDisplay}-Year Comparison)`}
              percentMode
              height={300}
              maxColumnWidth={60}
            />
          )}
        </div>

        {unavailableLine && <p className="text-muted-foreground text-sm">{unavailableLine}</p>}
        {retention?.prior_basis && !unavailableLine && !(samePoint && lastYearHasNoDay) && (
          <p className="text-muted-foreground text-sm">
            {samePoint ? (
              <>
                <b className="text-foreground font-semibold">vs same point last year.</b> The{' '}
                {currentYear} retention point{' '}
                {failed.compareUnread ? 'is' : `and the ${String(currentYear)} row are`} compared
                with {datesUnread.length > 0 ? 'every other' : 'each'} earlier year at the same
                registration day ({formatShortDate(samePoint.asOf)}).
              </>
            ) : (
              <>
                <b className="text-foreground font-semibold">vs last year&apos;s final.</b> Every
                year&apos;s retention is final.
              </>
            )}
          </p>
        )}

        {/* Data Table */}
        <YearByYearTable
          years={data.years}
          live={live}
          retention={retention}
          withheldYear={unavailableLine ? currentYear : null}
          changeWaitsYear={samePointPending ? currentYear : null}
          onePick={picked !== null}
          // Only the default At Camp view can say a year had no camp; any other view
          // (quests, teens, one session, a duration) may just lack that program that year.
          scoped={
            filterOptions.sessionTypes !== AT_CAMP_TYPES.join(',') ||
            filterOptions.sessionCmId != null ||
            filterOptions.duration != null
          }
        />

        {/* Retention Rate + Cancellation Rate side-by-side */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {retentionYears.length > 0 && (
            <RetentionRateLine
              data={retentionYears}
              title="Overall Retention Rate Trend"
              height={250}
              samePoint={samePoint}
              headerRight={
                scopeHasTeens ? (
                  <label
                    data-app-chrome
                    className="flex cursor-pointer items-center gap-1.5 text-xs"
                  >
                    <Checkbox
                      checked={includeTeenPipeline}
                      onChange={(e) => setIncludeTeenPipeline(e.target.checked)}
                    />
                    <span className="text-muted-foreground">Camp → Teen</span>
                  </label>
                ) : undefined
              }
            />
          )}
          {data.years.some((y) => (y.total_cancelled ?? 0) > 0) && (
            <TrendLineChart
              title="Cancellation Rate Over Time"
              data={data.years}
              metric="cancellation_rate"
              height={250}
            />
          )}
        </div>

        {/* Grade Enrollment */}
        {enrollmentData.length > 0 &&
          (() => {
            const gradeSet = new Set<number | null>()
            for (const y of enrollmentData) {
              for (const g of y.by_grade) gradeSet.add(g.grade)
            }
            const sortedGrades = Array.from(gradeSet).sort((a, b) => {
              if (a === null) return 1
              if (b === null) return -1
              return a - b
            })

            const years = enrollmentData.map((y) => y.year).sort((a, b) => a - b)
            const maxYear = Math.max(...years)

            const gradeData: GroupedChartItem[] = sortedGrades.map((grade) => {
              const item: GroupedChartItem = {
                name: grade !== null ? `Grade ${grade}` : 'Unknown',
              }
              for (const yearData of enrollmentData) {
                const gd = yearData.by_grade.find((g) => g.grade === grade)
                item[String(yearData.year)] = gd?.count ?? 0
              }
              return item
            })

            const yearSeries = years.map((y) => ({
              key: String(y),
              label: String(y),
              color: getYearColor(y, maxYear),
            }))

            return (
              <VerticalGroupedBarChart
                data={gradeData}
                series={yearSeries}
                title={`Enrollment by Grade (${numYearsDisplay}-Year Comparison)`}
                height={300}
                rotateLabels={false}
                groupGap={numYearsDisplay === 3 ? 24 : 20}
                barWidthPercent={numYearsDisplay === 3 ? 30 : 55}
              />
            )
          })()}

        {/* Summers at Camp */}
        {enrollmentData.length > 0 &&
          (() => {
            const { chartData, series } = buildGroupedChartData(
              enrollmentData,
              'by_summer_years',
              'summer_years',
              15,
              summerYearsFormatter,
              true
            )
            if (chartData.length === 0) return null
            return (
              <VerticalGroupedBarChart
                data={chartData}
                series={series}
                title={`Summers at Camp (${numYearsDisplay}-Year Comparison)`}
                height={300}
                maxColumnWidth={numYearsDisplay === 3 ? 300 : 160}
                groupGap={numYearsDisplay === 3 ? 48 : 32}
              />
            )
          })()}

        {/* First Summer Year */}
        {enrollmentData.length > 0 &&
          (() => {
            const { chartData, series } = buildGroupedChartData(
              enrollmentData,
              'by_first_summer_year',
              'first_summer_year',
              15,
              firstSummerYearLabel,
              true,
              'asc'
            )
            if (chartData.length === 0) return null
            return (
              <VerticalGroupedBarChart
                data={chartData}
                series={series}
                title={`First Summer Year (${numYearsDisplay}-Year Comparison)`}
                height={300}
                maxColumnWidth={numYearsDisplay === 3 ? 300 : 160}
                groupGap={numYearsDisplay === 3 ? 48 : 32}
              />
            )
          })()}

        {/* City Distribution */}
        {enrollmentData.some((y) => (y.by_city?.length ?? 0) > 0) &&
          (() => {
            const { chartData, series } = buildGroupedChartData(
              enrollmentData,
              'by_city',
              'city',
              15
            )
            if (chartData.length === 0) return null
            return (
              <VerticalGroupedBarChart
                data={chartData}
                series={series}
                title={`City Distribution (Top 15, ${numYearsDisplay}-Year Comparison)`}
                height={350}
                groupGap={numYearsDisplay === 3 ? 24 : 20}
                barWidthPercent={numYearsDisplay === 3 ? 30 : 55}
              />
            )
          })()}

        {/* School Distribution */}
        {enrollmentData.some((y) => (y.by_school?.length ?? 0) > 0) &&
          (() => {
            const { chartData, series } = buildGroupedChartData(
              enrollmentData,
              'by_school',
              'school',
              15
            )
            if (chartData.length === 0) return null
            return (
              <VerticalGroupedBarChart
                data={chartData}
                series={series}
                title={`School Distribution (Top 15, ${numYearsDisplay}-Year Comparison)`}
                height={350}
                groupGap={numYearsDisplay === 3 ? 24 : 20}
                barWidthPercent={numYearsDisplay === 3 ? 30 : 55}
              />
            )
          })()}

        {/* Synagogue Distribution */}
        {enrollmentData.some((y) => (y.by_synagogue?.length ?? 0) > 0) &&
          (() => {
            const { chartData, series } = buildGroupedChartData(
              enrollmentData,
              'by_synagogue',
              'synagogue',
              15
            )
            if (chartData.length === 0) return null
            const axisLabels = namesApart(chartData.map(synagogueAxisNames))
            return (
              <VerticalGroupedBarChart
                data={chartData.map((d, i) => ({ ...d, axisLabel: axisLabels[i] ?? d.name }))}
                series={series}
                title={`Synagogue Distribution (Top 15, ${numYearsDisplay}-Year Comparison)`}
                height={350}
                groupGap={numYearsDisplay === 3 ? 24 : 20}
                barWidthPercent={numYearsDisplay === 3 ? 30 : 55}
              />
            )
          })()}

        {/* Region Distribution */}
        {enrollmentDataWithRegions.some((y) => y.by_region.length > 0) &&
          (() => {
            const { chartData, series } = buildGroupedChartData(
              enrollmentDataWithRegions,
              'by_region',
              'region',
              15,
              (key) => REGION_DISPLAY_NAMES[String(key)] ?? String(key)
            )
            if (chartData.length === 0) return null
            return (
              <VerticalGroupedBarChart
                data={chartData}
                series={series}
                title={`Region Distribution (${numYearsDisplay}-Year Comparison)`}
                height={350}
                groupGap={numYearsDisplay === 3 ? 24 : 20}
                barWidthPercent={numYearsDisplay === 3 ? 30 : 55}
              />
            )
          })()}
      </div>
    </Busy>
  )
  // A file is read without the page, so it says itself why a cell is blank
  const inFiles = [
    ...(failed.compareUnread && failed.words ? [failed.words] : []),
    ...(cancellationsUnread.length > 0 ? [cancellationsWords] : []),
    ...(datesUnread.length > 0 ? [datesWords] : []),
  ]
  return <FileNotes value={inFiles}>{page}</FileNotes>
}
