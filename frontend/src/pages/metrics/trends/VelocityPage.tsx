/**
 * VelocityPage - when applications come in, week by week, against earlier seasons.
 *
 * Two views, two questions (owner, 2026-12-22): Applications (everyone who applied, each camper once, on the day they
 * applied) and Enrolled (the camper-sessions enrolled on each day, as Session fill and Forecast count them). Every
 * figure on the page reads the view that is open, and neither count is ever taken from the other. The chart draws
 * either one as a running total or week by week (Weekly Delta).
 *
 * Shows:
 * - Cumulative line chart (current year + optional prior year overlays)
 * - Optional gender split (boys/girls lines instead of combined)
 * - Brush zoom/scrub for inspecting specific time periods
 * - Week-range dropdown selectors synced with brush
 * - Vertical phase markers for priority/early/open registration dates
 * - Color-coded phase marker legend below chart title
 * - Summary comparison cards (current vs prior year + cancellations)
 * - Per-session breakdown table with prior-year comparison columns
 * - Week-over-week delta table with prior-year columns
 */

import { formatDateLook } from '../../../kit/dateFormats'
import { StatTile } from '../../../kit/Tiles'
import { ChartFrame } from '../../../kit/ChartFrame'
import { csvFilename } from '../../../components/metrics/exportFilename'
import { formatCount, formatSignedCount } from '../../../utils/numberFormat'
import { Fragment, useMemo, useState } from 'react'
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
  ReferenceArea,
  Brush,
} from 'recharts'
import { useVelocity } from '../../../hooks/useVelocity'
import { useChartZoom } from '../../../hooks/useChartZoom'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useVelocityControls } from '../../../hooks/useVelocityControls'
import { useVelocityChartData } from '../../../hooks/useVelocityChartData'
import type { SessionColumnDef, DeltaColumnDef, VelocityCount } from '../../../components/velocity'
import {
  VelocityControls,
  SessionBreakdownTable,
  WeeklyDeltaTable,
  countOf,
  priorSessionCount,
  vsPriorSamePoint,
  priorSameWeek,
  todayWeekNumber,
  buildLegendLabels,
} from '../../../components/velocity'
import type {
  PriorYearSessionSummary,
  VelocityCurve,
  WeeklyDataPoint,
} from '../../../types/velocity'
import { DefinitionNotes, DefRef } from '../../../kit/DefinitionNotes'
import { PHASE_COLORS } from './phaseColors'
import {
  CHART_BORDER,
  CHART_GRID,
  CHART_HUE,
  CHART_INK,
  CHART_PRIMARY,
  PRIOR_YEAR_FALLBACK,
  PRIOR_YEAR_PALETTE,
} from '../../../kit/charts/chartLook'
import { KeyRow, KeySwatch } from '../../../kit/Legend'
import type { DefinitionNote } from '../../../kit/DefinitionNotes'
import { formatDateShort, priorYearDailyDateLabel } from '../../../utils/chartFormatters'
import PartialWeekDot from './PartialWeekDot'
import {
  cancelledShade,
  sessionGenderCount,
  velocityFallbackSeasons,
  velocityGenderSeries,
} from '../../../components/velocity/velocityGenderSeries'
import { VelocityGenderNotes } from '../../../components/velocity/VelocityGenderNotes'
import { VelocityPaceCard } from '../../../components/velocity/VelocityPaceCard'
import { useVelocityPace } from '../../../components/velocity/useVelocityPace'
import { AddedInLine } from '../../../components/metrics/AddedInLine'
import { ComparedWithLine } from '../../../components/velocity/ComparedWithLine'
import { addedInRows, breakdownOf } from '../../../components/velocity/addedIn'
import type { PriorAt } from '../../../components/velocity/addedIn'
import { lengthExport, lengthTotal } from '../../../components/velocity/lengthTotal'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { genderNote } from '../../../components/metrics/genderNotes'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { Chip } from '../../../kit/Chip'
import { DELTA_INK, deltaInk } from '../../../utils/deltaTokens'
import { changeArrow } from '../../../utils/retentionCompare'
import { samePointUnavailableLine } from '../../../utils/samePointUnavailable'
import { SwitchButton, SWITCH_WELL } from '../../../kit/SwitchButton'
import { ChartTooltipCard } from '../../../kit/charts/ChartTooltipCard'
import { LoadingBlock, StateLine } from '../../../kit/States'
import { NativeSelect } from '../../../kit/NativeSelect'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Card } from '../../../kit/CardSurface'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

type VelocityChart = 'total' | 'weekly'

const CHART_LABELS: Record<VelocityChart, string> = {
  total: 'Running total',
  weekly: 'Weekly Delta',
}

const COUNTS: Record<
  VelocityCount,
  { label: string; unit: string; weekly: string; note: DefinitionNote }
> = {
  applications: {
    label: 'Applications',
    unit: 'campers',
    weekly: 'New applications',
    note: {
      n: 1,
      text: "Applications: everyone who applied, each camper once, from the day the family sent the application in. Campers who are waitlisted, not approved yet or since cancelled all count. An unfinished registration doesn't. In By Session a camper counts once in each session they applied to, so the rows can add up to more than the total.",
    },
  },
  enrolled: {
    label: 'Enrolled',
    unit: 'camper-sessions',
    weekly: 'Weekly change',
    note: {
      n: 2,
      text: 'Enrolled: camper-sessions with a confirmed spot, from the day the office enrolled them until the day they cancelled, as Session fill and Forecast count them. A camper in two sessions counts twice. Waitlisted campers and campers not approved yet are not in it. Cancelled counts the spots given up, as the Cancellations page does.',
    },
  },
}

function deltaColorClass(value: number | null): string {
  return deltaInk(value ?? 0, 'up-good')
}

/** Compute the calendar date for a prior year at a given week offset from its season start. */
function priorYearDateLabel(
  seasonStarts: Record<number, string> | undefined,
  year: number,
  weekNum: number
): string | null {
  const seasonStart = seasonStarts?.[year]
  if (!seasonStart) return null
  const d = new Date(seasonStart + 'T00:00:00')
  d.setDate(d.getDate() + (weekNum - 1) * 7)
  return formatDateLook(d, 'usMonthDay')
}

export default function VelocityPage() {
  const { selectedSessionCmId, sessionTypesParam, sessions, durationParam } = useMetricsSession()
  const { currentYear, availableYears } = useCurrentYear()
  const controls = useVelocityControls(availableYears, currentYear)
  const [count, setCount] = useState<VelocityCount>('applications')
  const [chart, setChart] = useState<VelocityChart>('total')
  const enrolledView = count === 'enrolled'
  const { label: countLabel, unit, note: countNote } = COUNTS[count]

  const { data, isLoading, error, refetch, isPlaceholderData } = useVelocity(currentYear, {
    sessionCmId: selectedSessionCmId,
    compareYears: controls.selectedPriorYears,
    sessionTypes: sessionTypesParam,
    splitByGender: controls.splitByGender,
    genderBasis: controls.genderBasis,
    duration: durationParam,
  })

  const chartData = useVelocityChartData(data, sessions, {
    metric: 'enrollment',
    splitByGender: controls.splitByGender,
    selectedPriorYears: controls.selectedPriorYears,
  })
  const { phaseLines, comparisonYear } = chartData
  // Separate zoom state per chart to avoid cross-contamination (#510)
  // A zoom belongs to one season's weeks: it clears when either changes (while a new season loads, the page
  // still holds the last one's rows, so both years count), and stays when the split by gender redraws them.
  const zoomKey = `${currentYear}:${data?.year ?? ''}:${chartData.weeklyChartData.length}`
  const weeklyZoom = useChartZoom(chartData.weeklyChartData.length, zoomKey)
  const dailyZoom = useChartZoom(chartData.dailyChartData.length, zoomKey)

  // #3207 PR 12: the pace card reads the By Session table's own rows and prior lookup
  const pace = useVelocityPace(
    data,
    chartData.sortedBySession,
    chartData.priorSessionMap,
    comparisonYear,
    sessions,
    durationParam,
    count
  )
  // MG-8: dates that can't be used are no comparison, said in one line where the pace card would be
  const paceUnavailableLine = samePointUnavailableLine(currentYear, data)

  // Map week_number -> its PhaseMarkers for table badge lookup (page-specific): two can open in one week
  const phaseByWeek = useMemo(() => {
    const map = new Map<number, typeof phaseLines>()
    for (const phase of phaseLines) {
      map.set(phase.weekNumber, [...(map.get(phase.weekNumber) ?? []), phase])
    }
    return map
  }, [phaseLines])

  // Summary card values
  const summaryCards = useMemo(() => {
    if (!data) return null
    const currentWeekly = data.combined.weekly
    if (!currentWeekly.length) return null

    const currentLatest = currentWeekly.at(-1)
    if (!currentLatest) return null
    const currentMaxWeek = currentLatest.week_number
    const current = countOf(currentLatest, count)

    // One comparison year for every card (#3209). The backend omits a prior year that has no
    // matching session; the label still names the most recent year the user ticked, and the
    // values stay '—'.
    const priorYear: number | null =
      comparisonYear ??
      (controls.selectedPriorYears.length ? Math.max(...controls.selectedPriorYears) : null)
    const py = data.prior_years.find((p) => p.year === comparisonYear)
    // Same registration day as the current year's latest point, not the whole prior week
    const priorAtWeek =
      (count === 'enrolled' ? py?.at_current_point : py?.applications_at_current_point) ?? null
    const priorLatest = py?.weekly.at(-1)
    const priorFinal = priorLatest ? countOf(priorLatest, count) : null

    const delta = vsPriorSamePoint(current, priorAtWeek)

    const cancelledToDate = data.cancelled_to_date
    const priorCancelled = data.prior_year_cancelled_to_date.find((c) => c.year === priorYear)

    return {
      current,
      currentWeekNumber: currentMaxWeek,
      priorAtWeek,
      priorFinal,
      priorYear,
      delta,
      cancelledToDate,
      priorCancelledAtWeek: priorCancelled?.cancelled_at_current_week ?? null,
      priorCancelledFinal: priorCancelled?.cancelled_final ?? null,
    }
  }, [data, comparisonYear, controls.selectedPriorYears, count])

  if (isLoading) {
    return <LoadingBlock variant="page">Loading velocity data...</LoadingBlock>
  }

  if (error) {
    return <LoadError label="velocity" error={error} onRetry={() => void refetch()} />
  }

  if (!data || data.combined.weekly.length === 0) {
    return (
      <StateLine tone="muted" as="div" className="flex items-center justify-center py-12">
        No velocity data available. Nobody has applied yet, or this season has no registration date.
      </StateLine>
    )
  }

  // Build gender breakdown lookup for session table
  const genderBreakdownMap = new Map(data.session_gender_breakdown.map((b) => [b.session_cm_id, b]))
  // #2898 answer #78: Boys / Girls on the Gender field, one line and column per identity group on identity,
  // as the response was built (never ahead of it while a new basis loads).
  const genderSeries = velocityGenderSeries(data)
  const genderBasis = data.gender_basis ?? 'field'
  const fallbackSeasons = velocityFallbackSeasons(data)

  const hasPriorYear = controls.selectedPriorYears.length > 0
  // Headers name the comparison year (#3209 row 20)
  const priorLabel = summaryCards?.priorYear != null ? String(summaryCards.priorYear) : null
  const todayDayOffset = data.today_day_offset ?? null
  const todayLine = (x: number) => (
    <ReferenceLine
      x={x}
      stroke={CHART_INK}
      strokeOpacity={0.7}
      label={{
        value: 'TODAY',
        position: 'top',
        fill: CHART_INK,
        fontSize: 10,
      }}
    />
  )

  // Legend totals for the combined lines, in the view's count
  const latestWeek = data.combined.weekly.at(-1)
  const legendLabels = buildLegendLabels({
    currentYear,
    currentValue: latestWeek && countOf(latestWeek, count),
    currentWeekNumber: latestWeek?.week_number,
    isLive: todayDayOffset != null,
    priors: data.prior_years.map((py) => {
      const last = py.weekly.at(-1)
      return { year: py.year, final: last && countOf(last, count) }
    }),
  })

  // Ruling 58: on gender identity, campers with no answer count by the Gender field; say how many (never at 0).
  const genderNoteN =
    controls.splitByGender &&
    genderBasis === 'identity' &&
    fallbackSeasons.some((season) => season.count > 0)
      ? COUNTS.enrolled.note.n + 1
      : undefined
  // One session picked has no table to compare it in; a length has a total to show whatever its sessions hold
  const showBySession = Boolean(durationParam) || chartData.sortedBySession.length > 1
  const seasonOver = data.prior_basis === 'final'
  const applicationsNote: DefinitionNote = {
    ...COUNTS.applications.note,
    text: `${COUNTS.applications.note.text} Enrolled there is ${
      seasonOver
        ? 'who had a place in that session at the end of the season'
        : 'who has a place in that session today'
    }.`,
  }
  const pageNotes: readonly DefinitionNote[] = [
    showBySession && !enrolledView ? applicationsNote : COUNTS.applications.note,
    COUNTS.enrolled.note,
    ...(genderNoteN !== undefined ? [genderNote(genderNoteN, fallbackSeasons)] : []),
  ]

  const resetZoom = () => {
    weeklyZoom.resetZoom()
    dailyZoom.resetZoom()
  }
  // What the page counts, then how the chart draws it (passed as extraControls to VelocityControls)
  const viewSwitches = (
    <>
      <div className={SWITCH_WELL.joined}>
        {(['applications', 'enrolled'] as const).map((option) => (
          <SwitchButton
            key={option}
            look="joined"
            on={count === option}
            data-tour={`velocity-count-${option}`}
            onClick={() => {
              setCount(option)
              resetZoom()
            }}
          >
            {COUNTS[option].label}
          </SwitchButton>
        ))}
      </div>
      <div className={SWITCH_WELL.joined}>
        {(['total', 'weekly'] as const).map((option) => (
          <SwitchButton
            key={option}
            look="joined"
            on={chart === option}
            data-tour={`velocity-chart-${option}`}
            onClick={() => {
              setChart(option)
              resetZoom()
            }}
          >
            {CHART_LABELS[option]}
          </SwitchButton>
        ))}
      </div>
    </>
  )

  const sessionNow = (session: VelocityCurve) => {
    const latest = session.weekly.at(-1)
    return latest && countOf(latest, count)
  }
  const sessionPrior = (prior: PriorYearSessionSummary | undefined, at: PriorAt = 'same_point') =>
    prior ? priorSessionCount(prior, count, at) : null
  const priorFigure = (prior: PriorYearSessionSummary | undefined, at: PriorAt) => (
    <span className="text-muted-foreground">
      <FoldedFigure
        parts={breakdownOf(prior, count, at)}
        year={currentYear}
        priorYear={prior?.year ?? currentYear - 1}
      >
        {formatCount(sessionPrior(prior, at))}
      </FoldedFigure>
    </span>
  )
  const sessionEnrolled = (session: VelocityCurve) => session.weekly.at(-1)?.enrolled ?? 0

  // A session compares with its match and what ran inside it; a length compares as one total (owner, 2026-12-22)
  const comparesSessions = hasPriorYear && !durationParam
  const lineAt: PriorAt = seasonOver ? 'final' : 'same_point'
  const addedIn =
    comparesSessions && comparisonYear != null
      ? addedInRows(
          chartData.sortedBySession.length > 0 || selectedSessionCmId == null
            ? chartData.sortedBySession
            : // Picked, and nobody has applied to it yet: no row of its own, but last year's figures are on the cards
              sessions
                .filter((s) => chartData.priorSessionMap.has(s.cm_id))
                .map((s) => ({ session_cm_id: s.cm_id, session_name: s.name })),
          chartData.priorSessionMap,
          count,
          lineAt
        )
      : []
  const latestCombined = data.combined.weekly.at(-1)

  // The length's own total: each camper applied once, so its sessions can add up to more
  const totalOf = (point: WeeklyDataPoint | undefined, of: VelocityCount) =>
    durationParam && point
      ? { total: { cell: formatCount(countOf(point, of)), value: countOf(point, of) } }
      : {}

  // Column definitions for session breakdown table
  const sessionColumns: SessionColumnDef[] = [
    {
      header: 'Session',
      value: (session) => session.session_name ?? `Session ${String(session.session_cm_id)}`,
      accessor: (session) => session.session_name ?? `Session ${session.session_cm_id}`,
      className: 'text-left',
      ...(durationParam && summaryCards
        ? lengthTotal(durationParam, summaryCards, deltaColorClass(summaryCards.delta))
        : {}),
    },
    ...(controls.splitByGender
      ? genderSeries.map(
          (series) =>
            ({
              header: series.label,
              value: (session) =>
                sessionGenderCount(
                  session.session_cm_id ? genderBreakdownMap.get(session.session_cm_id) : undefined,
                  series,
                  count
                ) ?? null,
              accessor: (session) => (
                <span style={{ color: series.color }}>
                  {formatCount(
                    sessionGenderCount(
                      session.session_cm_id
                        ? genderBreakdownMap.get(session.session_cm_id)
                        : undefined,
                      series,
                      count
                    )
                  )}
                </span>
              ),
              className: 'text-right',
              ...totalOf(
                data.by_gender.find((curve) => curve.gender === series.gender)?.weekly.at(-1),
                count
              ),
            }) satisfies SessionColumnDef
        )
      : []),
    {
      header: controls.splitByGender ? 'Total' : countLabel,
      value: (session) => sessionNow(session) ?? 0,
      accessor: (session) => formatCount(sessionNow(session) ?? 0),
      className: 'text-right',
      ...totalOf(latestCombined, count),
    },
    ...(comparesSessions
      ? [
          {
            header: `${priorLabel ?? 'Prior Yr'}${summaryCards ? ` (Wk ${summaryCards.currentWeekNumber})` : ''}`,
            value: (_session, priorSession) => sessionPrior(priorSession),
            accessor: (_session, priorSession) => priorFigure(priorSession, 'same_point'),
            className: 'text-right',
          } satisfies SessionColumnDef,
          {
            header: `${priorLabel ?? 'Prior Yr'} Final`,
            value: (_session, priorSession) => sessionPrior(priorSession, 'final'),
            accessor: (_session, priorSession) => priorFigure(priorSession, 'final'),
            className: 'text-right',
          } satisfies SessionColumnDef,
          {
            header: priorLabel ? `vs ${priorLabel}` : 'vs Prior',
            value: (session, priorSession) =>
              vsPriorSamePoint(sessionNow(session), sessionPrior(priorSession)),
            accessor: (session, priorSession) => {
              // A session the comparison year has no match for is new, not missing data
              if (!priorSession && comparisonYear != null) {
                return (
                  <Chip
                    shape="full-2x0.5-xs-m"
                    tone="muted.muted-foreground.nodark"
                    className="ml-1.5"
                  >
                    new
                  </Chip>
                )
              }
              // Same point last year, not last year's final (#3209 row 19)
              const vsPrior = vsPriorSamePoint(sessionNow(session), sessionPrior(priorSession))
              return (
                <span className={deltaColorClass(vsPrior)}>
                  {vsPrior != null ? formatSignedCount(vsPrior) : '—'}
                </span>
              )
            },
            className: 'text-right',
          } satisfies SessionColumnDef,
        ]
      : []),
    ...(durationParam && hasPriorYear && summaryCards ? lengthExport(summaryCards) : []),
    // After the comparison, which is of applications
    ...(enrolledView
      ? []
      : [
          {
            header: COUNTS.enrolled.label,
            value: sessionEnrolled,
            accessor: (session) => formatCount(sessionEnrolled(session)),
            className: 'text-right',
            ...totalOf(latestCombined, 'enrolled'),
          } satisfies SessionColumnDef,
        ]),
    {
      header: 'Weeks Tracked',
      value: (session) => session.weekly.length,
      accessor: (session) => <span className="text-muted-foreground">{session.weekly.length}</span>,
      className: 'text-right',
    },
  ]

  // Column definitions for weekly delta table. The prior year's figure is the same week's; the latest week, which
  // may still be running, reads the same registration day as the cards.
  const { priorWeekMap } = chartData
  const priorOf = (week: WeeklyDataPoint) =>
    priorWeekMap &&
    priorSameWeek(week, data.combined.weekly, priorWeekMap, summaryCards?.priorAtWeek, count)
  const vsPriorOf = (week: WeeklyDataPoint) => vsPriorSamePoint(countOf(week, count), priorOf(week))
  // Nothing comes off applications: only an enrolled camper-session can be cancelled
  const newInWeek = (week: WeeklyDataPoint) =>
    enrolledView ? week.weekly_enrolled : week.weekly_new
  const totalKey = enrolledView ? 'enrolled' : 'gross_enrolled'
  const newKey = enrolledView ? 'weekly_enrolled' : 'weekly_new'
  const deltaColumns: DeltaColumnDef[] = [
    {
      header: 'New',
      value: newInWeek,
      accessor: (week) => (
        <span className={DELTA_INK.good}>{formatSignedCount(newInWeek(week))}</span>
      ),
      className: 'text-right',
    },
    ...(enrolledView
      ? [
          {
            header: 'Cancelled',
            value: (week) => week.weekly_cancelled,
            accessor: (week) => (
              <span className="text-red-600 dark:text-red-400">
                {formatCount(week.weekly_cancelled)}
              </span>
            ),
            className: 'text-right',
          } satisfies DeltaColumnDef,
          {
            header: 'Net Change',
            value: (week) => week.delta,
            accessor: (week) => (
              <span className={deltaColorClass(week.delta)}>{formatSignedCount(week.delta)}</span>
            ),
            className: 'text-right',
          } satisfies DeltaColumnDef,
        ]
      : []),
    {
      header: countLabel,
      value: (week) => countOf(week, count),
      accessor: (week) => (
        <span className="text-foreground">{formatCount(countOf(week, count))}</span>
      ),
      className: 'text-right',
    },
    ...(hasPriorYear && priorWeekMap
      ? [
          {
            header: `${priorLabel ?? 'Prior year'} ${count}, same week`,
            value: priorOf,
            accessor: (week: WeeklyDataPoint) => (
              <span className="text-muted-foreground">{formatCount(priorOf(week))}</span>
            ),
            className: 'text-right',
          } satisfies DeltaColumnDef,
          {
            header: `vs ${priorLabel ?? 'prior year'}`,
            value: (week: WeeklyDataPoint) => vsPriorOf(week),
            accessor: (week: WeeklyDataPoint) => {
              const vsPrior = vsPriorOf(week)
              if (vsPrior === null) return '—'
              return (
                <span className={`whitespace-nowrap ${deltaColorClass(vsPrior)}`}>
                  {changeArrow(vsPrior)}
                  {formatSignedCount(vsPrior)}
                </span>
              )
            },
            className: 'text-right',
          } satisfies DeltaColumnDef,
        ]
      : []),
  ]

  return (
    <Busy busy={isPlaceholderData} what={String(currentYear)}>
      <div className="space-y-6">
        {/* Controls */}
        <div data-tour="velocity-controls" data-app-chrome>
          <VelocityControls
            priorYearOptions={controls.priorYearOptions}
            selectedPriorYears={controls.selectedPriorYears}
            splitByGender={controls.splitByGender}
            onTogglePriorYear={controls.togglePriorYear}
            onToggleGender={controls.handleGenderToggle}
            genderBasis={controls.genderBasis}
            onGenderBasisChange={controls.setGenderBasis}
            extraControls={viewSwitches}
          />
        </div>

        {/* Summary Comparison Cards */}
        {summaryCards && hasPriorYear && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            <StatTile
              variant="compact"
              label={
                <>
                  {countLabel} ({currentYear}, Wk {summaryCards.currentWeekNumber})
                  <DefRef n={countNote.n} />
                </>
              }
              value={formatCount(summaryCards.current)}
              sub={unit}
            />
            <StatTile
              variant="compact"
              label={
                <>
                  {summaryCards.priorYear} at Wk {summaryCards.currentWeekNumber}
                </>
              }
              value={formatCount(summaryCards.priorAtWeek)}
            />
            <StatTile
              variant="compact"
              label={<>vs {summaryCards.priorYear}</>}
              valueInk={deltaColorClass(summaryCards.delta)}
              value={summaryCards.delta != null ? formatSignedCount(summaryCards.delta) : '—'}
            />
            <StatTile
              variant="compact"
              label={<>{summaryCards.priorYear} Final</>}
              value={formatCount(summaryCards.priorFinal)}
            />
            <StatTile
              variant="compact"
              label={
                <>
                  Cancelled to Date
                  <DefRef n={COUNTS.enrolled.note.n} />
                </>
              }
              value={formatCount(summaryCards.cancelledToDate)}
              sub={COUNTS.enrolled.unit}
            />
            <StatTile
              variant="compact"
              label={
                <>
                  {summaryCards.priorYear} Cancelled at Wk {summaryCards.currentWeekNumber}
                </>
              }
              value={formatCount(summaryCards.priorCancelledAtWeek)}
            />
          </div>
        )}

        {comparisonYear != null && !showBySession && (
          <AddedInLine rows={addedIn} year={currentYear} priorYear={comparisonYear} className="" />
        )}

        <DefinitionNotes notes={pageNotes} />

        {/* Velocity Chart */}
        <ChartFrame
          body="block"
          head="tight"
          tour="velocity-chart"
          title={
            <>
              {countLabel}
              {chart === 'weekly' && ', week by week'} - {currentYear}
              <DefRef n={countNote.n} />
              {genderNoteN !== undefined && <DefRef n={genderNoteN} />}
            </>
          }
        >
          {/* Phase marker legend */}
          {chartData.phaseLines.length > 0 && (
            <KeyRow
              variant="phase"
              items={chartData.phaseLines.map((p) => ({
                key: p.phase,
                label: p.label,
                swatch: (
                  <KeySwatch
                    shape={chart === 'weekly' ? 'line' : 'band'}
                    color={PHASE_COLORS[p.phase] ?? CHART_INK}
                  />
                ),
              }))}
            />
          )}

          {/* X-axis date context note when comparing years */}
          {controls.selectedPriorYears.length > 0 && (
            <p className="text-muted-foreground mb-3 text-xs italic">
              X-axis dates are for {currentYear}. Hover for prior year dates.
            </p>
          )}

          {/* Zoom range selectors */}
          {chart === 'weekly'
            ? chartData.weeklyChartData.length > 0 && (
                <ToolbarRow variant="zoom" data-app-chrome>
                  <ToolbarText variant="controlLabelXs" htmlFor="velocity-weekly-zoom-start">
                    Zoom:
                  </ToolbarText>
                  <NativeSelect
                    id="velocity-weekly-zoom-start"
                    look="chartZoom"
                    value={weeklyZoom.zoomRange?.[0] ?? 0}
                    onChange={(e) => {
                      const start = Number(e.target.value)
                      const end = weeklyZoom.zoomRange?.[1] ?? chartData.weeklyChartData.length - 1
                      weeklyZoom.setZoomRange([start, Math.max(start, end)])
                    }}
                  >
                    {chartData.weeklyChartData.map((pt, i) => (
                      <option key={i} value={i}>
                        Wk {pt['week_number']} - {pt['label']}
                      </option>
                    ))}
                  </NativeSelect>
                  <ToolbarText variant="muted">to</ToolbarText>
                  <NativeSelect
                    look="chartZoom"
                    value={weeklyZoom.zoomRange?.[1] ?? chartData.weeklyChartData.length - 1}
                    onChange={(e) => {
                      const end = Number(e.target.value)
                      const start = weeklyZoom.zoomRange?.[0] ?? 0
                      weeklyZoom.setZoomRange([Math.min(start, end), end])
                    }}
                  >
                    {chartData.weeklyChartData.map((pt, i) => (
                      <option key={i} value={i}>
                        Wk {pt['week_number']} - {pt['label']}
                      </option>
                    ))}
                  </NativeSelect>
                  {weeklyZoom.isZoomedIn && (
                    <button
                      className={BUTTON_LOOK.primaryLinkXsCancellationVelocity}
                      onClick={weeklyZoom.resetZoom}
                    >
                      Reset
                    </button>
                  )}
                </ToolbarRow>
              )
            : chartData.dailyZoomMilestones.length > 0 && (
                <ToolbarRow variant="zoom" data-app-chrome>
                  <ToolbarText variant="controlLabelXs" htmlFor="velocity-daily-zoom-start">
                    Zoom:
                  </ToolbarText>
                  <NativeSelect
                    id="velocity-daily-zoom-start"
                    look="chartZoom"
                    value={dailyZoom.zoomRange?.[0] ?? 0}
                    onChange={(e) => {
                      const start = Number(e.target.value)
                      const end = dailyZoom.zoomRange?.[1] ?? chartData.dailyChartData.length - 1
                      dailyZoom.setZoomRange([start, Math.max(start, end)])
                    }}
                  >
                    {chartData.dailyZoomMilestones.map((m) => (
                      <option key={m.index} value={m.index}>
                        {m.label}
                      </option>
                    ))}
                  </NativeSelect>
                  <ToolbarText variant="muted">to</ToolbarText>
                  <NativeSelect
                    look="chartZoom"
                    value={dailyZoom.zoomRange?.[1] ?? chartData.dailyChartData.length - 1}
                    onChange={(e) => {
                      const end = Number(e.target.value)
                      const start = dailyZoom.zoomRange?.[0] ?? 0
                      dailyZoom.setZoomRange([Math.min(start, end), end])
                    }}
                  >
                    {chartData.dailyZoomMilestones.map((m) => (
                      <option key={m.index} value={m.index}>
                        {m.label}
                      </option>
                    ))}
                  </NativeSelect>
                  {dailyZoom.isZoomedIn && (
                    <button
                      className={BUTTON_LOOK.primaryLinkXsCancellationVelocity}
                      onClick={dailyZoom.resetZoom}
                    >
                      Reset
                    </button>
                  )}
                </ToolbarRow>
              )}

          <ResponsiveContainer width="100%" height={380} key={`velocity-chart-${currentYear}`}>
            {chart === 'weekly' ? (
              <LineChart
                data={chartData.weeklyChartData}
                margin={{ top: 20, right: 30, left: 20, bottom: 35 }}
              >
                <CartesianGrid {...CHART_GRID} />
                <XAxis
                  dataKey="week_number"
                  type="number"
                  domain={['dataMin', 'dataMax']}
                  className="text-xs"
                  tick={{ fill: CHART_INK }}
                  tickFormatter={(wn: number) => chartData.weekLabelMap.get(wn) ?? `Wk${wn}`}
                  interval="preserveStartEnd"
                />
                <YAxis
                  className="text-xs"
                  tickFormatter={(v: number) => formatCount(v)}
                  tick={{ fill: CHART_INK }}
                  label={{
                    value: `${COUNTS[count].weekly} (${unit})`,
                    angle: -90,
                    position: 'insideLeft',
                    style: { fill: CHART_INK, fontSize: 12, textAnchor: 'middle' },
                  }}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload.length) return null
                    const validPayload = payload.filter((entry) => entry.value != null)
                    if (!validPayload.length) return null
                    const displayLabel =
                      chartData.weekLabelMap.get(label as number) ?? `Week ${label}`
                    const row = chartData.weeklyChartData.find((d) => d['week_number'] === label)
                    const weekStart = row?.['week_start']
                    const isPartial = row?.['is_partial'] as boolean
                    const daysInWeek = row?.['days_in_week'] as number
                    return (
                      <ChartTooltipCard>
                        <p className="text-foreground mb-1 font-medium">{displayLabel}</p>
                        {weekStart && (
                          <p className="text-muted-foreground mb-1 text-xs">
                            {weekStart as string}
                          </p>
                        )}
                        {isPartial && (
                          <p className="mb-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                            Partial week ({daysInWeek}/7 days)
                          </p>
                        )}
                        {validPayload.map((entry) => {
                          const yearMatch = String(entry.name ?? '').match(/\b(\d{4})\b/)
                          const priorDate =
                            yearMatch && label != null
                              ? priorYearDateLabel(
                                  data.prior_year_season_starts,
                                  Number(yearMatch[1]),
                                  label as number
                                )
                              : null
                          return (
                            <p key={entry.name} className="text-sm" style={{ color: entry.color }}>
                              {entry.name}: {formatCount(Number(entry.value))}
                              {priorDate && (
                                <span className="text-muted-foreground ml-1 text-xs">
                                  ({priorDate})
                                </span>
                              )}
                            </p>
                          )
                        })}
                      </ChartTooltipCard>
                    )
                  }}
                />
                <Legend />
                <ReferenceLine y={0} stroke={CHART_BORDER} />
                {todayDayOffset != null && todayLine(todayWeekNumber(todayDayOffset))}

                {/* Brush for zoom/scrub */}
                <Brush
                  dataKey="week_number"
                  height={20}
                  stroke={CHART_PRIMARY}
                  onChange={weeklyZoom.handleBrushChange}
                  {...(weeklyZoom.zoomRange
                    ? {
                        startIndex: Math.min(
                          weeklyZoom.zoomRange[0],
                          Math.max(0, chartData.weeklyChartData.length - 1)
                        ),
                        endIndex: Math.min(
                          weeklyZoom.zoomRange[1],
                          Math.max(0, chartData.weeklyChartData.length - 1)
                        ),
                      }
                    : {})}
                  tickFormatter={(wn: number) => chartData.weekLabelMap.get(wn) ?? `Wk${wn}`}
                />

                {/* Phase marker vertical lines */}
                {chartData.phaseLines.map((phase) => (
                  <ReferenceLine
                    key={phase.phase}
                    x={phase.weekNumber}
                    stroke={PHASE_COLORS[phase.phase] ?? CHART_INK}
                    strokeWidth={1}
                  />
                ))}

                {controls.splitByGender ? (
                  <>
                    {/* Gender split delta: new and cancelled lines per gender (#78) */}
                    {genderSeries.map((series) => (
                      <Fragment key={series.key}>
                        <Line
                          type="monotone"
                          dataKey={`${newKey}_${series.key}`}
                          name={`New ${series.label} ${currentYear}`}
                          stroke={series.color}
                          strokeWidth={3}
                          dot={<PartialWeekDot />}
                          activeDot={{ r: 5 }}
                          connectNulls={false}
                        />
                        {enrolledView && (
                          <Line
                            type="monotone"
                            dataKey={`weekly_cancelled_${series.key}`}
                            name={`Cancelled ${series.label} ${currentYear}`}
                            stroke={cancelledShade(series.color)}
                            strokeWidth={2}
                            dot={<PartialWeekDot />}
                            activeDot={{ r: 5 }}
                            connectNulls={false}
                          />
                        )}
                      </Fragment>
                    ))}
                    {/* Prior year gender delta (first prior year only) */}
                    {controls.selectedPriorYears.slice(0, 1).map((year) =>
                      genderSeries.map((series) => (
                        <Fragment key={`${year}-${series.key}`}>
                          <Line
                            type="monotone"
                            dataKey={`${newKey}_${series.key}_${year}`}
                            name={`New ${series.label} ${year}`}
                            stroke={series.color}
                            strokeWidth={2}
                            strokeDasharray="5 5"
                            dot={false}
                            opacity={0.5}
                            connectNulls={false}
                          />
                          {enrolledView && (
                            <Line
                              type="monotone"
                              dataKey={`weekly_cancelled_${series.key}_${year}`}
                              name={`Cancelled ${series.label} ${year}`}
                              stroke={cancelledShade(series.color)}
                              strokeWidth={1}
                              strokeDasharray="6 3"
                              dot={false}
                              opacity={0.5}
                              connectNulls={false}
                            />
                          )}
                        </Fragment>
                      ))
                    )}
                  </>
                ) : (
                  <>
                    {/* Current year lines */}
                    <Line
                      type="monotone"
                      dataKey={newKey}
                      name={`New ${currentYear}`}
                      stroke={CHART_HUE.mint}
                      strokeWidth={3}
                      dot={<PartialWeekDot />}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                    {enrolledView && (
                      <Line
                        type="monotone"
                        dataKey="weekly_cancelled"
                        name={`Cancelled ${currentYear}`}
                        stroke={CHART_HUE.coral}
                        strokeWidth={3}
                        dot={<PartialWeekDot />}
                        activeDot={{ r: 5 }}
                        connectNulls={false}
                      />
                    )}

                    {/* Prior year lines (dashed) */}
                    {data.prior_years.map((py) => (
                      <Fragment key={py.year}>
                        <Line
                          type="monotone"
                          dataKey={`${newKey}_${py.year}`}
                          name={`New ${py.year}`}
                          stroke={CHART_HUE.mintSoft}
                          strokeWidth={2}
                          strokeDasharray="5 5"
                          dot={false}
                          opacity={0.7}
                          connectNulls={false}
                        />
                        {enrolledView && (
                          <Line
                            type="monotone"
                            dataKey={`weekly_cancelled_${py.year}`}
                            name={`Cancelled ${py.year}`}
                            stroke={CHART_HUE.coralSoft}
                            strokeWidth={2}
                            strokeDasharray="5 5"
                            dot={false}
                            opacity={0.7}
                            connectNulls={false}
                          />
                        )}
                      </Fragment>
                    ))}
                  </>
                )}
              </LineChart>
            ) : (
              <LineChart
                data={chartData.dailyChartData}
                margin={{ top: 20, right: 30, left: 20, bottom: 35 }}
              >
                <CartesianGrid {...CHART_GRID} />
                <XAxis
                  dataKey="day_offset"
                  type="number"
                  domain={['dataMin', 'dataMax']}
                  className="text-xs"
                  tick={{ fill: CHART_INK }}
                  tickFormatter={(offset: number) => {
                    // Show date labels every 7 days
                    if (offset % 7 !== 0) return ''
                    return chartData.dailyTickFormatter(offset)
                  }}
                  interval={0}
                  minTickGap={40}
                />
                <YAxis
                  className="text-xs"
                  tickFormatter={(v: number) => formatCount(v)}
                  tick={{ fill: CHART_INK }}
                  label={{
                    value: `${countLabel} (${unit})`,
                    angle: -90,
                    position: 'insideLeft',
                    style: { fill: CHART_INK, fontSize: 12, textAnchor: 'middle' },
                  }}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload.length) return null
                    const validPayload = payload.filter((entry) => entry.value != null)
                    if (!validPayload.length) return null
                    const dayOffset = label as number
                    const row = chartData.dailyChartData.find((d) => d['day_offset'] === dayOffset)
                    const dateStr = row?.['date'] as string
                    const weekNum = Math.floor(dayOffset / 7) + 1
                    const dateLabel = dateStr
                      ? formatDateShort(dateStr)
                      : chartData.dailyTickFormatter(dayOffset)
                    return (
                      <ChartTooltipCard>
                        <p className="text-foreground mb-1 font-medium">{dateLabel}</p>
                        <p className="text-muted-foreground mb-1 text-xs">
                          Day {dayOffset + 1} (Week {weekNum})
                        </p>
                        {validPayload.map((entry) => {
                          const yearMatch = String(entry.name ?? '').match(/\b(\d{4})\b/)
                          const priorDate = yearMatch
                            ? priorYearDailyDateLabel(
                                data.prior_year_season_starts,
                                Number(yearMatch[1]),
                                dayOffset
                              )
                            : null
                          return (
                            <p key={entry.name} className="text-sm" style={{ color: entry.color }}>
                              {entry.name}: {formatCount(Number(entry.value))}
                              {priorDate && (
                                <span className="text-muted-foreground ml-1 text-xs">
                                  ({priorDate})
                                </span>
                              )}
                            </p>
                          )
                        })}
                      </ChartTooltipCard>
                    )
                  }}
                />
                <Legend
                  {...(controls.splitByGender
                    ? {}
                    : { formatter: (value: string) => legendLabels[value] ?? value })}
                />
                {todayDayOffset != null && todayLine(todayDayOffset)}

                {/* Brush for zoom/scrub */}
                <Brush
                  dataKey="day_offset"
                  height={20}
                  stroke={CHART_PRIMARY}
                  onChange={dailyZoom.handleBrushChange}
                  {...(dailyZoom.zoomRange
                    ? {
                        startIndex: Math.min(
                          dailyZoom.zoomRange[0],
                          Math.max(0, chartData.dailyChartData.length - 1)
                        ),
                        endIndex: Math.min(
                          dailyZoom.zoomRange[1],
                          Math.max(0, chartData.dailyChartData.length - 1)
                        ),
                      }
                    : {})}
                  tickFormatter={(offset: number) => chartData.dailyTickFormatter(offset)}
                />

                {/* Phase marker bands (ReferenceArea) */}
                {chartData.phaseDayOffsets.map((phase) => (
                  <ReferenceArea
                    key={phase.phase}
                    x1={phase.dayOffset}
                    x2={phase.dayOffset + 1}
                    fill={PHASE_COLORS[phase.phase] ?? CHART_INK}
                    fillOpacity={0.15}
                    strokeOpacity={0}
                  />
                ))}

                {controls.splitByGender ? (
                  <>
                    {/* Gender split: one line per gender (#78); Another identity solid, told apart by colour (PM-10 B) */}
                    {genderSeries.map((series) => (
                      <Line
                        key={series.key}
                        type="monotone"
                        dataKey={`${totalKey}_${series.key}`}
                        name={`${series.label} ${currentYear}`}
                        stroke={series.color}
                        strokeWidth={3}
                        dot={false}
                        activeDot={{ r: 4 }}
                        connectNulls={false}
                      />
                    ))}
                    {/* Prior year gender lines (dashed) */}
                    {controls.selectedPriorYears
                      .slice(0, 1)
                      .map((year) =>
                        genderSeries.map((series) => (
                          <Line
                            key={`${year}-${series.key}`}
                            type="monotone"
                            dataKey={`${totalKey}_${series.key}_${year}`}
                            name={`${series.label} ${year}`}
                            stroke={series.color}
                            strokeWidth={2}
                            strokeDasharray="5 5"
                            dot={false}
                            opacity={0.6}
                            connectNulls={false}
                          />
                        ))
                      )}
                  </>
                ) : (
                  <>
                    {/* Combined: one line */}
                    <Line
                      type="monotone"
                      dataKey={totalKey}
                      name={String(currentYear)}
                      stroke={CHART_HUE.green}
                      strokeWidth={3}
                      dot={false}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                    {/* Prior year lines */}
                    {data.prior_years.map((py, i) => (
                      <Line
                        key={py.year}
                        type="monotone"
                        dataKey={`${totalKey}_${py.year}`}
                        name={String(py.year)}
                        stroke={
                          PRIOR_YEAR_PALETTE[i % PRIOR_YEAR_PALETTE.length] ?? PRIOR_YEAR_FALLBACK
                        }
                        strokeWidth={2}
                        strokeDasharray="5 5"
                        dot={false}
                        opacity={0.7}
                        connectNulls={false}
                      />
                    ))}
                  </>
                )}
              </LineChart>
            )}
          </ResponsiveContainer>
          {controls.splitByGender && (
            <VelocityGenderNotes
              basis={genderBasis}
              metric="enrollment"
              noteN={genderNoteN}
              seasons={fallbackSeasons}
            />
          )}
        </ChartFrame>

        {paceUnavailableLine && comparisonYear != null && showBySession && (
          <p className="text-muted-foreground text-sm">{paceUnavailableLine}</p>
        )}

        {pace && comparisonYear != null && showBySession && (
          <VelocityPaceCard
            model={pace}
            year={currentYear}
            priorYear={comparisonYear}
            basis={data.prior_basis === 'final' ? 'final' : 'same_point'}
            firstNoteN={pageNotes.length + 1}
            count={count}
          />
        )}

        {/* Per-Session Breakdown */}
        {showBySession && (
          <Card pad="4">
            <h3 className="text-foreground mb-4 text-base font-semibold">By Session</h3>
            <SessionBreakdownTable
              sortedBySession={chartData.sortedBySession}
              priorSessionMap={chartData.priorSessionMap}
              columns={sessionColumns}
              exportFile={csvFilename(currentYear, 'Trends velocity by session')}
            />
            <ComparedWithLine
              data={data}
              comparisonYear={comparisonYear}
              duration={durationParam}
              addedIn={addedIn}
              count={count}
              at={lineAt}
            />
          </Card>
        )}

        {/* Week-over-Week Delta Table */}
        <Card className="overflow-hidden">
          <div className={TABLE_LOOK.report.headBar}>
            <h3 className="text-foreground text-base font-semibold">Week-over-Week Changes</h3>
          </div>
          <WeeklyDeltaTable
            weeks={data.combined.weekly}
            priorWeekMap={priorWeekMap}
            columns={deltaColumns}
            firstWeeks={12}
            currentWeek={todayDayOffset != null ? latestWeek?.week_number : undefined}
            exportFile={csvFilename(currentYear, 'Trends velocity weekly')}
            phaseByWeek={phaseByWeek}
          />
        </Card>
      </div>
    </Busy>
  )
}
