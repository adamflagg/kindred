/**
 * RegistrationOverview - Display registration breakdown for the current year.
 *
 * This is the main registration metrics view showing:
 * - Summary cards (enrolled, waitlisted, cancelled, new/returning)
 * - Gender breakdown and gender by grade charts
 * - Campers by age (season year minus birth year)
 * - Session and session length breakdowns
 * - Years at camp analysis
 * - Session details table
 * - Demographic breakdowns (school, city, synagogue)
 *
 * Supports year-over-year comparison mode when compareYear is set via
 * the metrics session context. Comparison data renders alongside primary
 * data using ComparisonSummaryTable for delta details.
 */

import { ShortNamesLine } from '../../../components/ShortNamesLine'
import { summerNamed } from '../../../components/shortNamesTypes'
import { CompareBasisLine } from './CompareBasisLine'
import { WaitingScope } from '../../../kit/WaitingLine'
import { useWaitingForApproval } from '../../../hooks/useWaitingForApproval'
import { formatPercent } from '../../../utils/numberFormat'
import { useCallback, useMemo } from 'react'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { usePickedParts } from '../../../hooks/usePickedParts'
import { useAddedIn } from '../../../hooks/useAddedIn'
import { useOverviewPairs } from '../../../hooks/useOverviewPairs'
import {
  listedBeside,
  nothingToCompare,
  notComparedInFiles,
  notComparedNote,
} from '../../../utils/notCompared'
import { FileNotes } from '../../../components/metrics/fileNotes'
import { formatCount } from '../../../utils/numberFormat'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { mergeDataForComparison } from '../../../utils/comparisonUtils'
import {
  buildLengthComparisonData,
  camperSessionsLine,
  lengthTotalNotes,
} from '../../../utils/lengthComparisonData'
import { ComparisonSummaryTable } from '../../../components/metrics/ComparisonSummaryTable'
import { MetricCard } from '../../../components/metrics/MetricCard'
import { SessionDetailsTable } from '../../../components/metrics/SessionDetailsTable'
import { sessionsAtZero } from '../../../components/metrics/sessionDetailRows'
import { BreakdownChart } from '../../../components/metrics/BreakdownChart'
import { HorizontalBarChart } from '../../../kit/charts/HorizontalBarChart'
import { SESSION_LABEL_WIDTH } from '../../../kit/charts/chartUtils'
import { VerticalStackedBarChart } from '../../../kit/charts/VerticalStackedBarChart'
import { buildSessionComparisonData } from '../../../utils/sessionComparisonData'
import { detailSessionName } from '../../../utils/sessionName'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  sortSessionDataByCampThenQuest,
  compareByDateCampThenQuest,
} from '../../../utils/sessionUtils'
import {
  transformAgeData,
  transformGenderData,
  transformGradeData,
  transformSessionData,
  transformSummerYearsData,
  transformFirstSummerYearData,
  transformNewVsReturningData,
} from '../../../utils/metricsTransforms'
import {
  GENDER_DISPLAY_COLORS,
  genderGroupRow,
  genderGroupSegments,
} from '../../../components/metrics/genderColors'
import {
  AnotherIdentityLine,
  GenderFallbackLine,
  GenderFallbackPairLine,
} from '../../../components/metrics/genderIdentityNotes'
import {
  LINE as CHART_LINE,
  anotherIdentityList,
  genderNote,
  groupedGenderNote,
} from '../../../components/metrics/genderNotes'
import { DefinitionNotes } from '../../../kit/DefinitionNotes'
import { describeCompareBasis, samePointUnavailable } from './overviewCompareBasis'
import { AverageSummersLine } from '../../../components/metrics/AverageSummersLine'
import { tenureNote } from '../../../components/metrics/tenureNotes'
import { OVERVIEW_NOTES } from '../cancelledNotes'
import { AgeChart } from '../../../components/metrics/AgeChart'
import { ageNote } from '../../../components/metrics/ageNotes'
import { hasLength } from '../../../utils/sessionTypePredicates'
import type {
  DrilldownFilter,
  GenderByGradeBreakdown,
  GenderBySessionLengthBreakdown,
  SessionLengthBySessionBreakdown,
} from '../../../types/metrics'
import type { SessionDateLookup, SessionTypeLookup } from '../../../utils/sessionUtils'
import { CATEGORY_PALETTE, groupColor } from '../../../kit/charts/chartLook'
import { failedReads } from '../../../utils/failedReads'
import { Busy, FailedLine, LoadError } from '../../../kit/QueryGuard'
import { EmptyPanel, LoadingBlock } from '../../../kit/States'
import { Card } from '../../../kit/CardSurface'

/** One season's charts, two to a row; an odd one out at the end fills its row. */
const PAIRED = 'grid grid-cols-1 gap-6 lg:grid-cols-2 lg:*:last:odd:col-span-2'

interface StackedChartItem {
  name: string
  total: number
  [key: string]: string | number | null
}

/**
 * Build VerticalStackedBarChart data from SessionLengthBySessionBreakdown.
 */
function buildSessionLengthCssData(
  slsData: SessionLengthBySessionBreakdown[],
  sessionDateLookup: SessionDateLookup,
  sessionTypeLookup: SessionTypeLookup,
  year: number
): {
  chartData: StackedChartItem[]
  segments: Array<{ key: string; label: string; color: string }>
} | null {
  if (slsData.length === 0) return null

  // Collect all unique sessions, sorted camp-then-quest
  const allSessions = new Map<number, string>()
  for (const item of slsData) {
    for (const s of item.sessions) {
      allSessions.set(s.session_cm_id, s.session_name)
    }
  }
  const sessionList = Array.from(allSessions.entries()).sort((a, b) =>
    compareByDateCampThenQuest(a[1], b[1], sessionDateLookup, sessionTypeLookup)
  )

  const segments = sessionList.map(([id, name], i) => ({
    key: `session_${id}`,
    label: detailSessionName(name, year),
    color: groupColor(CATEGORY_PALETTE, i),
  }))

  const chartData: StackedChartItem[] = slsData.map((item) => {
    const row: StackedChartItem = {
      name: item.length_category,
      total: item.total,
    }
    for (const [sessionId] of sessionList) {
      const sessionData = item.sessions.find((s) => s.session_cm_id === sessionId)
      row[`session_${sessionId}`] = sessionData?.count ?? 0
    }
    return row
  })

  return { chartData, segments }
}

/** Gender-by-grade rows: one column per gender identity group (#2898, #75 a). */
function transformGenderByGrade(data: GenderByGradeBreakdown[] | undefined) {
  return (data ?? []).map((g) => ({
    name: g.grade !== null ? String(g.grade) : '?',
    tooltipLabel: g.grade !== null ? `Grade ${g.grade}` : 'Unknown',
    total: g.total,
    grade: g.grade,
    ...genderGroupRow(g.by_gender),
  }))
}

/** Gender-by-session-length rows: one column per gender identity group. */
function transformGenderByLength(data: GenderBySessionLengthBreakdown[] | undefined) {
  return (data ?? []).map((g) => ({
    name: g.length_category,
    total: g.total,
    ...genderGroupRow(g.by_gender),
  }))
}

export default function RegistrationOverview() {
  const { currentYear } = useCurrentYear()

  // Get session filter from context (unified selector is in MetricsTypeTabs)
  const {
    selectedSessionCmId,
    sessions,
    activeSessionTypes,
    compareYear,
    isComparing,
    durationParam,
    filterOptions,
    viewMode,
    selectedTeenType,
    several,
    pick,
    sessionsRun,
    sessionsRunLoading,
    sessionsRunError,
    retrySessionsRun,
  } = useMetricsSession()

  // Always use enrolled status only
  const statusesParam = 'enrolled'

  // A picked session that runs in parts (a split) counts every part, as Today does: one part is never set
  // against the whole of last year's session, and a picked merge reads each of last year's
  const allParts = filterOptions.sessionCmId === undefined ? {} : { allParts: true }
  const pickedParts = usePickedParts()
  // With none picked, the sessions a split or a merge links are counted as Today counts them (each camper once). Not
  // with a length picked: a linked or added session can be another length, whose campers the page leaves out
  const linksSessions = selectedSessionCmId === null && !durationParam
  const sessionPairs = useOverviewPairs(currentYear, compareYear, isComparing && linksSessions)
  // The query keeps its previous answer while another loads: use it only for the seasons on screen
  const samePairs =
    linksSessions &&
    sessionPairs.data?.year === currentYear &&
    sessionPairs.data.prior_year === compareYear
      ? sessionPairs.data
      : undefined

  // Fetch registration data with optional comparison year
  const { primary, comparison, notCompared, whole } = useComparisonRegistrationData(
    currentYear,
    compareYear,
    {
      ...filterOptions,
      ...allParts,
      statuses: statusesParam,
    },
    { samePoint: true }
  )

  // Drilldown state management
  const { setFilter, drilldownModal } = useDrilldown({
    year: currentYear,
    beside: listedBeside(notCompared, compareYear),
    sessionCmId: filterOptions.sessionCmId,
    sessionTypes: [...activeSessionTypes],
    statusFilter: [statusesParam],
    duration: durationParam,
    ...allParts,
    countedTogether: pickedParts ?? undefined,
  })

  const handleNewVsReturningClick = useCallback(
    (filter: DrilldownFilter) => {
      const value = filter.label === 'New Campers' ? 'new' : 'returning'
      setFilter({ ...filter, type: 'returning_status', value })
    },
    [setFilter]
  )

  const handleFirstSummerYearClick = useCallback(
    (filter: DrilldownFilter) => {
      setFilter({
        type: 'first_summer_year',
        value: filter.value,
        label: `First Summer ${filter.label}`,
      })
    },
    [setFilter]
  )

  // Build session lookups for date-aware and camp-then-quest sorting
  const sessionDateLookup = useMemo(() => buildSessionDateLookup(sessions), [sessions])
  const sessionTypeLookup = useMemo(() => buildSessionTypeLookup(sessions), [sessions])

  const { data, isLoading, error, isPlaceholderData } = primary
  // MG-8: a season whose registration dates can't be used has no comparison, never a quiet final
  // A length a season did not run is no program there (Today's words), never 120 against 0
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
        total: whole && `${formatCount(whole.total_enrolled)} campers`,
      })
    : null
  const addedIn = useAddedIn(compData, compareYear)
  // The comparison is at the same point only while this season is live
  const waiting = useWaitingForApproval(
    currentYear,
    { ...filterOptions, ...allParts },
    compData?.prior_basis === 'same_point'
  )
  // The compare query keeps its previous result too, so a new compare year gets the busy cue
  // as well: its label must not sit over the last compare year's numbers (D-UNCOVERED, #3207).
  // So does a comparison that is in before both seasons' session lists: they settle NEW and GONE.
  const busy =
    isPlaceholderData ||
    comparison?.isPlaceholderData === true ||
    (compData !== undefined && sessionsRunLoading)
  const busyYear = isPlaceholderData || compareYear === null ? currentYear : compareYear
  // The session lineage map pairs this season's sessions with the compare year's; a comparison
  // waits for it rather than pairing by name.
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
  const lineagesNeeded = compareYear !== null && !failed.compareUnread
  const pairingError = lineagesNeeded
    ? ((lineages.data ? null : lineages.error) ?? sessionsRunError)
    : null

  if (isLoading || (lineagesNeeded && lineages.isLoading)) {
    return <LoadingBlock>Loading registration data...</LoadingBlock>
  }

  if (error && !data) {
    return <LoadError label="registration" error={error} onRetry={failed.retry} />
  }

  if (pairingError) {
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

  if (!data) {
    return <EmptyPanel title="No data available" />
  }

  // Transform data for charts using utility functions
  const genderChartData = transformGenderData(data.by_gender)
  const gradeChartData = transformGradeData(data.by_grade)
  const sessionChartData = transformSessionData(
    data.by_session,
    currentYear,
    sessionDateLookup,
    sessionTypeLookup
  )
  const summerYearsData = transformSummerYearsData(data.by_summer_years)
  const firstSummerYearData = transformFirstSummerYearData(data.by_first_summer_year)
  const newVsReturningData = transformNewVsReturningData(data.new_vs_returning)
  const genderByLengthData = transformGenderByLength(data.by_gender_by_session_length)
  const compGenderByLengthData = compData
    ? transformGenderByLength(compData.by_gender_by_session_length)
    : []
  const gradeRows = transformGenderByGrade(data.by_gender_grade)
  const compGradeRows = compData ? transformGenderByGrade(compData.by_gender_grade) : []

  const seasons =
    compareYear !== null && lineages.data
      ? { lineages: lineages.data, year: currentYear, priorYear: compareYear }
      : null
  // Without the list of splits, merges and added sessions no session's own match is known, so none is compared
  // Also while Try again waits: a read with no answer yet loses its error then (`utils/failedReads.ts`)
  const pairsUnread =
    compData !== undefined &&
    linksSessions &&
    !samePairs &&
    (sessionPairs.error != null || sessionPairs.isFetched)
  const pairsAskedAgain = pairsUnread && sessionPairs.error == null
  const pairsUnreadWords = `Which sessions split, merged or were added since ${String(compareYear)} could not be loaded, so no session is compared with ${String(compareYear)}.`
  const pairsUnreadLine = pairsUnread && (
    <FailedLine className="" onRetry={() => void sessionPairs.refetch()}>
      {pairsUnreadWords}
    </FailedLine>
  )
  // Sessions both seasons ran, with nobody enrolled in one of them: rows at 0 for the two session tables alone
  const atZero =
    seasons && compData
      ? sessionsAtZero(data.by_session, compData.by_session, seasons, sessionsRun, samePairs?.pairs)
      : { current: [], prior: [] }
  const priorSessions = compData && [...compData.by_session, ...atZero.prior]
  const sessionTable =
    seasons && priorSessions
      ? buildSessionComparisonData(
          [...data.by_session, ...atZero.current],
          pairsUnread ? null : priorSessions,
          seasons,
          sessionDateLookup,
          sessionTypeLookup,
          samePairs?.pairs,
          sessionsRun
        )
      : null
  // Length Enrollment Comparison: this page's own by-length figures, a row per length. One row (a picked length, or a
  // scope with a single length) only repeats the cards, so the table waits for two.
  const lengthTable = (() => {
    // Camp sessions only (owner's rule, #3663): the Quests and Teens views, and a picked teen program, have no table
    if (compareYear === null || !compData || !sessionTable) return null
    // Several things picked hold At Camp's lengths only while all of At Camp, or lengths of it, are among them
    const campInView = several
      ? pick.groups.includes('camp')
      : viewMode === 'sessions' || viewMode === 'all'
    if (!campInView || selectedTeenType) return null
    const rows = buildLengthComparisonData(
      data.by_session_length_by_session,
      compData.by_session_length_by_session,
      sessionDateLookup,
      sessionTypeLookup,
      { year: currentYear, priorYear: compareYear }
    )
    const merged = mergeDataForComparison(rows.primaryData, rows.compareData)
    if (merged.length < 2) return null
    // All Summer reads At Camp too: its lengths hold camp sessions only, as Forecast's table does
    const label = several?.lengths ? 'Total' : 'At Camp'
    // Total Enrolled and the session table count every program in All Summer, so only At Camp compares with them
    const atCamp = several ? several.lengths === true : viewMode === 'sessions'
    return {
      ...rows,
      label,
      notes: lengthTotalNotes({
        merged,
        label,
        year: currentYear,
        priorYear: compareYear,
        ...(atCamp
          ? {
              campers: { primary: data.total_enrolled, compare: compData.total_enrolled },
              sessionTableCompare: pairsUnread
                ? undefined
                : sessionTable.compareData.reduce((n, p) => n + p.value, 0),
            }
          : {}),
      }),
    }
  })()

  // Fallback to years_at_camp if summer years not available
  const yearsChartData =
    summerYearsData.length > 0
      ? summerYearsData
      : data.by_years_at_camp.map((y) => ({
          name: y.years === 1 ? '1 year' : `${y.years} years`,
          value: y.count,
          percentage: y.percentage,
        }))

  // Decision 7: the compare year is read at the same point while this season is live, at its final
  // after.
  // One note list in page order (decision 11), numbered by position: Total Cancelled, the age
  // chart when it has bars, the Summers at Camp average when it exists, then the compare notes
  // while Compare is on.
  // #2898: the gender charts sit under the cards, so Gender's note follows Total Cancelled's. Ruling 58's
  // Gender field count shows only when a season shown counted anyone that way (#73 a).
  const fallbackSeasons = [
    { season: currentYear, count: data.gender_fallback_count ?? 0 },
    ...(compareYear !== null && compData
      ? [{ season: compareYear, count: compData.gender_fallback_count ?? 0 }]
      : []),
  ]
  // PM-6 = A: the Gender by Grade bars carry only a note number; what Another identity holds is said in this
  // note, so a page with a group but no fallback camper still gets one.
  const groupedGenderSeasons = [
    { season: currentYear, counts: (data.by_gender_grade ?? []).map((r) => r.by_gender) },
    ...(compareYear !== null && compData
      ? [{ season: compareYear, counts: (compData.by_gender_grade ?? []).map((r) => r.by_gender) }]
      : []),
  ]
  const hasGroupedGender = groupedGenderSeasons.some((s) => anotherIdentityList(s.counts) !== '')
  const genderNoteN =
    fallbackSeasons.some((s) => s.count > 0) || hasGroupedGender
      ? OVERVIEW_NOTES.length + 1
      : undefined
  const beforeAge = OVERVIEW_NOTES.length + (genderNoteN !== undefined ? 1 : 0)
  const ageNoteN = transformAgeData(data.by_age).length > 0 ? beforeAge + 1 : undefined
  const tenureNoteN =
    data.average_summers_at_camp != null
      ? beforeAge + (ageNoteN !== undefined ? 1 : 0) + 1
      : undefined
  const fallbackLine = (count: number | undefined) =>
    genderNoteN !== undefined && <GenderFallbackLine n={genderNoteN} count={count ?? 0} />
  // Under a gender pie the line is short and the page foot holds the rest (PM-6 = A)
  const pieFallbackLine = (count: number | undefined) =>
    genderNoteN !== undefined && <GenderFallbackLine n={genderNoteN} count={count ?? 0} short />
  const groupLine = (rows: ReadonlyArray<{ by_gender: Record<string, number> }> | undefined) => (
    <AnotherIdentityLine counts={(rows ?? []).map((r) => r.by_gender)} />
  )
  const everyLength = activeSessionTypes.every((t) => hasLength(t))
  // Under each length chart while the page also counts programs that have no length
  const lengthScopeLine = !everyLength && (
    <p className={CHART_LINE}>At Camp sessions only: Quests and Teens have no length here.</p>
  )
  // Under the length bar, which counts a camper once per session on purpose (owner, 2026-12-23), as the table does. It
  // compares with Total Enrolled only where that counts the same sessions: At Camp, or a picked length in any view
  const lengthBarFooter = (bars: ReadonlyArray<{ total: number }>, campers: number) => {
    if (!everyLength) return lengthScopeLine
    const line = camperSessionsLine([{ places: bars.reduce((n, b) => n + b.total, 0), campers }])
    return line && <p className={CHART_LINE}>{line}</p>
  }
  const pageNotes = [
    ...OVERVIEW_NOTES,
    ...(genderNoteN !== undefined
      ? [genderNote(genderNoteN, fallbackSeasons, groupedGenderNote(groupedGenderSeasons))]
      : []),
    ...(ageNoteN !== undefined ? [ageNote(ageNoteN)] : []),
    ...(tenureNoteN !== undefined ? [tenureNote(tenureNoteN)] : []),
  ]
  const compareBasis = describeCompareBasis(compareYear, compData, pageNotes.length + 1)
  const vsCompare = (value: number | null | undefined) => value ?? undefined
  const waitlistComparable = compareBasis?.waitlistComparable ?? true

  // Sort sessions for table (chart uses sorted version from transformSessionData)
  const sortedBySession = sortSessionDataByCampThenQuest(
    data.by_session,
    sessionDateLookup,
    sessionTypeLookup
  )

  const page = (
    <Busy
      busy={busy || failed.askingAgain || pairsAskedAgain}
      what={String(busyYear)}
      refreshFailed={failed.error !== null}
      failedWords={failed.words}
      onRetry={failed.retry}
    >
      <WaitingScope on={waiting !== null} className="space-y-6">
        <CompareBasisLine
          basis={compareBasis}
          unavailableLine={unavailableLine}
          waiting={waiting}
          addedIn={addedIn}
          notCompared={notComparedLine}
          year={currentYear}
          compareYear={compareYear}
        />
        <ShortNamesLine year={currentYear} types={summerNamed(activeSessionTypes)} />

        {/* Summary Cards */}
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5"
          data-tour="reg-overview-summary"
        >
          <MetricCard
            title="Total Enrolled"
            value={data.total_enrolled}
            compareValue={vsCompare(compData?.total_enrolled)}
            compareYear={compareYear ?? undefined}
            subtitle={
              selectedSessionCmId
                ? `In ${pickedParts ?? 'selected session'}`
                : several && !several.lengths
                  ? `In ${pickedParts ?? several.names.join(' + ')}`
                  : `Active enrollments for ${currentYear}`
            }
            onClick={() =>
              setFilter({
                type: 'status',
                value: 'enrolled',
                label: 'Enrolled Campers',
              })
            }
          />
          <MetricCard
            title="Total Waitlisted"
            value={data.total_waitlisted ?? '—'}
            compareValue={waitlistComparable ? vsCompare(compData?.total_waitlisted) : undefined}
            compareYear={compareYear ?? undefined}
            sentiment="muted"
            subtitle="On waitlist"
            onClick={() =>
              // The Waitlist page's Total list: waitlist columns, Enrolled In (decision 43)
              setFilter({
                type: 'waitlist_total',
                value: 'all',
                label: 'Total Waitlisted',
              })
            }
          />
          <MetricCard
            title="Total Cancelled"
            note={1}
            value={data.total_cancelled}
            compareValue={vsCompare(compData?.total_cancelled)}
            compareYear={compareYear ?? undefined}
            sentiment="inverse"
            subtitle="Cancellations"
            onClick={() =>
              // The Cancellations page's Total list (decision 43), scoped to the status this card
              // counts: Cancelled only, where the page also counts withdrawn and dismissed
              setFilter({
                type: 'cancellation_total',
                value: 'all',
                label: 'Total Cancelled',
                statusOverride: ['cancelled'],
              })
            }
          />
          <MetricCard
            title="New Campers"
            value={data.new_vs_returning.new_count}
            compareValue={vsCompare(compData?.new_vs_returning.new_count)}
            compareYear={compareYear ?? undefined}
            sentiment="neutral"
            subtitle={`${formatPercent(data.new_vs_returning.new_percentage)} of enrolled`}
            onClick={() =>
              setFilter({
                type: 'returning_status',
                value: 'new',
                label: 'New Campers',
              })
            }
          />
          <MetricCard
            title="Returning Campers"
            value={data.new_vs_returning.returning_count}
            compareValue={vsCompare(compData?.new_vs_returning.returning_count)}
            compareYear={compareYear ?? undefined}
            subtitle={`${formatPercent(data.new_vs_returning.returning_percentage)} of enrolled`}
            onClick={() =>
              setFilter({
                type: 'returning_status',
                value: 'returning',
                label: 'Returning Campers',
              })
            }
          />
        </div>

        {/* Charts Row 1: Gender + Gender by Grade */}
        <div className="space-y-6" data-tour="reg-overview-demographics">
          {compareYear !== null && compData ? (
            <>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <BreakdownChart
                  title={`${currentYear} Gender`}
                  data={genderChartData}
                  breakdownType="gender"
                  onSegmentClick={setFilter}
                  colorMap={GENDER_DISPLAY_COLORS}
                  sideTable="Gender"
                  footer={pieFallbackLine(data.gender_fallback_count)}
                />
                <BreakdownChart
                  title={`${compareYear} Gender`}
                  data={transformGenderData(compData.by_gender)}
                  colorMap={GENDER_DISPLAY_COLORS}
                  sideTable="Gender"
                  footer={pieFallbackLine(compData.gender_fallback_count)}
                />
              </div>
              <ComparisonSummaryTable
                title="Gender Comparison"
                primaryYear={currentYear}
                compareYear={compareYear}
                primaryData={genderChartData}
                compareData={transformGenderData(compData.by_gender)}
                categoryLabel="Gender"
                colorMap={GENDER_DISPLAY_COLORS}
                footer={
                  // The note can be there for Another identity alone; this line only counts who fell back
                  genderNoteN !== undefined &&
                  fallbackSeasons.some((s) => s.count > 0) && (
                    <GenderFallbackPairLine n={genderNoteN} seasons={fallbackSeasons} />
                  )
                }
              />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <VerticalStackedBarChart
                  key={`gender-grade-${selectedSessionCmId ?? 'all'}`}
                  title={`${currentYear} Gender by Grade`}
                  data={gradeRows}
                  segments={genderGroupSegments(gradeRows)}
                  titleNote={genderNoteN}
                  footer={pieFallbackLine(data.gender_fallback_count)}
                  height={250}
                  onBarClick={(item) => {
                    const grade = item['grade']
                    const value = grade !== null ? String(grade) : 'null'
                    const label = grade !== null ? `Grade ${String(grade)}` : 'Unknown'
                    setFilter({ type: 'grade', value, label })
                  }}
                />
                <VerticalStackedBarChart
                  title={`${compareYear} Gender by Grade`}
                  data={compGradeRows}
                  segments={genderGroupSegments(compGradeRows)}
                  titleNote={genderNoteN}
                  footer={pieFallbackLine(compData.gender_fallback_count)}
                  height={250}
                />
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <BreakdownChart
                title="Enrollment by Gender"
                data={genderChartData}
                breakdownType="gender"
                onSegmentClick={setFilter}
                colorMap={GENDER_DISPLAY_COLORS}
                sideTable="Gender"
                footer={pieFallbackLine(data.gender_fallback_count)}
              />
              <VerticalStackedBarChart
                key={`gender-grade-${selectedSessionCmId ?? 'all'}`}
                title="Gender by Grade"
                data={gradeRows}
                segments={genderGroupSegments(gradeRows)}
                titleNote={genderNoteN}
                footer={pieFallbackLine(data.gender_fallback_count)}
                height={250}
                onBarClick={(item) => {
                  const grade = item['grade']
                  const value = grade !== null ? String(grade) : 'null'
                  const label = grade !== null ? `Grade ${String(grade)}` : 'Unknown'
                  setFilter({ type: 'grade', value, label })
                }}
              />
            </div>
          )}
        </div>

        {/* Charts Row 2: New vs Returning, Grade and Age; one season's session charts pair up in the same grid */}
        {compareYear !== null && compData ? (
          <>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <BreakdownChart
                title={`${currentYear} New vs Returning`}
                data={newVsReturningData}
                showPercentage
                height={250}
                breakdownType="returning_status"
                onSegmentClick={handleNewVsReturningClick}
              />
              <BreakdownChart
                title={`${compareYear} New vs Returning`}
                data={transformNewVsReturningData(compData.new_vs_returning)}
                showPercentage
                height={250}
              />
            </div>
            <ComparisonSummaryTable
              title="New vs Returning Comparison"
              primaryYear={currentYear}
              compareYear={compareYear}
              primaryData={newVsReturningData}
              compareData={transformNewVsReturningData(compData.new_vs_returning)}
            />
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <HorizontalBarChart
                title={`${currentYear} Grade`}
                data={gradeChartData}
                height={300}
                breakdownType="grade"
                onBarClick={setFilter}
              />
              <HorizontalBarChart
                title={`${compareYear} Grade`}
                data={transformGradeData(compData.by_grade)}
                height={300}
              />
            </div>
            <ComparisonSummaryTable
              title="Grade Comparison"
              primaryYear={currentYear}
              compareYear={compareYear}
              primaryData={gradeChartData}
              compareData={transformGradeData(compData.by_grade)}
            />
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <AgeChart
                title={`${currentYear} Age`}
                data={data.by_age}
                onBarClick={setFilter}
                note={ageNoteN}
              />
              <AgeChart title={`${compareYear} Age`} data={compData.by_age} note={ageNoteN} />
            </div>
            <ComparisonSummaryTable
              title="Age Comparison"
              primaryYear={currentYear}
              compareYear={compareYear}
              primaryData={transformAgeData(data.by_age)}
              compareData={transformAgeData(compData.by_age)}
            />
          </>
        ) : (
          <div className={PAIRED}>
            <BreakdownChart
              title="New vs Returning Campers"
              data={newVsReturningData}
              showPercentage
              height={250}
              breakdownType="returning_status"
              onSegmentClick={handleNewVsReturningClick}
            />
            <HorizontalBarChart
              key={`grade-${selectedSessionCmId ?? 'all'}`}
              title="Enrollment by Grade"
              data={gradeChartData}
              height={300}
              breakdownType="grade"
              onBarClick={setFilter}
            />
            <AgeChart
              note={ageNoteN}
              key={`age-${selectedSessionCmId ?? 'all'}`}
              title="Enrollment by Age"
              data={data.by_age}
              onBarClick={setFilter}
            />
            {!selectedSessionCmId && (
              <>
                <HorizontalBarChart
                  key={`session-${selectedSessionCmId ?? 'all'}`}
                  title="Enrollment by Session"
                  data={sessionChartData}
                  height={300}
                  labelWidth={SESSION_LABEL_WIDTH}
                  breakdownType="session"
                  onBarClick={setFilter}
                  percentageLabel="Capacity"
                />
                {(() => {
                  const result = buildSessionLengthCssData(
                    data.by_session_length_by_session ?? [],
                    sessionDateLookup,
                    sessionTypeLookup,
                    currentYear
                  )
                  if (!result) return null
                  return (
                    <VerticalStackedBarChart
                      data={result.chartData}
                      segments={result.segments}
                      title="Enrollment by Session Length"
                      showTotalLabel
                      rotateLabels={result.chartData.length > 3}
                      footer={lengthBarFooter(result.chartData, data.total_enrolled)}
                      height={300}
                      onBarClick={(item) =>
                        setFilter({
                          type: 'session_length',
                          value: String(item['name'] ?? ''),
                          label: `${String(item['name'] ?? '')} Sessions`,
                        })
                      }
                    />
                  )
                })()}
                {genderByLengthData.length > 0 && (
                  <VerticalStackedBarChart
                    key={`gender-session-length-${selectedSessionCmId ?? 'all'}`}
                    title="Gender by Session Length"
                    data={genderByLengthData}
                    segments={genderGroupSegments(genderByLengthData)}
                    footer={
                      <>
                        {lengthScopeLine}
                        {groupLine(data.by_gender_by_session_length)}
                        {fallbackLine(data.gender_fallback_count)}
                      </>
                    }
                    showTotalLabel
                    height={300}
                    onBarClick={(item) =>
                      setFilter({
                        type: 'session_length',
                        value: String(item['name'] ?? ''),
                        label: `${String(item['name'] ?? '')} Sessions`,
                      })
                    }
                  />
                )}
              </>
            )}
          </div>
        )}

        {/* Charts Row 3, comparing: Session + Session Length (hidden when single session selected) */}
        {!selectedSessionCmId && compareYear !== null && compData && lineages.data && (
          <>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <HorizontalBarChart
                title={`${currentYear} Session`}
                data={sessionChartData}
                height={300}
                labelWidth={SESSION_LABEL_WIDTH}
                breakdownType="session"
                onBarClick={setFilter}
                percentageLabel="Capacity"
              />
              <HorizontalBarChart
                title={`${compareYear} Session`}
                data={transformSessionData(
                  compData.by_session,
                  compareYear ?? currentYear - 1,
                  sessionDateLookup,
                  sessionTypeLookup
                )}
                height={300}
                labelWidth={SESSION_LABEL_WIDTH}
                percentageLabel="Capacity"
              />
            </div>
            {pairsUnreadLine}
            <ComparisonSummaryTable
              title="Session Enrollment Comparison"
              sortable
              primaryYear={currentYear}
              compareYear={compareYear}
              primaryData={sessionTable?.primaryData ?? []}
              compareData={sessionTable?.compareData ?? []}
              matchKey="pairKey"
              categoryLabel="Session"
            />
            {lengthTable && (
              <ComparisonSummaryTable
                title="Length Enrollment Comparison"
                sortable
                primaryYear={currentYear}
                compareYear={compareYear}
                primaryData={lengthTable.primaryData}
                compareData={lengthTable.compareData}
                categoryLabel="Length"
                unmatchedWords={{ primaryOnly: 'no match', compareOnly: 'not run' }}
                totalLabel={lengthTable.label}
                footer={
                  lengthTable.notes.length > 0 && (
                    <div className="text-muted-foreground space-y-1 text-xs">
                      {lengthTable.notes.map((n) => (
                        <p key={n.key}>{n.text}</p>
                      ))}
                    </div>
                  )
                }
              />
            )}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {(() => {
                const result = buildSessionLengthCssData(
                  data.by_session_length_by_session ?? [],
                  sessionDateLookup,
                  sessionTypeLookup,
                  currentYear
                )
                if (!result) return null
                return (
                  <VerticalStackedBarChart
                    data={result.chartData}
                    segments={result.segments}
                    title={`${currentYear} Session Length`}
                    showTotalLabel
                    rotateLabels={result.chartData.length > 3}
                    footer={lengthBarFooter(result.chartData, data.total_enrolled)}
                    height={300}
                    onBarClick={(item) =>
                      setFilter({
                        type: 'session_length',
                        value: String(item['name'] ?? ''),
                        label: `${String(item['name'] ?? '')} Sessions`,
                      })
                    }
                  />
                )
              })()}
              {(() => {
                const result = buildSessionLengthCssData(
                  compData.by_session_length_by_session ?? [],
                  sessionDateLookup,
                  sessionTypeLookup,
                  compareYear
                )
                if (!result) return null
                return (
                  <VerticalStackedBarChart
                    data={result.chartData}
                    segments={result.segments}
                    title={`${compareYear} Session Length`}
                    showTotalLabel
                    rotateLabels={result.chartData.length > 3}
                    footer={lengthBarFooter(result.chartData, compData.total_enrolled)}
                    height={300}
                  />
                )
              })()}
            </div>
            <div className="grid grid-cols-1 gap-6 empty:hidden lg:grid-cols-2">
              {genderByLengthData.length > 0 && (
                <VerticalStackedBarChart
                  title={`${currentYear} Gender by Session Length`}
                  data={genderByLengthData}
                  segments={genderGroupSegments(genderByLengthData)}
                  footer={
                    <>
                      {lengthScopeLine}
                      {groupLine(data.by_gender_by_session_length)}
                      {fallbackLine(data.gender_fallback_count)}
                    </>
                  }
                  showTotalLabel
                  height={300}
                  onBarClick={(item) =>
                    setFilter({
                      type: 'session_length',
                      value: String(item['name'] ?? ''),
                      label: `${String(item['name'] ?? '')} Sessions`,
                    })
                  }
                />
              )}
              {compGenderByLengthData.length > 0 && (
                <VerticalStackedBarChart
                  title={`${compareYear} Gender by Session Length`}
                  data={compGenderByLengthData}
                  segments={genderGroupSegments(compGenderByLengthData)}
                  footer={
                    <>
                      {lengthScopeLine}
                      {groupLine(compData.by_gender_by_session_length)}
                      {fallbackLine(compData.gender_fallback_count)}
                    </>
                  }
                  showTotalLabel
                  height={300}
                />
              )}
            </div>
          </>
        )}

        {/* Charts Row 4: Years at Camp + First Summer Year */}
        {compareYear !== null && compData ? (
          <>
            <div className="grid grid-cols-1 gap-6 empty:hidden lg:grid-cols-2">
              <HorizontalBarChart
                title={`${currentYear} ${summerYearsData.length > 0 ? 'Summers at Camp' : 'Years at Camp'}`}
                data={yearsChartData}
                height={300}
                breakdownType="years_at_camp"
                onBarClick={setFilter}
                footer={
                  <AverageSummersLine average={data.average_summers_at_camp} note={tenureNoteN} />
                }
              />
              <HorizontalBarChart
                title={`${compareYear} ${(compData.by_summer_years?.length ?? 0) > 0 ? 'Summers at Camp' : 'Years at Camp'}`}
                data={
                  (compData.by_summer_years?.length ?? 0) > 0
                    ? transformSummerYearsData(compData.by_summer_years ?? [])
                    : compData.by_years_at_camp.map((y) => ({
                        name: y.years === 1 ? '1 year' : `${y.years} years`,
                        value: y.count,
                        percentage: y.percentage,
                      }))
                }
                height={300}
                footer={
                  <AverageSummersLine
                    average={compData.average_summers_at_camp}
                    note={tenureNoteN}
                  />
                }
              />
            </div>
            <ComparisonSummaryTable
              title="Summers at Camp Comparison"
              primaryYear={currentYear}
              compareYear={compareYear}
              primaryData={yearsChartData}
              compareData={
                (compData.by_summer_years?.length ?? 0) > 0
                  ? transformSummerYearsData(compData.by_summer_years ?? [])
                  : compData.by_years_at_camp.map((y) => ({
                      name: y.years === 1 ? '1 year' : `${y.years} years`,
                      value: y.count,
                      percentage: y.percentage,
                    }))
              }
            />
            {firstSummerYearData.length > 0 && (
              <>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <HorizontalBarChart
                    title={`${currentYear} First Summer Year`}
                    data={firstSummerYearData}
                    height={300}
                    breakdownType="first_summer_year"
                    onBarClick={handleFirstSummerYearClick}
                  />
                  <HorizontalBarChart
                    title={`${compareYear} First Summer Year`}
                    data={transformFirstSummerYearData(compData.by_first_summer_year)}
                    height={300}
                  />
                </div>
                <ComparisonSummaryTable
                  title="First Summer Year Comparison"
                  primaryYear={currentYear}
                  compareYear={compareYear}
                  primaryData={firstSummerYearData}
                  compareData={transformFirstSummerYearData(compData.by_first_summer_year)}
                />
              </>
            )}
          </>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <HorizontalBarChart
              key={`years-${selectedSessionCmId ?? 'all'}`}
              title={
                summerYearsData.length > 0
                  ? 'Enrollment by Summers at Camp'
                  : 'Enrollment by Years at Camp'
              }
              data={yearsChartData}
              height={300}
              breakdownType="years_at_camp"
              onBarClick={setFilter}
              footer={
                <AverageSummersLine average={data.average_summers_at_camp} note={tenureNoteN} />
              }
            />
            {firstSummerYearData.length > 0 && (
              <HorizontalBarChart
                key={`first-year-${selectedSessionCmId ?? 'all'}`}
                title="Enrollment by First Summer Year"
                data={firstSummerYearData}
                height={300}
                breakdownType="first_summer_year"
                onBarClick={handleFirstSummerYearClick}
              />
            )}
          </div>
        )}

        {pairsUnreadLine}

        {/* Session Details Table */}
        <Card className="overflow-hidden" tour="reg-overview-session-table">
          <SessionDetailsTable
            current={[...sortedBySession, ...atZero.current]}
            prior={priorSessions}
            isComparing={isComparing}
            currentYear={currentYear}
            compareYear={compareYear}
            lineages={lineages.data}
            pairs={samePairs?.pairs}
            pairsUnread={pairsUnread}
            run={sessionsRun}
            picked={
              selectedSessionCmId !== null && compData
                ? { enrolled: data.total_enrolled, prior: compData.total_enrolled }
                : undefined
            }
          />
        </Card>

        <DefinitionNotes notes={[...pageNotes, ...(compareBasis?.notes ?? [])]} />

        {/* Drill-down Modal */}
        {drilldownModal}
      </WaitingScope>
    </Busy>
  )
  return (
    <FileNotes
      value={[...notComparedInFiles(notComparedLine), ...(pairsUnread ? [pairsUnreadWords] : [])]}
    >
      {page}
    </FileNotes>
  )
}
