/**
 * WaitlistAnalysis - Waitlist-focused registration analysis.
 *
 * Four use cases:
 * 1. Currently waitlisted with no other enrolled sessions (highest priority)
 * 2. Currently waitlisted but enrolled in another session
 * 3. Previously waitlisted, now accepted (enrolled)
 * 4. Previously waitlisted, declined (cancelled/withdrawn/dismissed)
 */

import { ShortNamesLine } from '../../../components/ShortNamesLine'
import { summerNamed } from '../../../components/shortNamesTypes'
import { formatCount, formatSignedCount } from '../../../utils/numberFormat'
import { useMemo } from 'react'
import { AlertTriangle, CheckCircle, XCircle, Users, Clock } from 'lucide-react'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import {
  listedBeside,
  nothingToCompare,
  notComparedInFiles,
  notComparedNote,
} from '../../../utils/notCompared'
import { FileNotes } from '../../../components/metrics/fileNotes'
import { NotComparedLine } from '../../../components/metrics/NotComparedLine'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useComparisonWaitlistData } from '../../../hooks/useComparisonWaitlistData'
import { useAddedIn } from '../../../hooks/useAddedIn'
import { AddedInLine } from '../../../components/metrics/AddedInLine'
import { waitlistCompareView } from './waitlistCompare'
import { MetricCard } from '../../../components/metrics/MetricCard'
import { WaitlistGenderChart } from '../../../components/metrics/WaitlistGenderChart'
import {
  StackedHorizontalBarChart,
  type StackedBarDataItem,
  type StackedSegment,
} from '../../../kit/charts/StackedHorizontalBarChart'
import { SESSION_LABEL_WIDTH } from '../../../kit/charts/chartUtils'
import { sessionName } from '../../../utils/sessionName'
import { transformGenderData } from '../../../utils/metricsTransforms'
import { GENDER_DISPLAY_COLORS } from '../../../components/metrics/genderColors'
import {
  GenderFallbackLine,
  GenderFallbackPairLine,
} from '../../../components/metrics/genderIdentityNotes'
import { genderNote, shownFallbackSeasons } from '../../../components/metrics/genderNotes'
import { DefinitionNotes } from '../../../kit/DefinitionNotes'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { pairedSummaryItems, uncomparedRows } from '../../../utils/sessionPairing'
import { PairedSessionName } from '../../../components/metrics/PairedSessionName'
import { ComparisonSummaryTable } from '../../../components/metrics/ComparisonSummaryTable'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  sortSessionDataByCampThenQuest,
} from '../../../utils/sessionUtils'
import type { WaitlistSessionBreakdown } from '../../../types/metrics'
import { failedReads } from '../../../utils/failedReads'
import { LoadError, QueryGuard } from '../../../kit/QueryGuard'
import { deltaInk } from '../../../utils/deltaTokens'
import { CHART_HUE } from '../../../kit/charts/chartLook'
import { Card } from '../../../kit/CardSurface'

const LOOK = TABLE_LOOK.reportCompact

/** "Wait: average 58 days, median 51": how long the campers on an offer card waited. Nothing when no date says. */
function waitLine(average: number | null | undefined, median: number | null | undefined) {
  if (average == null) return undefined
  const days = Math.round(average)
  const line = `Wait: average ${formatCount(days)} ${days === 1 ? 'day' : 'days'}`
  return (
    // Tight, so two-digit waits keep to one line in a card five across
    <span className="tracking-tight">
      {median == null ? line : `${line}, median ${formatCount(Math.round(median))}`}
    </span>
  )
}

/** A session that runs with no waitlist: the server has no row for it. */
const NO_WAITLIST = { waitlisted: 0, no_enrollment: 0, has_enrollment: 0, accepted: 0, declined: 0 }

const SESSION_COLORS = [
  CHART_HUE.green,
  CHART_HUE.gold,
  CHART_HUE.blue,
  CHART_HUE.purple,
  CHART_HUE.lime,
  CHART_HUE.orange,
  CHART_HUE.teal,
  CHART_HUE.rose,
]

const WAITLIST_GRADE_SEGMENTS: StackedSegment[] = [
  { key: 'no_enrollment', label: 'No Other Sessions', color: CHART_HUE.red },
  { key: 'has_enrollment', label: 'Has Other Sessions', color: CHART_HUE.green },
]

/**
 * The fixed 340px clips rows past 13 into overflow-hidden (All Summer has more), as Cancellations'
 * 300px did past 11. Past that, size it the same way: calculateBarSizing's dense path of 20px
 * rows, 1px gaps and a 28px axis.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function waitlistSessionChartHeight(rows: number): number {
  return rows > 13 ? rows * 21 + 28 : 340
}

// eslint-disable-next-line react-refresh/only-export-components
export function transformWaitlistSessionData(
  bySession: WaitlistSessionBreakdown[],
  year: number,
  sessionDateLookup: Record<string, string>,
  sessionTypeLookup: Record<string, string>
) {
  const sorted = sortSessionDataByCampThenQuest(bySession, sessionDateLookup, sessionTypeLookup)
  const enrolledSessions = new Map<number, string>()
  for (const item of sorted) {
    for (const enrolled of item.enrolled_in) {
      // The shared short form (board 6), not CampMinder's raw name.
      enrolledSessions.set(
        enrolled.session_cm_id,
        sessionName(enrolled.session_name, 'short', year)
      )
    }
  }
  const enrolledList = Array.from(enrolledSessions.entries())
  const segments: StackedSegment[] = [
    { key: 'no_enrollment', label: 'No Enrollment', color: CHART_HUE.red },
    ...enrolledList.map(([id, name], i) => ({
      key: `session_${id}`,
      label: name,
      color: SESSION_COLORS[i % SESSION_COLORS.length] ?? CHART_HUE.green,
    })),
  ]
  const data: StackedBarDataItem[] = sorted.map((item) => {
    const point: StackedBarDataItem = {
      name: sessionName(item.session_name, 'short', year),
      total: item.no_enrollment + item.has_enrollment,
      no_enrollment: item.no_enrollment,
    }
    for (const [sessionId] of enrolledList) {
      const enrolled = item.enrolled_in.find((e) => e.session_cm_id === sessionId)
      point[`session_${sessionId}`] = enrolled?.count ?? 0
    }
    return point
  })
  return { data, segments, sorted }
}

function transformWaitlistGradeData(
  byGrade: Array<{
    grade: number | null
    count: number
    no_enrollment?: number
    has_enrollment?: number
  }>
): StackedBarDataItem[] {
  return byGrade.map((item) => ({
    name: item.grade !== null ? `Grade ${item.grade}` : 'Unknown',
    total: item.count,
    no_enrollment: item.no_enrollment ?? 0,
    has_enrollment: item.has_enrollment ?? 0,
  }))
}

export default function WaitlistAnalysis() {
  const { currentYear } = useCurrentYear()
  const {
    sessions,
    activeSessionTypes,
    compareYear: pickedCompareYear,
    durationParam,
    filterOptions,
    sessionsRun,
    sessionsRunLoading,
    sessionsRunError,
    retrySessionsRun,
  } = useMetricsSession()
  const sessionDateLookup = useMemo(() => buildSessionDateLookup(sessions), [sessions])
  const sessionTypeLookup = useMemo(() => buildSessionTypeLookup(sessions), [sessions])

  const { primary, comparison, notCompared, whole } = useComparisonWaitlistData(
    currentYear,
    pickedCompareYear,
    filterOptions
  )
  const { data, isLoading, error, isPlaceholderData } = primary
  // PM-8 A: a past waitlist can't be rebuilt for a day, so while registration is live the tab has no
  // comparison at all (one plain line says why); after the season it compares with the final. The
  // compare picker stays as it is: it is shared by every Registration tab, which do compare.
  const seasonsBeside = { year: currentYear, otherYear: pickedCompareYear ?? currentYear - 1 }
  const compareView = waitlistCompareView(
    pickedCompareYear,
    comparison?.data,
    currentYear,
    { duration: durationParam, primary: data },
    nothingToCompare(notCompared, seasonsBeside)
  )
  // The session lineage map pairs this season's sessions with the compare year's, never by name;
  // a comparison waits for it (`docs/reference/session-lineages.md`).
  const lineages = useSessionLineages()
  const failed = failedReads({
    main: primary,
    compare: comparison,
    compareName: pickedCompareYear,
    pairing: compareView.comparable
      ? [lineages, { data: sessionsRun, error: sessionsRunError, refetch: retrySessionsRun }]
      : [],
  })
  // A compare year never read leaves one season on the page, as no comparison does
  const compareYear = compareView.comparable && !failed.compareUnread ? pickedCompareYear : null
  const isComparing = compareYear !== null
  const { offersComparable } = compareView
  const compData = compareView.comparable ? comparison?.data : undefined
  const addedIn = useAddedIn(compData, compareYear)
  // The compare query keeps its previous result too, so a new compare year gets the busy cue
  // as well: its label must not sit over the last compare year's numbers (D-UNCOVERED, #3207).
  // So does a comparison that is in before both seasons' session lists: they settle NEW and GONE.
  const busy =
    isPlaceholderData ||
    comparison?.isPlaceholderData === true ||
    (compData !== undefined && sessionsRunLoading)
  const busyYear = isPlaceholderData || pickedCompareYear === null ? currentYear : pickedCompareYear

  // #2898 ruling 58: campers with no identity answer count by the Gender field; a visible line under each
  // gender chart and a page-foot note say how many, only when a season shown has any (#73 a).
  const fallbackSeasons = shownFallbackSeasons(currentYear, data, compareYear, compData)
  const genderNoteN = fallbackSeasons.some((s) => s.count > 0) ? 1 : undefined
  const pageNotes = [
    ...[],
    ...(genderNoteN !== undefined ? [genderNote(genderNoteN, fallbackSeasons)] : []),
  ]
  // Only the gender donuts carry it: short, the page foot holds the rest (PM-6 = A)
  const fallbackLine = (count: number | undefined) =>
    genderNoteN !== undefined && <GenderFallbackLine n={genderNoteN} count={count ?? 0} short />

  const { setFilter, drilldownModal } = useDrilldown({
    year: currentYear,
    beside: listedBeside(notCompared, pickedCompareYear),
    sessionCmId: filterOptions.sessionCmId,
    sessionTypes: [...activeSessionTypes],
    statusFilter: ['waitlisted'],
    duration: durationParam,
    // The cards count every part of a picked program (as Today's do), so its lists open on every part too
    ...(filterOptions.sessionCmId === undefined ? {} : { allParts: true }),
  })

  const primarySession = useMemo(
    () =>
      data
        ? transformWaitlistSessionData(
            data.by_session,
            currentYear,
            sessionDateLookup,
            sessionTypeLookup
          )
        : null,
    [data, currentYear, sessionDateLookup, sessionTypeLookup]
  )
  const compSession = useMemo(
    () =>
      compData
        ? transformWaitlistSessionData(
            compData.by_session,
            compareYear ?? currentYear - 1,
            sessionDateLookup,
            sessionTypeLookup
          )
        : null,
    [compData, compareYear, currentYear, sessionDateLookup, sessionTypeLookup]
  )

  const lineagesNeeded = compareYear !== null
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
  // ran it with no waitlist.
  const sessionSummary = useMemo(
    () =>
      seasons && primarySession && compSession
        ? pairedSummaryItems(
            primarySession.sorted,
            compSession.sorted,
            seasons,
            (s) => s.waitlisted,
            sessionsRun
          )
        : null,
    [seasons, primarySession, compSession, sessionsRun]
  )
  // Session Details lists the sessions of the comparison table above it
  const detailRows =
    sessionSummary?.rows ?? uncomparedRows(primarySession?.sorted ?? [], currentYear)

  const primaryGrade = useMemo(
    () => (data ? transformWaitlistGradeData(data.by_grade) : []),
    [data]
  )
  const compGrade = useMemo(
    () => (compData ? transformWaitlistGradeData(compData.by_grade) : []),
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

  const notComparedLine = compData
    ? notComparedNote('compare', notCompared, {
        ...seasonsBeside,
        total: whole && `${formatCount(whole.total_waitlisted)} campers waitlisted`,
      })
    : null
  const page = (
    <QueryGuard
      onRetry={failed.retry}
      isPlaceholderData={busy || failed.askingAgain}
      loadingLabel={String(busyYear)}
      isLoading={isLoading || (lineagesNeeded && lineages.isLoading)}
      error={failed.error}
      failedWords={failed.words}
      data={data}
      label="waitlist"
    >
      {(data) => {
        return (
          <div className="space-y-6">
            {compareView.line && (
              <p className="text-muted-foreground text-sm">{compareView.line}</p>
            )}
            {compareYear !== null && (
              <AddedInLine rows={addedIn} year={currentYear} priorYear={compareYear} className="" />
            )}

            <NotComparedLine note={notComparedLine} />

            <ShortNamesLine year={currentYear} types={summerNamed(activeSessionTypes)} />

            {/* Summary Cards */}
            <div
              className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5"
              data-tour="reg-waitlist-summary"
            >
              <MetricCard
                title="Total Waitlisted"
                value={data.total_waitlisted}
                className="border-amber-200 dark:border-amber-800"
                compareValue={compData?.total_waitlisted}
                compareYear={compareYear ?? undefined}
                sentiment="muted"
                onClick={() =>
                  setFilter({
                    type: 'waitlist_total',
                    value: 'all',
                    label: 'Total Waitlisted',
                  })
                }
              />
              <MetricCard
                title="No Other Sessions"
                value={data.waitlisted_no_enrollment}
                subtitle="May not attend camp"
                className={
                  data.waitlisted_no_enrollment > 0
                    ? 'border-red-300 bg-red-50/50 dark:border-red-800 dark:bg-red-950/30'
                    : ''
                }
                compareValue={compData?.waitlisted_no_enrollment}
                compareYear={compareYear ?? undefined}
                onClick={() =>
                  setFilter({
                    type: 'waitlist_no_enrollment',
                    value: 'true',
                    label: 'No Other Sessions',
                  })
                }
              />
              <MetricCard
                title="Has Other Sessions"
                value={data.waitlisted_has_enrollment}
                subtitle="Enrolled elsewhere"
                compareValue={compData?.waitlisted_has_enrollment}
                compareYear={compareYear ?? undefined}
                onClick={() =>
                  setFilter({
                    type: 'waitlist_has_enrollment',
                    value: 'true',
                    label: 'Has Other Sessions',
                  })
                }
              />
              <MetricCard
                title="Accepted"
                value={data.total_accepted}
                subtitle="From waitlist"
                detail={waitLine(data.avg_days_to_acceptance, data.median_days_to_acceptance)}
                compareValue={offersComparable ? compData?.total_accepted : undefined}
                compareYear={compareYear ?? undefined}
                onClick={() =>
                  setFilter({
                    type: 'waitlist_accepted',
                    value: 'true',
                    label: 'Accepted from Waitlist',
                  })
                }
              />
              <MetricCard
                title="Declined"
                value={data.total_declined}
                subtitle="From waitlist"
                sentiment="inverse"
                detail={waitLine(data.avg_days_to_decline, data.median_days_to_decline)}
                compareValue={offersComparable ? compData?.total_declined : undefined}
                compareYear={compareYear ?? undefined}
                onClick={() =>
                  setFilter({
                    type: 'waitlist_declined',
                    value: 'true',
                    label: 'Declined from Waitlist',
                  })
                }
              />
            </div>

            {/* Session Chart */}
            {detailRows.length > 0 && primarySession && (
              <div data-tour="reg-waitlist-sessions">
                {data.by_session.length > 0 && (
                  <div className={isComparing ? 'grid grid-cols-1 gap-6 lg:grid-cols-2' : ''}>
                    <StackedHorizontalBarChart
                      data={primarySession.data}
                      segments={primarySession.segments}
                      title={
                        isComparing ? `${currentYear} Waitlist by Session` : 'Waitlist by Session'
                      }
                      labelWidth={SESSION_LABEL_WIDTH}
                      height={waitlistSessionChartHeight(primarySession.data.length)}
                      onBarClick={(item) =>
                        setFilter({
                          type: 'waitlist_total',
                          // Bars carry the short name; find the row by position, not by name.
                          value: String(
                            primarySession.sorted[primarySession.data.indexOf(item)]
                              ?.session_cm_id ?? ''
                          ),
                          label: item.name,
                        })
                      }
                    />
                    {isComparing && compSession && (
                      <StackedHorizontalBarChart
                        data={compSession.data}
                        segments={compSession.segments}
                        title={`${compareYear} Waitlist by Session`}
                        labelWidth={SESSION_LABEL_WIDTH}
                        height={waitlistSessionChartHeight(compSession.data.length)}
                      />
                    )}
                  </div>
                )}
                {compareYear !== null && sessionSummary && (
                  <ComparisonSummaryTable
                    title="Waitlist by Session Comparison"
                    sortable
                    sentiment="neutral"
                    primaryYear={currentYear}
                    compareYear={compareYear}
                    primaryData={sessionSummary.primaryData}
                    compareData={sessionSummary.compareData}
                    matchKey="pairKey"
                    categoryLabel="Session"
                  />
                )}
              </div>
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
                            segments={WAITLIST_GRADE_SEGMENTS}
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
                                  statusOverride: ['waitlisted'],
                                  waitlistContext: true,
                                })
                              }
                            }}
                          />
                          {compGrade.length > 0 && (
                            <StackedHorizontalBarChart
                              data={compGrade}
                              segments={WAITLIST_GRADE_SEGMENTS}
                              title={`${compareYear} Grade Distribution`}
                            />
                          )}
                        </div>
                        <ComparisonSummaryTable
                          title="Grade Distribution Comparison"
                          sentiment="neutral"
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
                          <WaitlistGenderChart
                            data={data.by_gender}
                            footer={fallbackLine(data.gender_fallback_count)}
                            onSegmentClick={setFilter}
                            title={`${currentYear} Gender Distribution`}
                          />
                          <WaitlistGenderChart
                            data={compData.by_gender}
                            footer={fallbackLine(compData.gender_fallback_count)}
                            title={`${compareYear} Gender Distribution`}
                          />
                        </div>
                        <ComparisonSummaryTable
                          title="Gender Distribution Comparison"
                          sentiment="neutral"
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
                        segments={WAITLIST_GRADE_SEGMENTS}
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
                              statusOverride: ['waitlisted'],
                              waitlistContext: true,
                            })
                          }
                        }}
                      />
                    )}
                    {data.by_gender.length > 0 && (
                      <WaitlistGenderChart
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
                            <AlertTriangle className="h-3 w-3 text-red-500" />
                            No Enrollment
                          </span>
                        </th>
                        <th className={LOOK.thNum}>
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3 w-3 text-amber-500" />
                            Has Enrollment
                          </span>
                        </th>
                        <th className={LOOK.thNumRuled}>
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle className="h-3 w-3 text-emerald-500" />
                            Accepted
                          </span>
                        </th>
                        <th className={LOOK.thNum}>
                          <span className="inline-flex items-center gap-1">
                            <XCircle className="h-3 w-3 text-red-500" />
                            Declined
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
                        const session = row.current ?? (row.offered ? NO_WAITLIST : null)
                        const compTotal = row.prior?.value ?? null
                        const delta =
                          compTotal !== null ? (session?.waitlisted ?? 0) - compTotal : null
                        return (
                          <tr key={row.key} className={LOOK.row}>
                            <td className={LOOK.tdLabel}>
                              <PairedSessionName row={row} year={currentYear} />
                            </td>
                            <td className={LOOK.tdNum}>
                              <span
                                className={
                                  session && session.no_enrollment > 0
                                    ? 'font-semibold text-red-600 dark:text-red-400'
                                    : ''
                                }
                              >
                                {formatCount(session?.no_enrollment)}
                              </span>
                            </td>
                            <td className={LOOK.tdNum}>{formatCount(session?.has_enrollment)}</td>
                            <td
                              className={`${LOOK.tdNumRuled} text-emerald-600 dark:text-emerald-400`}
                            >
                              {formatCount(session?.accepted)}
                            </td>
                            <td className={`${LOOK.tdNum} text-red-600 dark:text-red-400`}>
                              {formatCount(session?.declined)}
                            </td>
                            <td className={LOOK.tdStrongRuled}>
                              {formatCount(session?.waitlisted)}
                            </td>
                            {isComparing && compData && (
                              <>
                                <td className={LOOK.tdNum}>{formatCount(compTotal)}</td>
                                <td className={`${LOOK.tdNum} ${deltaInk(delta ?? 0, 'neutral')}`}>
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

            {/* Historical note when no history data */}
            {data.total_accepted === 0 &&
              data.total_declined === 0 &&
              data.total_waitlisted > 0 && (
                <div className="card-lodge flex items-start gap-3 p-4">
                  <Clock className="text-muted-foreground mt-0.5 h-5 w-5 flex-shrink-0" />
                  <div>
                    <p className="text-foreground text-sm font-medium">Status History Tracking</p>
                    <p className="text-muted-foreground mt-1 text-sm">
                      Status transitions are tracked each time the attendee sync runs. Historical
                      accepted/declined data will accumulate over time as waitlisted campers change
                      status.
                    </p>
                  </div>
                </div>
              )}

            {pageNotes.length > 0 && <DefinitionNotes notes={pageNotes} />}
            {drilldownModal}
          </div>
        )
      }}
    </QueryGuard>
  )
  return <FileNotes value={notComparedInFiles(notComparedLine)}>{page}</FileNotes>
}
