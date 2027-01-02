/**
 * CancellationAnalysis - Cancellation-focused registration analysis.
 *
 * Analyzes cancelled/withdrawn/dismissed attendees:
 * 1. Was Enrolled - cancelled after being enrolled (lost confirmed spot)
 * 2. Was Waitlisted - cancelled after being waitlisted (left the waitlist)
 * 3. Was Applied / Other Prior - cancelled before ever holding a spot
 * 4. Has Other Sessions - cancelled but still enrolled elsewhere
 * 5. No Other Sessions - cancelled with no remaining enrollment
 * 6. Re-enrolled - cancelled then later re-enrolled (recovery)
 */

import { ShortNamesLine } from '../../../components/ShortNamesLine'
import { summerNamed } from '../../../components/shortNamesTypes'
import { StatTile } from '../../../kit/Tiles'
import { ChartFrame } from '../../../kit/ChartFrame'
import { CompareBasisLine } from './CompareBasisLine'
import { useMemo } from 'react'
import {
  XCircle,
  Users,
  UserMinus,
  AlertTriangle,
  Clock,
  ArrowLeftRight,
  CalendarDays,
} from 'lucide-react'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import {
  listedBeside,
  nothingToCompare,
  notComparedInFiles,
  notComparedNote,
} from '../../../utils/notCompared'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useAddedIn } from '../../../hooks/useAddedIn'
import { useComparisonCancellationData } from '../../../hooks/useComparisonCancellationData'
import { MetricCard } from '../../../components/metrics/MetricCard'
import { CancellationGenderChart } from '../../../components/metrics/CancellationGenderChart'
import {
  StackedHorizontalBarChart,
  type StackedBarDataItem,
  type StackedSegment,
} from '../../../kit/charts/StackedHorizontalBarChart'
import { SESSION_LABEL_WIDTH } from '../../../kit/charts/chartUtils'
import { transformGenderData } from '../../../utils/metricsTransforms'
import { GENDER_DISPLAY_COLORS } from '../../../components/metrics/genderColors'
import {
  GenderFallbackLine,
  GenderFallbackPairLine,
} from '../../../components/metrics/genderIdentityNotes'
import { genderNote, shownFallbackSeasons } from '../../../components/metrics/genderNotes'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { pairedSummaryItems, uncomparedRows } from '../../../utils/sessionPairing'
import { PairedSessionName } from '../../../components/metrics/PairedSessionName'
import { ComparisonSummaryTable } from '../../../components/metrics/ComparisonSummaryTable'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  sortSessionDataByCampThenQuest,
} from '../../../utils/sessionUtils'
import type { CancellationSessionBreakdown } from '../../../types/metrics'
import { sessionName } from '../../../utils/sessionName'
import { failedReads } from '../../../utils/failedReads'
import { LoadError, QueryGuard } from '../../../kit/QueryGuard'
import { DefinitionNotes } from '../../../kit/DefinitionNotes'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { FileNotes } from '../../../components/metrics/fileNotes'
import { formatCount, formatPercent, formatSignedCount } from '../../../utils/numberFormat'
import { CANCELLATIONS_NOTES } from '../cancelledNotes'
import { describeCancellationsCompareBasis } from './cancellationsCompareBasis'
import { samePointUnavailable } from './overviewCompareBasis'
import { deltaInk } from '../../../utils/deltaTokens'
import { TrackBar } from '../../../kit/charts/Bars'
import { CHART_HUE } from '../../../kit/charts/chartLook'
import { Card } from '../../../kit/CardSurface'

const LOOK = TABLE_LOOK.reportCompact

/** A session that runs with nobody cancelled: the server has no row for it. */
const NOBODY_CANCELLED = {
  total_cancelled: 0,
  was_enrolled: 0,
  was_waitlisted: 0,
  was_applied: 0,
  other_prior_status: 0,
  has_other_sessions: 0,
  no_other_sessions: 0,
}

const CANCEL_SEGMENTS: StackedSegment[] = [
  { key: 'was_enrolled', label: 'Was Enrolled', color: CHART_HUE.blue },
  { key: 'was_waitlisted', label: 'Was Waitlisted', color: CHART_HUE.gold },
  { key: 'was_applied', label: 'Was Applied', color: CHART_HUE.plum },
  { key: 'other_prior_status', label: 'Other Prior Status', color: CHART_HUE.slate },
  { key: 'unknown', label: 'Unknown', color: CHART_HUE.greyLight },
]

/**
 * The chart's fixed 300px clips rows past 11 into overflow-hidden (All Summer has more). Past
 * that, size it for calculateBarSizing's dense path: 20px rows, 1px gaps, a 28px axis.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function cancelSessionChartHeight(rows: number): number {
  return rows > 11 ? rows * 21 + 28 : 300
}

// eslint-disable-next-line react-refresh/only-export-components
export function transformCancelSessionData(
  bySession: CancellationSessionBreakdown[],
  year: number,
  sessionDateLookup: Record<string, string>,
  sessionTypeLookup: Record<string, string>
): { data: StackedBarDataItem[]; sorted: CancellationSessionBreakdown[] } {
  const sorted = sortSessionDataByCampThenQuest(bySession, sessionDateLookup, sessionTypeLookup)
  const data = sorted.map((item) => {
    const known =
      item.was_enrolled +
      item.was_waitlisted +
      (item.was_applied ?? 0) +
      (item.other_prior_status ?? 0)
    return {
      // The shared short form (board 6), not CampMinder's raw name.
      name: sessionName(item.session_name, 'short', year),
      total: item.total_cancelled,
      was_enrolled: item.was_enrolled,
      was_waitlisted: item.was_waitlisted,
      was_applied: item.was_applied ?? 0,
      other_prior_status: item.other_prior_status ?? 0,
      unknown: Math.max(0, item.total_cancelled - known),
    }
  })
  return { data, sorted }
}

function transformCancelGradeData(
  byGrade: Array<{
    grade: number | null
    count: number
    was_enrolled?: number
    was_waitlisted?: number
    was_applied?: number
    other_prior_status?: number
  }>
): StackedBarDataItem[] {
  return byGrade.map((item) => {
    const known =
      (item.was_enrolled ?? 0) +
      (item.was_waitlisted ?? 0) +
      (item.was_applied ?? 0) +
      (item.other_prior_status ?? 0)
    return {
      name: item.grade !== null ? `Grade ${item.grade}` : 'Unknown',
      total: item.count,
      was_enrolled: item.was_enrolled ?? 0,
      was_waitlisted: item.was_waitlisted ?? 0,
      was_applied: item.was_applied ?? 0,
      other_prior_status: item.other_prior_status ?? 0,
      unknown: Math.max(0, item.count - known),
    }
  })
}

export default function CancellationAnalysis() {
  const { currentYear } = useCurrentYear()
  const {
    sessions,
    activeSessionTypes,
    compareYear,
    isComparing,
    durationParam,
    filterOptions,
    sessionsRun,
    sessionsRunLoading,
    sessionsRunError,
    retrySessionsRun,
  } = useMetricsSession()
  const sessionDateLookup = useMemo(() => buildSessionDateLookup(sessions), [sessions])
  const sessionTypeLookup = useMemo(() => buildSessionTypeLookup(sessions), [sessions])

  const { primary, comparison, notCompared, whole } = useComparisonCancellationData(
    currentYear,
    compareYear,
    filterOptions
  )
  const { data, isLoading, error, isPlaceholderData } = primary
  // MG-8: a season whose registration dates can't be used has no comparison, never a quiet final
  const { line: unavailableLine, comparison: compData } = samePointUnavailable(
    currentYear,
    comparison?.data,
    { duration: durationParam, primary: data, compareYear },
    nothingToCompare(notCompared, { year: currentYear, otherYear: compareYear ?? currentYear - 1 })
  )
  const notComparedLine = compData
    ? notComparedNote('compare', notCompared, {
        year: currentYear,
        otherYear: compareYear ?? currentYear - 1,
        total: whole && `${formatCount(whole.total_cancelled)} campers cancelled`,
      })
    : null
  // The compare query keeps its previous result too, so a new compare year gets the busy cue
  // as well: its label must not sit over the last compare year's numbers (D-UNCOVERED, #3207).
  // So does a comparison that is in before both seasons' session lists: they settle NEW and GONE.
  const busy =
    isPlaceholderData ||
    comparison?.isPlaceholderData === true ||
    (compData !== undefined && sessionsRunLoading)
  const addedIn = useAddedIn(compData, compareYear)
  const busyYear = isPlaceholderData || compareYear === null ? currentYear : compareYear

  // #2898 ruling 58: campers with no identity answer count by the Gender field; a visible line under each
  // gender chart and a page-foot note say how many, only when a season shown has any (#73 a).
  const fallbackSeasons = shownFallbackSeasons(currentYear, data, compareYear, compData)
  const genderNoteN = fallbackSeasons.some((s) => s.count > 0)
    ? CANCELLATIONS_NOTES.length + 1
    : undefined
  const pageNotes = [
    ...CANCELLATIONS_NOTES,
    ...(genderNoteN !== undefined ? [genderNote(genderNoteN, fallbackSeasons)] : []),
  ]
  // Only the gender donuts carry it: short, the page foot holds the rest (PM-6 = A)
  const fallbackLine = (count: number | undefined) =>
    genderNoteN !== undefined && <GenderFallbackLine n={genderNoteN} count={count ?? 0} short />

  // PM-8 A: the compare year is read at the same registration day while this season is live, at its
  // final after (Overview's grammar). The status figures the history can't rebuild come back null and
  // show no comparison.
  const compareBasis = describeCancellationsCompareBasis(
    compareYear,
    compData,
    pageNotes.length + 1
  )

  const { setFilter, drilldownModal } = useDrilldown({
    year: currentYear,
    beside: listedBeside(notCompared, compareYear),
    sessionCmId: filterOptions.sessionCmId,
    sessionTypes: [...activeSessionTypes],
    statusFilter: ['cancelled', 'withdrawn', 'dismissed'],
    duration: durationParam,
  })

  const primarySession = useMemo(
    () =>
      data
        ? transformCancelSessionData(
            data.by_session,
            currentYear,
            sessionDateLookup,
            sessionTypeLookup
          )
        : null,
    [data, currentYear, sessionDateLookup, sessionTypeLookup]
  )
  const compSessionData = useMemo(
    () =>
      compData
        ? transformCancelSessionData(
            compData.by_session,
            compareYear ?? currentYear - 1,
            sessionDateLookup,
            sessionTypeLookup
          )
        : null,
    [compData, compareYear, currentYear, sessionDateLookup, sessionTypeLookup]
  )

  // The session lineage map pairs this season's sessions with the compare year's, never by name;
  // a comparison waits for it (`docs/reference/session-lineages.md`).
  const lineages = useSessionLineages()
  const failed = failedReads({
    main: primary,
    compare: comparison,
    compareName: compareYear,
    pairing:
      compareYear !== null
        ? [lineages, { data: sessionsRun, error: sessionsRunError, refetch: retrySessionsRun }]
        : [],
  })
  // With no comparison to show (MG-8, or a compare year never read) the charts read as one year, full width
  const comparing = isComparing && unavailableLine === null && !failed.compareUnread
  const lineagesNeeded = compareYear !== null && !failed.compareUnread
  const pairingError = lineagesNeeded
    ? ((lineages.data ? null : lineages.error) ?? sessionsRunError)
    : null
  const seasons = useMemo(
    () =>
      lineages.data && compareYear !== null
        ? { lineages: lineages.data, year: currentYear, priorYear: compareYear }
        : null,
    [lineages.data, currentYear, compareYear]
  )
  // Each session with the one compare-year row it pairs with (rows are never added together), at 0 in a season that
  // ran it with no cancellations.
  const sessionSummary = useMemo(
    () =>
      seasons && primarySession && compSessionData
        ? pairedSummaryItems(
            primarySession.sorted,
            compSessionData.sorted,
            seasons,
            (s) => s.total_cancelled,
            sessionsRun
          )
        : null,
    [seasons, primarySession, compSessionData, sessionsRun]
  )
  // Session Details lists the sessions of the comparison table above it
  const detailRows =
    sessionSummary?.rows ?? uncomparedRows(primarySession?.sorted ?? [], currentYear)

  const primaryGrade = useMemo(() => (data ? transformCancelGradeData(data.by_grade) : []), [data])
  const compGrade = useMemo(
    () => (compData ? transformCancelGradeData(compData.by_grade) : []),
    [compData]
  )

  if (pairingError && !isLoading && !(error && !data)) {
    return (
      <LoadError
        label="session pairing"
        error={pairingError}
        onRetry={() => {
          if (lineages.error) void lineages.refetch()
          if (sessionsRunError) retrySessionsRun()
        }}
      />
    )
  }

  const page = (
    <QueryGuard
      onRetry={failed.retry}
      isPlaceholderData={busy || failed.askingAgain}
      loadingLabel={String(busyYear)}
      isLoading={isLoading || (lineagesNeeded && lineages.isLoading)}
      error={failed.error}
      failedWords={failed.words}
      data={data}
      label="cancellations"
    >
      {(data) => {
        return (
          <div className="space-y-6">
            <CompareBasisLine
              basis={compareBasis}
              unavailableLine={unavailableLine}
              addedIn={addedIn}
              notCompared={notComparedLine}
              year={currentYear}
              compareYear={compareYear}
            />
            <ShortNamesLine year={currentYear} types={summerNamed(activeSessionTypes)} />

            {/* Summary Cards */}
            <div
              className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6"
              data-tour="reg-cancel-summary"
            >
              <MetricCard
                title="Total Cancelled"
                note={1}
                value={data.total_cancelled}
                className="border-red-200 dark:border-red-800"
                compareValue={compData?.total_cancelled ?? undefined}
                compareYear={compareYear ?? undefined}
                sentiment="inverse"
                onClick={() =>
                  setFilter({
                    type: 'cancellation_total',
                    value: 'all',
                    label: 'Total Cancelled',
                  })
                }
              />
              <MetricCard
                title="Was Enrolled"
                value={data.was_enrolled ?? '\u2014'}
                subtitle="Lost confirmed spot"
                className={
                  (data.was_enrolled ?? 0) > 0
                    ? 'border-red-300 bg-red-50/50 dark:border-red-800 dark:bg-red-950/30'
                    : ''
                }
                compareValue={compData?.was_enrolled ?? undefined}
                compareYear={compareYear ?? undefined}
                sentiment="inverse"
                onClick={() =>
                  setFilter({
                    type: 'cancellation_was_enrolled',
                    value: 'true',
                    label: 'Was Enrolled',
                    titleFormat: 'adjective',
                  })
                }
              />
              <MetricCard
                title="Was Waitlisted"
                value={data.was_waitlisted ?? '\u2014'}
                subtitle="Left the waitlist"
                compareValue={compData?.was_waitlisted ?? undefined}
                compareYear={compareYear ?? undefined}
                sentiment="inverse"
                onClick={() =>
                  setFilter({
                    type: 'cancellation_was_waitlisted',
                    value: 'true',
                    label: 'Was Waitlisted',
                    titleFormat: 'adjective',
                  })
                }
              />
              {(data.was_applied ?? 0) > 0 && (
                <MetricCard
                  title="Was Applied"
                  value={data.was_applied ?? '\u2014'}
                  subtitle="Left after applying"
                  compareValue={compData?.was_applied ?? undefined}
                  compareYear={compareYear ?? undefined}
                  sentiment="inverse"
                  onClick={() =>
                    setFilter({
                      type: 'cancellation_was_applied',
                      value: 'true',
                      label: 'Was Applied',
                      titleFormat: 'adjective',
                    })
                  }
                />
              )}
              {(data.other_prior_status ?? 0) > 0 && (
                <MetricCard
                  title="Other Prior"
                  value={data.other_prior_status ?? '\u2014'}
                  subtitle="Inquiry, incomplete, etc."
                  compareValue={compData?.other_prior_status ?? undefined}
                  compareYear={compareYear ?? undefined}
                  sentiment="inverse"
                  onClick={() =>
                    setFilter({
                      type: 'cancellation_other_prior',
                      value: 'true',
                      label: 'Other Prior',
                      titleFormat: 'adjective',
                    })
                  }
                />
              )}
              <MetricCard
                title="Has Other Sessions"
                value={data.has_other_sessions}
                subtitle="Still attending"
                compareValue={compData?.has_other_sessions ?? undefined}
                compareYear={compareYear ?? undefined}
                onClick={() =>
                  setFilter({
                    type: 'cancellation_has_other_sessions',
                    value: 'true',
                    label: 'Has Other Sessions',
                  })
                }
              />
              <MetricCard
                title="No Other Sessions"
                value={data.no_other_sessions}
                subtitle="Fully lost to camp"
                className={
                  data.no_other_sessions > 0
                    ? 'border-red-300 bg-red-50/50 dark:border-red-800 dark:bg-red-950/30'
                    : ''
                }
                compareValue={compData?.no_other_sessions ?? undefined}
                compareYear={compareYear ?? undefined}
                sentiment="inverse"
                onClick={() =>
                  setFilter({
                    type: 'cancellation_no_other_sessions',
                    value: 'true',
                    label: 'No Other Sessions',
                  })
                }
              />
              <MetricCard
                title="Re-enrolled"
                value={data.total_re_enrolled ?? '\u2014'}
                subtitle="Recovery rate"
                compareValue={compData?.total_re_enrolled ?? undefined}
                compareYear={compareYear ?? undefined}
                onClick={() =>
                  setFilter({
                    type: 'cancellation_re_enrolled',
                    value: 'true',
                    label: 'Re-enrolled',
                    titleFormat: 'adjective',
                    statusOverride: ['enrolled'],
                  })
                }
              />
            </div>

            {/* Cancellation Timing Insights */}
            {(data.session_swap_count != null || data.avg_days_to_cancellation != null) && (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4" data-tour="reg-cancel-timing">
                {data.session_swap_count != null && data.session_swap_count > 0 && (
                  <StatTile
                    variant="metric"
                    icon={ArrowLeftRight}
                    label="Session Swaps"
                    note={2}
                    value={formatCount(data.session_swap_count)}
                    subtitle="Enrolled in another session"
                  />
                )}
                {data.true_departure_count != null && data.true_departure_count > 0 && (
                  <StatTile
                    variant="metric"
                    icon={UserMinus}
                    label="True Departures"
                    note={2}
                    value={formatCount(data.true_departure_count)}
                    subtitle="Left camp entirely"
                  />
                )}
                {data.avg_days_to_cancellation != null && (
                  <StatTile
                    variant="metric"
                    icon={Clock}
                    label="Avg Time to Cancel"
                    value={`${formatCount(Math.round(data.avg_days_to_cancellation))} days`}
                    subtitle="From registration to cancellation"
                  />
                )}
                {data.median_days_to_cancellation != null && (
                  <StatTile
                    variant="metric"
                    icon={CalendarDays}
                    label="Median Time to Cancel"
                    value={`${formatCount(Math.round(data.median_days_to_cancellation))} days`}
                    subtitle="Middle value, less affected by outliers"
                  />
                )}
              </div>
            )}

            {/* Time-to-Cancellation + Registration Month side by side */}
            {(data.time_to_cancellation_buckets?.length ?? 0) > 0 ||
            (data.by_registration_month?.length ?? 0) > 0 ? (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {data.time_to_cancellation_buckets &&
                  data.time_to_cancellation_buckets.length > 0 && (
                    <ChartFrame body="flat" head="small" title="Time to Cancellation Distribution">
                      <div className="space-y-2">
                        {data.time_to_cancellation_buckets.map((bucket) => (
                          <div key={bucket.label} className="flex items-center gap-3">
                            <span className="text-muted-foreground w-24 text-xs">
                              {bucket.label}
                            </span>
                            <TrackBar variant="share" pct={bucket.percentage} tone="redSoft" />
                            <span className="text-foreground w-16 text-right text-xs font-medium">
                              {formatCount(bucket.count)} ({formatPercent(bucket.percentage)})
                            </span>
                          </div>
                        ))}
                      </div>
                    </ChartFrame>
                  )}

                {data.by_registration_month && data.by_registration_month.length > 0 && (
                  <ChartFrame body="flat" head="small" title="Cancellations by Registration Month">
                    <div className="space-y-2">
                      {data.by_registration_month.map((item) => (
                        <div key={item.month} className="flex items-center gap-3">
                          <span className="text-muted-foreground w-24 text-xs">{item.month}</span>
                          <TrackBar variant="share" pct={item.percentage} tone="amberSoft" />
                          <span className="text-foreground w-16 text-right text-xs font-medium">
                            {formatCount(item.count)} ({formatPercent(item.percentage)})
                          </span>
                        </div>
                      ))}
                    </div>
                  </ChartFrame>
                )}
              </div>
            ) : null}

            {/* Session Chart */}
            {data.by_session.length > 0 && primarySession && (
              <div className={comparing ? 'grid grid-cols-1 gap-6 lg:grid-cols-2' : ''}>
                <StackedHorizontalBarChart
                  data={primarySession.data}
                  segments={CANCEL_SEGMENTS}
                  title={
                    comparing
                      ? `${currentYear} Cancellations by Session`
                      : 'Cancellations by Session'
                  }
                  labelWidth={SESSION_LABEL_WIDTH}
                  height={cancelSessionChartHeight(primarySession.data.length)}
                  onBarClick={(item) => {
                    // Bars carry the short name; find the row by position, not by name.
                    const session = primarySession.sorted[primarySession.data.indexOf(item)]
                    if (session) {
                      setFilter({
                        type: 'cancellation_total',
                        value: String(session.session_cm_id),
                        label: item.name,
                      })
                    }
                  }}
                />
                {comparing && compSessionData && (
                  <StackedHorizontalBarChart
                    data={compSessionData.data}
                    segments={CANCEL_SEGMENTS}
                    title={`${compareYear} Cancellations by Session`}
                    labelWidth={SESSION_LABEL_WIDTH}
                    height={cancelSessionChartHeight(
                      Math.max(primarySession.data.length, compSessionData.data.length)
                    )}
                  />
                )}
              </div>
            )}
            {compareYear !== null && sessionSummary && detailRows.length > 0 && (
              <ComparisonSummaryTable
                title="Cancellations by Session Comparison"
                sortable
                sentiment="inverse"
                primaryYear={currentYear}
                compareYear={compareYear}
                primaryData={sessionSummary.primaryData}
                compareData={sessionSummary.compareData}
                matchKey="pairKey"
                categoryLabel="Session"
              />
            )}

            {/* Grade + Gender Charts Row */}
            {(data.by_grade.length > 0 || data.by_gender.length > 0) && (
              <>
                {compareYear !== null && compData ? (
                  <>
                    {data.by_grade.length > 0 && primaryGrade.length > 0 && (
                      <>
                        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                          <StackedHorizontalBarChart
                            data={primaryGrade}
                            segments={CANCEL_SEGMENTS}
                            title={`${currentYear} Grade Distribution`}
                            onBarClick={(item) => {
                              const grade = data.by_grade.find(
                                (g) =>
                                  (g.grade !== null ? `Grade ${g.grade}` : 'Unknown') === item.name
                              )
                              if (grade) {
                                setFilter({
                                  type: 'grade',
                                  value: grade.grade !== null ? String(grade.grade) : 'null',
                                  label: item.name,
                                  statusOverride: ['cancelled', 'withdrawn', 'dismissed'],
                                })
                              }
                            }}
                          />
                          {compGrade.length > 0 && (
                            <StackedHorizontalBarChart
                              data={compGrade}
                              segments={CANCEL_SEGMENTS}
                              title={`${compareYear} Grade Distribution`}
                            />
                          )}
                        </div>
                        <ComparisonSummaryTable
                          title="Grade Distribution Comparison"
                          sentiment="inverse"
                          primaryYear={currentYear}
                          compareYear={compareYear}
                          primaryData={data.by_grade.map((g) => ({
                            name: g.grade !== null ? `Grade ${g.grade}` : 'Unknown',
                            value: g.count,
                          }))}
                          compareData={compData.by_grade.map((g) => ({
                            name: g.grade !== null ? `Grade ${g.grade}` : 'Unknown',
                            value: g.count,
                          }))}
                        />
                      </>
                    )}
                    {data.by_gender.length > 0 && (
                      <>
                        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                          <CancellationGenderChart
                            data={data.by_gender}
                            footer={fallbackLine(data.gender_fallback_count)}
                            onSegmentClick={setFilter}
                            title={`${currentYear} Gender Distribution`}
                          />
                          <CancellationGenderChart
                            data={compData.by_gender}
                            footer={fallbackLine(compData.gender_fallback_count)}
                            title={`${compareYear} Gender Distribution`}
                          />
                        </div>
                        <ComparisonSummaryTable
                          title="Gender Distribution Comparison"
                          sentiment="inverse"
                          primaryYear={currentYear}
                          compareYear={compareYear}
                          primaryData={transformGenderData(data.by_gender)}
                          compareData={transformGenderData(compData.by_gender)}
                          categoryLabel="Gender"
                          colorMap={GENDER_DISPLAY_COLORS}
                          footer={
                            genderNoteN !== undefined && (
                              <GenderFallbackPairLine n={genderNoteN} seasons={fallbackSeasons} />
                            )
                          }
                        />
                      </>
                    )}
                  </>
                ) : (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    {data.by_grade.length > 0 && primaryGrade.length > 0 && (
                      <StackedHorizontalBarChart
                        data={primaryGrade}
                        segments={CANCEL_SEGMENTS}
                        title="Grade Distribution"
                        onBarClick={(item) => {
                          const grade = data.by_grade.find(
                            (g) => (g.grade !== null ? `Grade ${g.grade}` : 'Unknown') === item.name
                          )
                          if (grade) {
                            setFilter({
                              type: 'grade',
                              value: grade.grade !== null ? String(grade.grade) : 'null',
                              label: item.name,
                              statusOverride: ['cancelled', 'withdrawn', 'dismissed'],
                            })
                          }
                        }}
                      />
                    )}
                    {data.by_gender.length > 0 && (
                      <CancellationGenderChart
                        data={data.by_gender}
                        footer={fallbackLine(data.gender_fallback_count)}
                        onSegmentClick={setFilter}
                        title="Gender Distribution"
                      />
                    )}
                  </div>
                )}
              </>
            )}

            {/* Session Details Table */}
            {detailRows.length > 0 && (
              <Card className="overflow-hidden">
                <div className={LOOK.headBar}>
                  <h3 className="text-foreground text-base font-semibold">Session Details</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className={LOOK.table}>
                    <thead>
                      <tr className={LOOK.headRow}>
                        <th className={LOOK.th}>Session</th>
                        <th className={LOOK.thNum}>
                          <span className="inline-flex items-center gap-1">
                            <UserMinus className="h-3 w-3 text-blue-500" />
                            Was Enrolled
                          </span>
                        </th>
                        <th className={LOOK.thNum}>
                          <span className="inline-flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3 text-amber-500" />
                            Was Waitlisted
                          </span>
                        </th>
                        <th className={LOOK.thNum}>Was Applied</th>
                        <th className={LOOK.thNum}>Other</th>
                        <th className={LOOK.thNum}>Unknown</th>
                        <th className={LOOK.thNumRuled}>
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3 w-3 text-emerald-500" />
                            Has Other
                          </span>
                        </th>
                        <th className={LOOK.thNum}>
                          <span className="inline-flex items-center gap-1">
                            <XCircle className="h-3 w-3 text-red-500" />
                            No Other
                          </span>
                        </th>
                        <th className={LOOK.thNumRuled}>Total</th>
                        {isComparing && compData && (
                          <>
                            <th className={LOOK.thNum}>{compareYear} Total</th>
                            <th className={LOOK.thNum}>Delta</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {detailRows.map((row) => {
                        const session = row.current ?? (row.offered ? NOBODY_CANCELLED : null)
                        const unknown =
                          session &&
                          session.total_cancelled -
                            session.was_enrolled -
                            session.was_waitlisted -
                            (session.was_applied ?? 0) -
                            (session.other_prior_status ?? 0)
                        const compTotal = row.prior?.value ?? null
                        const delta =
                          compTotal !== null ? (session?.total_cancelled ?? 0) - compTotal : null
                        return (
                          <tr key={row.key} className={LOOK.row}>
                            <td className={LOOK.tdLabel}>
                              <PairedSessionName row={row} year={currentYear} />
                            </td>
                            <td className={`${LOOK.tdNum} text-blue-600 dark:text-blue-400`}>
                              {formatCount(session?.was_enrolled)}
                            </td>
                            <td className={`${LOOK.tdNum} text-amber-600 dark:text-amber-400`}>
                              {formatCount(session?.was_waitlisted)}
                            </td>
                            <td className={`${LOOK.tdNum} text-purple-600 dark:text-purple-400`}>
                              {formatCount(session && (session.was_applied ?? 0))}
                            </td>
                            <td className={LOOK.tdMuted}>
                              {formatCount(session && (session.other_prior_status ?? 0))}
                            </td>
                            <td className={LOOK.tdMuted}>{formatCount(unknown)}</td>
                            <td
                              className={`${LOOK.tdNumRuled} text-emerald-600 dark:text-emerald-400`}
                            >
                              {formatCount(session?.has_other_sessions)}
                            </td>
                            <td className={LOOK.tdNum}>
                              <span
                                className={
                                  session && session.no_other_sessions > 0
                                    ? 'font-semibold text-red-600 dark:text-red-400'
                                    : ''
                                }
                              >
                                {formatCount(session?.no_other_sessions)}
                              </span>
                            </td>
                            <td className={LOOK.tdStrongRuled}>
                              {formatCount(session?.total_cancelled)}
                            </td>
                            {isComparing && compData && (
                              <>
                                <td className={LOOK.tdNum}>{formatCount(compTotal)}</td>
                                <td className={`${LOOK.tdNum} ${deltaInk(delta ?? 0, 'up-bad')}`}>
                                  {delta !== null ? formatSignedCount(delta) : '\u2014'}
                                </td>
                              </>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}

            {/* Status history note */}
            {data.total_cancelled === 0 && (
              <div className="card-lodge flex items-start gap-3 p-4">
                <Clock className="text-muted-foreground mt-0.5 h-5 w-5 flex-shrink-0" />
                <div>
                  <p className="text-foreground text-sm font-medium">Status History Tracking</p>
                  <p className="text-muted-foreground mt-1 text-sm">
                    Cancellation data is tracked from the attendee sync. Prior status (enrolled vs
                    waitlisted) is determined from status history transitions detected during sync
                    runs.
                  </p>
                </div>
              </div>
            )}

            <DefinitionNotes notes={[...pageNotes, ...(compareBasis?.notes ?? [])]} />
            {drilldownModal}
          </div>
        )
      }}
    </QueryGuard>
  )
  return <FileNotes value={notComparedInFiles(notComparedLine)}>{page}</FileNotes>
}
