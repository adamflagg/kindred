/**
 * VelocityPage - Registration velocity curves with week-over-week enrollment data.
 *
 * Shows:
 * - Cumulative enrollment line chart (current year + optional prior year overlays)
 * - Optional gender split (boys/girls lines instead of combined)
 * - Brush zoom/scrub for inspecting specific time periods
 * - Week-range dropdown selectors synced with brush
 * - Vertical phase markers for priority/early/open registration dates
 * - Color-coded phase marker legend below chart title
 * - Summary comparison cards (current vs prior year enrollment + cancellations)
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
  ReferenceDot,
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
  vsPriorSamePoint,
  priorSameWeek,
  todayWeekNumber,
  buildLegendLabels,
} from '../../../components/velocity'
import type { WeeklyDataPoint } from '../../../types/velocity'
import { DefinitionNotes, DefRef } from '../../../kit/DefinitionNotes'
import {
  PRIORITY_DAY_NOTE,
  PRIORITY_DAY_NOTES,
  PRIORITY_DAY_PENDING,
  PRIORITY_DAY_PENDING_CLASS,
  isPriorityDayOffset,
  readsThroughNextDay,
} from '../../../utils/priorityDay'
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
import { describeVelocityBases } from '../../../components/velocity/velocityBases'
import type { DefinitionNote } from '../../../kit/DefinitionNotes'
import { isQuestSession, isTeenProgram } from '../../../utils/sessionTypePredicates'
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
import { genderNote } from '../../../components/metrics/genderNotes'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { Chip } from '../../../kit/Chip'
import { DELTA_INK, deltaInk } from '../../../utils/deltaTokens'
import { changeArrow } from '../../../utils/retentionCompare'
import { samePointUnavailableLine } from '../../../utils/samePointUnavailable'
import { useLiveSync } from '../../../hooks/useLiveSync'
import {
  liveLabelLines,
  livePoint,
  staleStoredDate,
  storedCountWhen,
} from '../../../components/velocity/velocityLive'
import { velocityLiveDot } from '../../../components/velocity/velocityLiveDot'
import { SwitchButton, SWITCH_WELL } from '../../../kit/SwitchButton'
import { ChartTooltipCard } from '../../../kit/charts/ChartTooltipCard'
import { LoadingBlock, StateLine } from '../../../kit/States'
import { NativeSelect } from '../../../kit/NativeSelect'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Card } from '../../../kit/CardSurface'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

type VelocityViewMode = 'gross' | 'net' | 'delta'

const VIEW_MODE_LABELS: Record<VelocityViewMode, string> = {
  gross: 'Gross Cumulative',
  net: 'Net Cumulative',
  delta: 'Weekly Delta',
}

/** PR 5b: the current line's colour, which the live segment continues. */
const CURRENT_LINE = CHART_HUE.green
/**
 * PR 5b: the live segment's legend entry (the dashed part after the 3 a.m. count), naming the stored
 * count's date after a missed nightly (OD-48).
 */
const liveLineName = (storedWhen: string) => `since the ${storedWhen} count (hourly sync)`

const Y_AXIS_LABELS: Record<VelocityViewMode, string> = {
  gross: 'Gross Enrollment',
  net: 'Net Enrollment',
  delta: 'Weekly Change',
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
  const [viewMode, setViewMode] = useState<VelocityViewMode>('net')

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
  // PR 5b: the count after the 3 a.m. stored point, drawn only after a fresh hourly sync (velocityLive)
  const { sync, now } = useLiveSync(currentYear)
  const live = useMemo(() => (data ? livePoint(data, sync, now) : null), [data, sync, now])
  // "3 a.m.", or the stored count's date after a missed nightly, whether or not the point draws (OD-48)
  const storedWhen = storedCountWhen(data ? staleStoredDate(data, now) : null)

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
    controls.paceFold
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
    // #107: the live count when it is drawn; the 3 a.m. count otherwise (#111)
    const currentEnrolled = live?.enrolled ?? currentLatest.enrolled

    // One comparison year for every card (#3209). The backend omits a prior year that has no
    // matching session; the label still names the most recent year the user ticked, and the
    // values stay '—'.
    const priorYear: number | null =
      comparisonYear ??
      (controls.selectedPriorYears.length ? Math.max(...controls.selectedPriorYears) : null)
    const py = data.prior_years.find((p) => p.year === comparisonYear)
    // Same registration day as the current year's latest point, not the whole prior week
    const priorAtWeek = py?.at_current_point ?? null
    const priorFinal = py?.weekly.at(-1)?.enrolled ?? null

    const delta = vsPriorSamePoint(currentEnrolled, priorAtWeek)

    const cancelledToDate = data.cancelled_to_date
    const priorCancelled = data.prior_year_cancelled_to_date.find((c) => c.year === priorYear)

    return {
      currentEnrolled,
      currentWeekNumber: currentMaxWeek,
      priorAtWeek,
      priorFinal,
      priorYear,
      delta,
      cancelledToDate,
      priorCancelledAtWeek: priorCancelled?.cancelled_at_current_week ?? null,
      priorCancelledFinal: priorCancelled?.cancelled_final ?? null,
    }
  }, [data, comparisonYear, controls.selectedPriorYears, live])

  if (isLoading) {
    return <LoadingBlock variant="page">Loading velocity data...</LoadingBlock>
  }

  if (error) {
    return <LoadError label="velocity" error={error} onRetry={() => void refetch()} />
  }

  if (!data || data.combined.weekly.length === 0) {
    return (
      <StateLine tone="muted" as="div" className="flex items-center justify-center py-12">
        No velocity data available. Enrollment snapshots or attendee dates are needed.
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
  // On a priority, early or open date the prior year is read through the next day (decision 45): say so.
  const priorityDayMark = readsThroughNextDay(data.current_day_offset, data.prior_day_offset) ? (
    <DefRef n={1} title={PRIORITY_DAY_NOTE} />
  ) : null
  // Ruling 9: only the priority date itself waits a day for this year's data.
  const deltaPending = isPriorityDayOffset(data.current_day_offset)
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

  // Legend totals for the combined lines, in the line's own mode (gross or net)
  const latestWeek = data.combined.weekly.at(-1)
  const legendLabels = buildLegendLabels({
    currentYear,
    currentValue:
      viewMode === 'gross' ? latestWeek?.gross_enrolled : (live?.enrolled ?? latestWeek?.enrolled),
    currentWeekNumber: latestWeek?.week_number,
    isLive: todayDayOffset != null,
    priors: data.prior_years.map((py) => {
      const last = py.weekly.at(-1)
      return { year: py.year, final: viewMode === 'gross' ? last?.gross_enrolled : last?.enrolled }
    }),
  })

  // K13 (#3207): the lines can be built two ways, the count stored each night or rebuilt from
  // registration dates. Label them with a numbered note (never hover text), driven per point
  // from data_source, and only when the lines on screen do not share one basis.
  const sessionById = new Map(sessions.map((s) => [s.cm_id, s]))
  const bases = hasPriorYear
    ? describeVelocityBases({
        lines: [
          { year: currentYear, points: data.combined.daily },
          ...data.prior_years.map((py) => ({ year: py.year, points: py.daily })),
        ],
        snapshotsStart: data.snapshots_start ?? null,
        // Snapshots cover main, embedded and All-Gender sessions only
        includesRebuiltPrograms: data.by_session.some((curve) => {
          const session = curve.session_cm_id != null ? sessionById.get(curve.session_cm_id) : null
          return session != null && (isQuestSession(session) || isTeenProgram(session))
        }),
      })
    : null
  const priorityDayNotes = summaryCards && priorityDayMark ? PRIORITY_DAY_NOTES : []
  const basesNoteN = priorityDayNotes.length + 1
  const basesMark = bases ? <DefRef n={basesNoteN} /> : null
  if (bases) {
    const sup = String(basesNoteN).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)] ?? d)
    for (const year of bases.years) {
      legendLabels[String(year)] = `${legendLabels[String(year)] ?? year}${sup}`
    }
  }
  // Ruling 58: on gender identity, campers with no answer count by the Gender field; say how many (never at 0).
  const genderNoteN =
    controls.splitByGender &&
    genderBasis === 'identity' &&
    fallbackSeasons.some((season) => season.count > 0)
      ? priorityDayNotes.length + (bases ? 1 : 0) + 1
      : undefined
  const pageNotes: readonly DefinitionNote[] = [
    ...priorityDayNotes,
    ...(bases ? [{ n: basesNoteN, text: bases.text }] : []),
    ...(genderNoteN !== undefined ? [genderNote(genderNoteN, fallbackSeasons)] : []),
  ]

  // PR 5b: the live point rides the combined Net line, and only while the zoom shows its day
  const daily = chartData.dailyChartData
  const zoomFrom = dailyZoom.zoomRange
    ? Number(daily[dailyZoom.zoomRange[0]]?.['day_offset'])
    : null
  const zoomTo = dailyZoom.zoomRange ? Number(daily[dailyZoom.zoomRange[1]]?.['day_offset']) : null
  const liveShown =
    live != null &&
    viewMode === 'net' &&
    !controls.splitByGender &&
    (zoomFrom == null || zoomFrom <= live.storedDay) &&
    (zoomTo == null || zoomTo >= live.storedDay)
  // Words to the right of the point in the chart's first 60%, to its left after
  const firstDay = Number(daily[0]?.['day_offset'] ?? 0)
  const lastDay = Number(daily.at(-1)?.['day_offset'] ?? 0)
  const liveAnchor: 'start' | 'end' =
    live && lastDay > firstDay && (live.x - firstDay) / (lastDay - firstDay) > 0.6 ? 'end' : 'start'

  // View mode toggle (passed as extraControls to VelocityControls)
  const viewModeToggle = (
    <div className={SWITCH_WELL.joined}>
      {(['gross', 'net', 'delta'] as VelocityViewMode[]).map((mode) => (
        <SwitchButton
          key={mode}
          look="joined"
          on={viewMode === mode}
          data-tour={`velocity-mode-${mode}`}
          onClick={() => {
            setViewMode(mode)
            weeklyZoom.resetZoom()
            dailyZoom.resetZoom()
          }}
        >
          {VIEW_MODE_LABELS[mode]}
        </SwitchButton>
      ))}
    </div>
  )

  // Column definitions for session breakdown table
  const sessionColumns: SessionColumnDef[] = [
    {
      header: 'Session',
      value: (session) => session.session_name ?? `Session ${String(session.session_cm_id)}`,
      accessor: (session) => session.session_name ?? `Session ${session.session_cm_id}`,
      className: 'text-left',
    },
    ...(controls.splitByGender
      ? genderSeries.map(
          (series) =>
            ({
              header: series.label,
              value: (session) =>
                sessionGenderCount(
                  session.session_cm_id ? genderBreakdownMap.get(session.session_cm_id) : undefined,
                  series
                ) ?? null,
              accessor: (session) => (
                <span style={{ color: series.color }}>
                  {formatCount(
                    sessionGenderCount(
                      session.session_cm_id
                        ? genderBreakdownMap.get(session.session_cm_id)
                        : undefined,
                      series
                    )
                  )}
                </span>
              ),
              className: 'text-right',
            }) satisfies SessionColumnDef
        )
      : []),
    {
      header: controls.splitByGender ? 'Total' : 'Latest Enrolled',
      value: (session) => session.weekly.at(-1)?.enrolled ?? 0,
      accessor: (session) => {
        const lastPoint = session.weekly.at(-1)
        return formatCount(lastPoint?.enrolled ?? 0)
      },
      className: 'text-right',
    },
    ...(hasPriorYear
      ? [
          {
            header: `${priorLabel ?? 'Prior Yr'}${summaryCards ? ` (Wk ${summaryCards.currentWeekNumber})` : ''}`,
            value: (_session, priorSession) => priorSession?.enrolled_at_current_week ?? null,
            accessor: (_session, priorSession) => (
              <span className="text-muted-foreground">
                {formatCount(priorSession?.enrolled_at_current_week)}
              </span>
            ),
            className: 'text-right',
          } satisfies SessionColumnDef,
          {
            header: `${priorLabel ?? 'Prior Yr'} Final`,
            value: (_session, priorSession) => priorSession?.final_enrolled ?? null,
            accessor: (_session, priorSession) => (
              <span className="text-muted-foreground">
                {formatCount(priorSession?.final_enrolled)}
              </span>
            ),
            className: 'text-right',
          } satisfies SessionColumnDef,
          {
            header: priorLabel ? `vs ${priorLabel}` : 'vs Prior',
            // A pending cell reads "updates tomorrow": blank in the CSV, and it sorts with the blanks.
            value: (session, priorSession) =>
              deltaPending
                ? null
                : (vsPriorSamePoint(
                    session.weekly.at(-1)?.enrolled,
                    priorSession?.enrolled_at_current_week
                  ) ?? null),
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
              const vsPrior = vsPriorSamePoint(
                session.weekly.at(-1)?.enrolled,
                priorSession?.enrolled_at_current_week
              )
              if (deltaPending && vsPrior != null) {
                return <span className={PRIORITY_DAY_PENDING_CLASS}>{PRIORITY_DAY_PENDING}</span>
              }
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
    {
      header: 'Weeks Tracked',
      value: (session) => session.weekly.length,
      accessor: (session) => <span className="text-muted-foreground">{session.weekly.length}</span>,
      className: 'text-right',
    },
  ]

  // Column definitions for weekly delta table. The prior year's figure is the same week's; the latest week, which
  // may still be running, reads the same registration day as the cards, and waits a day when they do (ruling 9).
  const { priorWeekMap } = chartData
  const priorAtCurrentPoint = data.prior_years.find(
    (py) => py.year === comparisonYear
  )?.at_current_point
  const priorOf = (week: WeeklyDataPoint) =>
    priorWeekMap && priorSameWeek(week, data.combined.weekly, priorWeekMap, priorAtCurrentPoint)
  const vsPriorOf = (week: WeeklyDataPoint) => vsPriorSamePoint(week.enrolled, priorOf(week))
  const waits = (week: WeeklyDataPoint) =>
    deltaPending && week.week_number === latestWeek?.week_number
  const deltaColumns: DeltaColumnDef[] = [
    {
      header: 'New',
      value: (week) => week.weekly_new,
      accessor: (week) => (
        <span className={DELTA_INK.good}>{formatSignedCount(week.weekly_new)}</span>
      ),
      className: 'text-right',
    },
    {
      header: 'Cancelled',
      value: (week) => week.weekly_cancelled,
      accessor: (week) => (
        <span className="text-red-600 dark:text-red-400">{formatCount(week.weekly_cancelled)}</span>
      ),
      className: 'text-right',
    },
    {
      header: 'Net Change',
      value: (week) => week.delta,
      accessor: (week) => (
        <span className={deltaColorClass(week.delta)}>{formatSignedCount(week.delta)}</span>
      ),
      className: 'text-right',
    },
    {
      header: 'Net Cumulative',
      value: (week) => week.enrolled,
      accessor: (week) => <span className="text-foreground">{formatCount(week.enrolled)}</span>,
      className: 'text-right',
    },
    {
      header: 'Gross Cumulative',
      value: (week) => week.gross_enrolled,
      accessor: (week) => (
        <span className="text-foreground">{formatCount(week.gross_enrolled)}</span>
      ),
      className: 'text-right',
    },
    ...(hasPriorYear && priorWeekMap
      ? [
          {
            header: `${priorLabel ?? 'Prior year'} same week`,
            value: priorOf,
            accessor: (week: WeeklyDataPoint) => (
              <span className="text-muted-foreground">{formatCount(priorOf(week))}</span>
            ),
            className: 'text-right',
          } satisfies DeltaColumnDef,
          {
            header: `vs ${priorLabel ?? 'prior year'}`,
            value: (week: WeeklyDataPoint) => (waits(week) ? null : vsPriorOf(week)),
            accessor: (week: WeeklyDataPoint) => {
              const vsPrior = vsPriorOf(week)
              if (vsPrior === null) return '—'
              if (waits(week)) {
                return <span className={PRIORITY_DAY_PENDING_CLASS}>{PRIORITY_DAY_PENDING}</span>
              }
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
            extraControls={viewModeToggle}
          />
        </div>

        {/* Summary Comparison Cards */}
        {summaryCards && hasPriorYear && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            <StatTile
              variant="compact"
              label={
                <>
                  Enrolled ({currentYear}, Wk {summaryCards.currentWeekNumber})
                </>
              }
              value={formatCount(summaryCards.currentEnrolled)}
              sub={
                <>
                  camper-sessions
                  {live ? ' · as of the hourly sync' : data.live ? ` · ${storedWhen} count` : ''}
                </>
              }
            />
            <StatTile
              variant="compact"
              label={
                <>
                  {summaryCards.priorYear} at Wk {summaryCards.currentWeekNumber}
                  {priorityDayMark}
                  {basesMark}
                </>
              }
              value={formatCount(summaryCards.priorAtWeek)}
            />
            <StatTile
              variant="compact"
              label={
                <>
                  vs {summaryCards.priorYear}
                  {basesMark}
                </>
              }
              valueInk={deltaColorClass(summaryCards.delta)}
              value={
                deltaPending && summaryCards.delta != null ? (
                  <span className={PRIORITY_DAY_PENDING_CLASS}>{PRIORITY_DAY_PENDING}</span>
                ) : summaryCards.delta != null ? (
                  formatSignedCount(summaryCards.delta)
                ) : (
                  '—'
                )
              }
            />
            <StatTile
              variant="compact"
              label={<>{summaryCards.priorYear} Final</>}
              value={formatCount(summaryCards.priorFinal)}
            />
            <StatTile
              variant="compact"
              label="Cancelled to Date"
              value={formatCount(summaryCards.cancelledToDate)}
              sub={data.live ? `${storedWhen} count (not live)` : undefined}
            />
            <StatTile
              variant="compact"
              label={
                <>
                  {summaryCards.priorYear} Cancelled at Wk {summaryCards.currentWeekNumber}
                  {priorityDayMark}
                </>
              }
              value={formatCount(summaryCards.priorCancelledAtWeek)}
            />
          </div>
        )}

        {pageNotes.length > 0 && <DefinitionNotes notes={pageNotes} />}

        {/* Enrollment Velocity Chart */}
        <ChartFrame
          body="block"
          head="tight"
          tour="velocity-chart"
          title={
            <>
              {VIEW_MODE_LABELS[viewMode]} Enrollment - {currentYear}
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
                    shape={viewMode === 'delta' ? 'line' : 'band'}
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
          {viewMode === 'delta'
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
            {viewMode === 'delta' ? (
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
                    value: Y_AXIS_LABELS[viewMode],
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
                          dataKey={`weekly_new_${series.key}`}
                          name={`New ${series.label} ${currentYear}`}
                          stroke={series.color}
                          strokeWidth={3}
                          dot={<PartialWeekDot />}
                          activeDot={{ r: 5 }}
                          connectNulls={false}
                        />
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
                      </Fragment>
                    ))}
                    {/* Prior year gender delta (first prior year only) */}
                    {controls.selectedPriorYears.slice(0, 1).map((year) =>
                      genderSeries.map((series) => (
                        <Fragment key={`${year}-${series.key}`}>
                          <Line
                            type="monotone"
                            dataKey={`weekly_new_${series.key}_${year}`}
                            name={`New ${series.label} ${year}`}
                            stroke={series.color}
                            strokeWidth={2}
                            strokeDasharray="5 5"
                            dot={false}
                            opacity={0.5}
                            connectNulls={false}
                          />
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
                        </Fragment>
                      ))
                    )}
                  </>
                ) : (
                  <>
                    {/* Current year lines */}
                    <Line
                      type="monotone"
                      dataKey="weekly_new"
                      name={`New ${currentYear}`}
                      stroke={CHART_HUE.mint}
                      strokeWidth={3}
                      dot={<PartialWeekDot />}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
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

                    {/* Prior year lines (dashed) */}
                    {data.prior_years.map((py) => (
                      <Fragment key={py.year}>
                        <Line
                          type="monotone"
                          dataKey={`weekly_new_${py.year}`}
                          name={`New ${py.year}`}
                          stroke={CHART_HUE.mintSoft}
                          strokeWidth={2}
                          strokeDasharray="5 5"
                          dot={false}
                          opacity={0.7}
                          connectNulls={false}
                        />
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
                    value: Y_AXIS_LABELS[viewMode],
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
                        dataKey={
                          viewMode === 'gross'
                            ? `gross_enrolled_${series.key}`
                            : `enrolled_${series.key}`
                        }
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
                            dataKey={
                              viewMode === 'gross'
                                ? `gross_enrolled_${series.key}_${year}`
                                : `enrolled_${series.key}_${year}`
                            }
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
                    {/* Combined: single enrollment line */}
                    <Line
                      type="monotone"
                      dataKey={viewMode === 'gross' ? 'gross_enrolled' : 'enrolled'}
                      name={String(currentYear)}
                      stroke={CURRENT_LINE}
                      strokeWidth={3}
                      dot={false}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                    {liveShown && (
                      // PR 5b (#105, #108): dashed from the 3 a.m. point (solid) to the live point (hollow).
                      // Drawn as reference marks, not data, so the chart's rows, tooltip and zoom stay the
                      // line's own; the empty Line only names the dashed segment in the legend.
                      <Line
                        dataKey="live"
                        name={liveLineName(storedWhen)}
                        stroke={CURRENT_LINE}
                        strokeWidth={3}
                        strokeDasharray="4 3"
                        legendType="plainline"
                        tooltipType="none"
                        isAnimationActive={false}
                        dot={false}
                        activeDot={false}
                      />
                    )}
                    {liveShown && (
                      <ReferenceLine
                        segment={[
                          { x: live.storedDay, y: live.stored },
                          { x: live.x, y: live.enrolled },
                        ]}
                        stroke={CURRENT_LINE}
                        strokeWidth={3}
                        strokeDasharray="4 3"
                        ifOverflow="extendDomain"
                      />
                    )}
                    {liveShown && (
                      <ReferenceDot
                        x={live.storedDay}
                        y={live.stored}
                        r={4}
                        fill={CURRENT_LINE}
                        stroke="none"
                      />
                    )}
                    {liveShown && (
                      <ReferenceDot
                        x={live.x}
                        y={live.enrolled}
                        ifOverflow="extendDomain"
                        shape={velocityLiveDot({
                          color: CURRENT_LINE,
                          lines: liveLabelLines(
                            live,
                            summaryCards?.priorYear != null
                              ? { year: summaryCards.priorYear, value: summaryCards.priorAtWeek }
                              : undefined
                          ),
                          anchor: liveAnchor,
                        })}
                      />
                    )}
                    {/* Prior year lines */}
                    {data.prior_years.map((py, i) => (
                      <Line
                        key={py.year}
                        type="monotone"
                        dataKey={
                          viewMode === 'gross' ? `gross_enrolled_${py.year}` : `enrolled_${py.year}`
                        }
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

        {paceUnavailableLine && comparisonYear != null && chartData.sortedBySession.length > 1 && (
          <p className="text-muted-foreground text-sm">{paceUnavailableLine}</p>
        )}

        {pace && comparisonYear != null && chartData.sortedBySession.length > 1 && (
          <VelocityPaceCard
            model={pace}
            year={currentYear}
            priorYear={comparisonYear}
            basis={data.prior_basis === 'final' ? 'final' : 'same_point'}
            firstNoteN={pageNotes.length + 1}
            fold={controls.paceFold}
            onFold={controls.setPaceFold}
            pending={deltaPending && data.prior_basis !== 'final'}
          />
        )}

        {/* Per-Session Breakdown */}
        {chartData.sortedBySession.length > 1 && (
          <Card pad="4">
            <h3 className="text-foreground mb-4 text-base font-semibold">By Session</h3>
            <SessionBreakdownTable
              sortedBySession={chartData.sortedBySession}
              priorSessionMap={chartData.priorSessionMap}
              columns={sessionColumns}
              exportFile={csvFilename(currentYear, 'Trends velocity by session')}
            />
          </Card>
        )}

        {/* Week-over-Week Delta Table */}
        <Card className="overflow-hidden">
          <div className={TABLE_LOOK.report.headBar}>
            <h3 className="text-foreground text-base font-semibold">
              Week-over-Week Enrollment Changes
            </h3>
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
