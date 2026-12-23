/**
 * CancellationVelocityPage - Cancellation velocity curves with week-over-week data.
 *
 * Mirrors VelocityPage structure but with cancellation-specific theming:
 * - Red/coral color scheme for current year line
 * - Y-axis label: "Cumulative Cancelled"
 * - Same controls: prior year checkboxes, gender split, Brush zoom
 * - Per-session cancellation breakdown + week-over-week delta tables
 * - Summary cards: cancelled to date, prior year comparison, delta
 * - Inverted color semantics: more cancellations = red (bad), fewer = green (good)
 * - Daily cumulative chart (from data.daily) with day_offset x-axis
 * - Phase marker bands (ReferenceArea) on daily chart; falls back to weekly on no daily data
 */

import { formatDateLook } from '../../../kit/dateFormats'
import { Chip } from '../../../kit/Chip'
import { StatTile } from '../../../kit/Tiles'
import { ChartFrame } from '../../../kit/ChartFrame'
import { csvFilename } from '../../../components/metrics/exportFilename'
import { formatCount, formatSignedCount } from '../../../utils/numberFormat'
import { useEffect, useMemo } from 'react'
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
import type { SessionColumnDef, DeltaColumnDef } from '../../../components/velocity'
import {
  VelocityControls,
  SessionBreakdownTable,
  WeeklyDeltaTable,
  priorSessionCount,
  priorWeeksToDate,
  vsPriorSamePoint,
  todayWeekNumber,
  buildLegendLabels,
} from '../../../components/velocity'
import type { PriorYearSessionSummary, WeeklyDataPoint } from '../../../types/velocity'
import { DefinitionNotes, DefRef, type DefinitionNote } from '../../../kit/DefinitionNotes'
import { PHASE_COLORS } from './phaseColors'
import {
  CHART_GRID,
  CHART_HUE,
  CHART_INK,
  CHART_PRIMARY,
  PRIOR_YEAR_FALLBACK,
  PRIOR_YEAR_PALETTE,
} from '../../../kit/charts/chartLook'
import { KeyRow, KeySwatch } from '../../../kit/Legend'
import { formatDateShort, priorYearDailyDateLabel } from '../../../utils/chartFormatters'
import PartialWeekDot from './PartialWeekDot'
import {
  sessionGenderCount,
  velocityFallbackSeasons,
  velocityGenderSeries,
} from '../../../components/velocity/velocityGenderSeries'
import { AddedInLine } from '../../../components/metrics/AddedInLine'
import { ComparedWithLine } from '../../../components/velocity/ComparedWithLine'
import { addedInRows, breakdownOf } from '../../../components/velocity/addedIn'
import type { PriorAt } from '../../../components/velocity/addedIn'
import { lengthExport, lengthTotal } from '../../../components/velocity/lengthTotal'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { VelocityGenderNotes } from '../../../components/velocity/VelocityGenderNotes'
import { historyGapNotes } from '../../../components/velocity/velocityHistoryGap'
import { genderNote } from '../../../components/metrics/genderNotes'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { deltaInk } from '../../../utils/deltaTokens'
import { ChartTooltipCard } from '../../../kit/charts/ChartTooltipCard'
import { LoadingBlock, StateLine } from '../../../kit/States'
import { NativeSelect } from '../../../kit/NativeSelect'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Card } from '../../../kit/CardSurface'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

/** Inverted delta color: more cancellations = red (bad), fewer = green (good). */
function invertedDeltaColorClass(value: number | null): string {
  return deltaInk(value ?? 0, 'up-bad')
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

export default function CancellationVelocityPage() {
  const { selectedSessionCmId, sessionTypesParam, sessions, durationParam } = useMetricsSession()
  const { currentYear, availableYears } = useCurrentYear()
  const controls = useVelocityControls(availableYears, currentYear)

  const { data, isLoading, error, refetch, isPlaceholderData } = useVelocity(currentYear, {
    sessionCmId: selectedSessionCmId,
    compareYears: controls.selectedPriorYears,
    sessionTypes: sessionTypesParam,
    splitByGender: controls.splitByGender,
    genderBasis: controls.genderBasis,
    metric: 'cancellation',
    duration: durationParam,
  })

  const chartData = useVelocityChartData(data, sessions, {
    metric: 'cancellation',
    splitByGender: controls.splitByGender,
    selectedPriorYears: controls.selectedPriorYears,
  })
  const { comparisonYear } = chartData

  // Separate zoom state per chart to avoid cross-contamination (#510)
  // A zoom belongs to one season's weeks: it clears when either changes (while a new season loads, the page
  // still holds the last one's rows, so both years count).
  const zoomKey = `${currentYear}:${data?.year ?? ''}:${chartData.weeklyChartData.length}`
  const weeklyZoom = useChartZoom(chartData.weeklyChartData.length, zoomKey)
  const dailyZoom = useChartZoom(chartData.dailyChartData.length, zoomKey)

  // A length last year ran none of is not a year with no history: By Session says it, and the year stays ticked
  const lengthNotRun =
    data?.prior_years.find((py) => py.year === comparisonYear)?.length_not_run === true
  // Summary card values (cancellation-specific: 4 cards, inverted colors)
  const summaryCards = useMemo(() => {
    if (!data) return null
    const currentWeekly = data.combined.weekly
    if (!currentWeekly.length) return null

    const currentLatest = currentWeekly.at(-1)
    if (!currentLatest) return null
    const currentMaxWeek = currentLatest.week_number
    const currentCancelled = currentLatest.enrolled // repurposed as cancelled count

    // One comparison year for every card (#3209). The backend omits a prior year that has no
    // matching session (or no records); the label still names the most recent year the
    // user ticked, and the values stay '—'.
    const priorYear: number | null =
      comparisonYear ??
      (controls.selectedPriorYears.length ? Math.max(...controls.selectedPriorYears) : null)
    const priorCancelledSummary = data.prior_year_cancelled_to_date.find(
      (c) => c.year === priorYear
    )

    // No fallback to the curve (#3209 row 22): a year with no records reads '—', not 0.
    const priorAtWeek = priorCancelledSummary?.cancelled_at_current_week ?? null
    const priorFinal = priorCancelledSummary?.cancelled_final ?? null
    const delta = vsPriorSamePoint(currentCancelled, priorAtWeek)

    return {
      currentCancelled,
      currentWeekNumber: currentMaxWeek,
      priorAtWeek,
      priorFinal,
      priorYear,
      delta,
      noHistory: priorCancelledSummary?.has_cancellation_data === false && !lengthNotRun,
    }
  }, [data, comparisonYear, controls.selectedPriorYears, lengthNotRun])

  // The default comparison year (the latest) with no records compares with nothing: it is
  // dropped and the page says so once. A year staff tick themselves is honoured, with its per-cell dashes.
  const defaultPrior = controls.implicitDefaultPrior
  const dropYear =
    defaultPrior !== null &&
    !isPlaceholderData &&
    !lengthNotRun &&
    data?.prior_year_cancelled_to_date.find((c) => c.year === defaultPrior)
      ?.has_cancellation_data === false
      ? defaultPrior
      : null
  const { dropDefaultPrior } = controls
  useEffect(() => {
    if (dropYear !== null) dropDefaultPrior(dropYear)
  }, [dropYear, dropDefaultPrior])
  const droppedYear = controls.droppedDefaultPrior

  // While a new season loads, the last one's response is still here: an empty one says nothing about the new season
  if (isLoading || (isPlaceholderData && data.combined.weekly.length === 0)) {
    return <LoadingBlock variant="page">Loading cancellation data...</LoadingBlock>
  }

  if (error) {
    return <LoadError label="cancellation" error={error} onRetry={() => void refetch()} />
  }

  if (!data || data.combined.weekly.length === 0) {
    return (
      <StateLine tone="muted" as="div" className="flex items-center justify-center py-12">
        {data?.prior_unavailable_reason === 'no_registration_anchor'
          ? `${currentYear} has no registration dates set, so there are no cancellations to show.`
          : `No cancellations to show for ${currentYear} yet.`}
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
  // Ruling 58: on gender identity, campers with no answer count by the Gender field; say how many (never at 0).
  const genderNoteN =
    controls.splitByGender &&
    genderBasis === 'identity' &&
    fallbackSeasons.some((season) => season.count > 0)
      ? 1
      : undefined
  const pageNotes: readonly DefinitionNote[] = [
    ...(genderNoteN !== undefined ? [genderNote(genderNoteN, fallbackSeasons)] : []),
  ]
  // On the Gender field, a camper with no boy/girl answer is in the total only. The server counts them per season
  // (gender_history_gaps); numbered after the page's own notes.
  const historyGap = controls.splitByGender
    ? historyGapNotes(data.gender_history_gaps, pageNotes.length + 1, currentYear)
    : []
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

  // Legend totals for the combined lines: cumulative cancelled
  const latestWeek = data.combined.weekly.at(-1)
  const legendLabels = buildLegendLabels({
    currentYear,
    currentValue: latestWeek?.enrolled,
    currentWeekNumber: latestWeek?.week_number,
    isLive: todayDayOffset != null,
    priors: data.prior_years.map((py) => ({ year: py.year, final: py.weekly.at(-1)?.enrolled })),
  })
  const legendProps = controls.splitByGender
    ? {}
    : { formatter: (value: string) => legendLabels[value] ?? value }

  // A session compares with its match and what ran inside it; a length compares as one total (owner, 2026-12-22)
  const comparesSessions = hasPriorYear && !durationParam
  const lineAt: PriorAt = data.prior_basis === 'final' ? 'final' : 'same_point'
  const addedIn =
    comparesSessions && comparisonYear != null
      ? addedInRows(chartData.sortedBySession, chartData.priorSessionMap, 'enrolled', lineAt)
      : []
  const showBySession = chartData.sortedBySession.length > (durationParam ? 0 : 1)
  const priorFigure = (prior: PriorYearSessionSummary | undefined, at: PriorAt) => (
    <span className="text-muted-foreground">
      <FoldedFigure
        parts={breakdownOf(prior, 'enrolled', at)}
        year={currentYear}
        priorYear={prior?.year ?? currentYear - 1}
      >
        {formatCount(prior ? priorSessionCount(prior, 'enrolled', at) : null)}
      </FoldedFigure>
    </span>
  )
  const totalOf = (point: WeeklyDataPoint | undefined) =>
    durationParam && point
      ? { total: { cell: formatCount(point.enrolled), value: point.enrolled } }
      : {}

  // Column definitions for session breakdown table (cancellation-specific)
  const sessionColumns: SessionColumnDef[] = [
    {
      header: 'Session',
      value: (session) => session.session_name ?? `Session ${String(session.session_cm_id)}`,
      accessor: (session) => session.session_name ?? `Session ${session.session_cm_id}`,
      className: 'text-left',
      ...(durationParam && summaryCards
        ? lengthTotal(
            durationParam,
            { ...summaryCards, current: summaryCards.currentCancelled },
            invertedDeltaColorClass(summaryCards.delta)
          )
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
                  'enrolled'
                ) ?? null,
              accessor: (session) => (
                <span style={{ color: series.color }}>
                  {formatCount(
                    sessionGenderCount(
                      session.session_cm_id
                        ? genderBreakdownMap.get(session.session_cm_id)
                        : undefined,
                      series,
                      'enrolled'
                    )
                  )}
                </span>
              ),
              className: 'text-right',
              ...totalOf(
                data.by_gender.find((curve) => curve.gender === series.gender)?.weekly.at(-1)
              ),
            }) satisfies SessionColumnDef
        )
      : []),
    {
      header: controls.splitByGender ? 'Total' : 'Total Cancelled',
      value: (session) => session.weekly.at(-1)?.enrolled ?? 0,
      accessor: (session) => {
        const lastPoint = session.weekly.at(-1)
        return (
          <span className="text-red-600 dark:text-red-400">
            {formatCount(lastPoint?.enrolled ?? 0)}
          </span>
        )
      },
      className: 'text-right',
      ...totalOf(latestWeek),
    },
    ...(comparesSessions
      ? [
          {
            header: `${priorLabel ?? 'Prior Yr'}${summaryCards ? ` (Wk ${summaryCards.currentWeekNumber})` : ''}`,
            value: (_session, priorSession) => priorSession?.enrolled_at_current_week ?? null,
            accessor: (_session, priorSession) => priorFigure(priorSession, 'same_point'),
            className: 'text-right',
          } satisfies SessionColumnDef,
          {
            header: `${priorLabel ?? 'Prior Yr'} Final`,
            value: (_session, priorSession) => priorSession?.final_enrolled ?? null,
            accessor: (_session, priorSession) => priorFigure(priorSession, 'final'),
            className: 'text-right',
          } satisfies SessionColumnDef,
          {
            header: priorLabel ? `vs ${priorLabel}` : 'vs Prior',
            value: (session, priorSession) =>
              vsPriorSamePoint(
                session.weekly.at(-1)?.enrolled,
                priorSession?.enrolled_at_current_week
              ),
            accessor: (session, priorSession) => {
              // A session the comparison year has no match for is new, not missing data. A year
              // with no records has no sessions to match, so its rows read '—' (ruling 6).
              if (!priorSession && comparisonYear != null && !summaryCards?.noHistory) {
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
              // Same point last year, not last year's final (#3209 row 19).
              // Inverted: positive vsPrior = more cancellations = bad
              const vsPrior = vsPriorSamePoint(
                session.weekly.at(-1)?.enrolled,
                priorSession?.enrolled_at_current_week
              )
              return (
                <span className={invertedDeltaColorClass(vsPrior)}>
                  {vsPrior != null ? formatSignedCount(vsPrior) : '—'}
                </span>
              )
            },
            className: 'text-right',
          } satisfies SessionColumnDef,
        ]
      : []),
    ...(durationParam && hasPriorYear && summaryCards ? lengthExport(summaryCards) : []),
    {
      header: 'Weeks Tracked',
      value: (session) => session.weekly.length,
      accessor: (session) => <span className="text-muted-foreground">{session.weekly.length}</span>,
      className: 'text-right',
    },
  ]

  // The week still running reads last year at the same registration day as the cards
  const priorWeekMap =
    chartData.priorWeekMap &&
    priorWeeksToDate(
      data.combined.weekly,
      chartData.priorWeekMap,
      data.prior_years.find((py) => py.year === comparisonYear)?.at_current_point
    )

  // Column definitions for weekly delta table (cancellation-specific: simpler columns)
  const deltaColumns: DeltaColumnDef[] = [
    {
      header: 'Change',
      value: (week) => week.delta,
      accessor: (week) => (
        <span className={invertedDeltaColorClass(week.delta)}>{formatSignedCount(week.delta)}</span>
      ),
      className: 'text-right',
    },
    {
      header: 'Cumulative',
      value: (week) => week.enrolled,
      accessor: (week) => (
        <span className="text-red-600 dark:text-red-400">{formatCount(week.enrolled)}</span>
      ),
      className: 'text-right',
    },
    ...(hasPriorYear && priorWeekMap
      ? [
          {
            header: priorLabel ?? 'Prior Year',
            value: (_week: WeeklyDataPoint, priorPoint?: WeeklyDataPoint) =>
              priorPoint?.enrolled ?? null,
            accessor: (_week: WeeklyDataPoint, priorPoint?: WeeklyDataPoint) => (
              <span className="text-muted-foreground">{formatCount(priorPoint?.enrolled)}</span>
            ),
            className: 'text-right',
          } satisfies DeltaColumnDef,
          {
            header: priorLabel ? `${priorLabel} Delta` : 'Prior Delta',
            value: (_week: WeeklyDataPoint, priorPoint?: WeeklyDataPoint) =>
              priorPoint?.delta ?? null,
            accessor: (_week: WeeklyDataPoint, priorPoint?: WeeklyDataPoint) => (
              <span className="text-muted-foreground">
                {priorPoint ? formatSignedCount(priorPoint.delta) : '—'}
              </span>
            ),
            className: 'text-right',
          } satisfies DeltaColumnDef,
        ]
      : []),
  ]

  // Use daily chart if available, otherwise fall back to weekly
  const useDailyChart = chartData.dailyChartData.length > 0

  return (
    <Busy busy={isPlaceholderData} what={String(currentYear)}>
      <div className="space-y-6">
        {/* Controls — no extraControls (no viewMode toggle for cancellation) */}
        <div data-tour="cancel-velocity-controls" data-app-chrome>
          <VelocityControls
            priorYearOptions={controls.priorYearOptions}
            selectedPriorYears={controls.selectedPriorYears}
            splitByGender={controls.splitByGender}
            onTogglePriorYear={controls.togglePriorYear}
            onToggleGender={controls.handleGenderToggle}
            genderBasis={controls.genderBasis}
            onGenderBasisChange={controls.setGenderBasis}
          />
        </div>

        {droppedYear !== null && !hasPriorYear && (
          <p className="text-muted-foreground text-sm">
            {droppedYear} has no cancellation history.
          </p>
        )}

        {/* Summary Cards (4 cards, inverted colors) */}
        {summaryCards && hasPriorYear && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatTile
              variant="compact"
              label={
                <>
                  Cancelled ({currentYear}, Wk {summaryCards.currentWeekNumber})
                </>
              }
              valueInk="text-red-600 dark:text-red-400"
              value={formatCount(summaryCards.currentCancelled)}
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
              valueInk={invertedDeltaColorClass(summaryCards.delta)}
              value={summaryCards.delta != null ? formatSignedCount(summaryCards.delta) : '—'}
            />
            <StatTile
              variant="compact"
              label={<>{summaryCards.priorYear} Final Cancelled</>}
              value={
                <>
                  {formatCount(summaryCards.priorFinal)}
                  {summaryCards.noHistory && (
                    <Chip
                      shape="full-2x0.5-xs-m"
                      tone="muted.muted-foreground.nodark"
                      className="ml-1.5 align-middle"
                    >
                      no history
                    </Chip>
                  )}
                </>
              }
            />
          </div>
        )}

        {comparisonYear != null && !showBySession && (
          <AddedInLine rows={addedIn} year={currentYear} priorYear={comparisonYear} className="" />
        )}

        {pageNotes.length > 0 && <DefinitionNotes notes={pageNotes} />}

        <SwapNote
          cancelled={data.cancelled_to_date ?? 0}
          swaps={data.session_swap_count ?? 0}
          campersGone={data.departed_camper_count ?? 0}
        />

        {/* Cancellation Velocity Chart */}
        <ChartFrame
          body="block"
          head="tight"
          tour="cancel-velocity-chart"
          title={
            <>
              Cancellation Velocity - {currentYear}
              {genderNoteN !== undefined && <DefRef n={genderNoteN} />}
              {historyGap.map((note) => (
                <DefRef key={note.n} n={note.n} />
              ))}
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
                swatch: <KeySwatch shape="band" color={PHASE_COLORS[p.phase] ?? CHART_INK} />,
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
          {useDailyChart
            ? chartData.dailyZoomMilestones.length > 0 && (
                <ToolbarRow variant="zoom" data-app-chrome>
                  <ToolbarText variant="controlLabelXs" htmlFor="cancellation-daily-zoom-start">
                    Zoom:
                  </ToolbarText>
                  <NativeSelect
                    id="cancellation-daily-zoom-start"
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
              )
            : chartData.weeklyChartData.length > 0 && (
                <ToolbarRow variant="zoom" data-app-chrome>
                  <ToolbarText variant="controlLabelXs" htmlFor="cancellation-weekly-zoom-start">
                    Zoom:
                  </ToolbarText>
                  <NativeSelect
                    id="cancellation-weekly-zoom-start"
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
              )}

          <ResponsiveContainer width="100%" height={380}>
            {useDailyChart ? (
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
                    value: 'Cumulative Cancelled',
                    angle: -90,
                    position: 'insideLeft',
                    style: { fill: CHART_INK, fontSize: 12 },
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
                          Day {dayOffset} (Week {weekNum})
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
                <Legend {...legendProps} />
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
                    {/* One line per gender (#78); Another identity solid, told apart by colour (PM-10 B) */}
                    {genderSeries.map((series) => (
                      <Line
                        key={series.key}
                        type="monotone"
                        dataKey={`cancelled_${series.key}`}
                        name={`${series.label} ${currentYear}`}
                        stroke={series.color}
                        strokeWidth={3}
                        dot={false}
                        activeDot={{ r: 4 }}
                        connectNulls={false}
                      />
                    ))}
                    {controls.selectedPriorYears
                      .slice(0, 1)
                      .map((year) =>
                        genderSeries.map((series) => (
                          <Line
                            key={`${year}-${series.key}`}
                            type="monotone"
                            dataKey={`cancelled_${series.key}_${year}`}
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
                    <Line
                      type="monotone"
                      dataKey="cancelled"
                      name={String(currentYear)}
                      stroke={CHART_HUE.redStrong}
                      strokeWidth={3}
                      dot={false}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                    {data.prior_years.map((py, i) => (
                      <Line
                        key={py.year}
                        type="monotone"
                        dataKey={`cancelled_${py.year}`}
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
            ) : (
              /* Fallback to weekly chart when daily data is not yet populated */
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
                    value: 'Cumulative Cancelled',
                    angle: -90,
                    position: 'insideLeft',
                    style: { fill: CHART_INK, fontSize: 12 },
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
                    const isPartial = row?.['is_partial'] as boolean
                    const daysInWeek = row?.['days_in_week'] as number
                    return (
                      <ChartTooltipCard>
                        <p className="text-foreground mb-1 font-medium">{displayLabel}</p>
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
                <Legend {...legendProps} />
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

                {/* Phase marker vertical lines (weekly fallback) */}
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
                    {/* One line per gender (#78); Another identity solid, told apart by colour (PM-10 B) */}
                    {genderSeries.map((series) => (
                      <Line
                        key={series.key}
                        type="monotone"
                        dataKey={`cancelled_${series.key}`}
                        name={`${series.label} ${currentYear}`}
                        stroke={series.color}
                        strokeWidth={3}
                        dot={<PartialWeekDot />}
                        activeDot={{ r: 4 }}
                        connectNulls={false}
                      />
                    ))}
                    {controls.selectedPriorYears
                      .slice(0, 1)
                      .map((year) =>
                        genderSeries.map((series) => (
                          <Line
                            key={`${year}-${series.key}`}
                            type="monotone"
                            dataKey={`cancelled_${series.key}_${year}`}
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
                    <Line
                      type="monotone"
                      dataKey="cancelled"
                      name={String(currentYear)}
                      stroke={CHART_HUE.redStrong}
                      strokeWidth={3}
                      dot={<PartialWeekDot />}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                    {data.prior_years.map((py, i) => (
                      <Line
                        key={py.year}
                        type="monotone"
                        dataKey={`cancelled_${py.year}`}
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
              metric="cancellation"
              noteN={genderNoteN}
              seasons={fallbackSeasons}
            />
          )}
          <DefinitionNotes notes={historyGap} />
        </ChartFrame>

        {/* Per-Session Cancellation Breakdown */}
        {showBySession && (
          <Card pad="4">
            <h3 className="text-foreground mb-4 text-base font-semibold">
              Cancellations by Session
            </h3>
            <SessionBreakdownTable
              sortedBySession={chartData.sortedBySession}
              priorSessionMap={chartData.priorSessionMap}
              columns={sessionColumns}
              exportFile={csvFilename(currentYear, 'Trends cancellation velocity by session')}
            />
            <ComparedWithLine
              data={data}
              comparisonYear={comparisonYear}
              duration={durationParam}
              addedIn={addedIn}
              count="enrolled"
              at={lineAt}
            />
          </Card>
        )}

        {/* Week-over-Week Cancellation Delta Table */}
        <Card className="overflow-hidden">
          <div className={TABLE_LOOK.report.headBar}>
            <h3 className="text-foreground text-base font-semibold">
              Week-over-Week Cancellation Changes
            </h3>
          </div>
          <WeeklyDeltaTable
            weeks={data.combined.weekly}
            priorWeekMap={priorWeekMap}
            columns={deltaColumns}
            exportFile={csvFilename(currentYear, 'Trends cancellation velocity weekly')}
          />
        </Card>
      </div>
    </Busy>
  )
}

/**
 * How many of the cancellations were swaps (G22-F05, owner's words, 2026-12-22). The page counts cancellations, so both
 * halves do too and add up to it; the campers behind the second half can be fewer.
 */
function SwapNote({
  cancelled,
  swaps,
  campersGone,
}: {
  cancelled: number
  swaps: number
  campersGone: number
}) {
  if (swaps <= 0 || cancelled <= 0) return null
  const others = cancelled - swaps
  const moved = 'the camper moved to another session and is still coming.'
  const lead =
    others > 0
      ? `Of ${formatCount(cancelled)} cancellations, ${formatCount(swaps)} ${swaps === 1 ? 'was a swap' : 'were swaps'}:`
      : cancelled === 1
        ? 'The 1 cancellation was a swap:'
        : `All ${formatCount(cancelled)} cancellations were swaps:`
  const rest = `${others === 1 ? 'The other cancellation was' : `The other ${formatCount(others)} cancellations were`} ${
    campersGone === 1 ? '1 camper who is' : `${formatCount(campersGone)} campers who are`
  } no longer in any session shown here.`
  return (
    <div
      data-testid="swap-note"
      className="rounded-lg border border-amber-200 bg-amber-50/50 px-4 py-3 text-sm dark:border-amber-800 dark:bg-amber-950/30"
    >
      <span className="font-medium text-amber-800 dark:text-amber-300">{lead}</span>
      <span className="text-muted-foreground">
        {` ${moved}`}
        {others > 0 && ` ${rest}`}
      </span>
    </div>
  )
}
