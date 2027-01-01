/**
 * Trends > Cancellations: when campers cancel, day by day, against earlier seasons (each on the day it was cancelled).
 *
 * Velocity's shape and parts (owner, 2026-12-26, 204); more is worse here, so more reads red and fewer green:
 * - The seasons (`VelocitySeasons`): what the page says first, the swaps, one chart (running total, more or fewer, week
 *   by week) and a table beside it with every ticked season's figures on the day pointed at
 * - Cancellations by session, with the change against the comparison year as a bar
 * - Cancellations week by week, a table of every week
 *
 * The answer carries its cancelled counts in `enrolled` (`metric=cancellation`), a week's own in `delta`.
 */

import { Chip } from '../../../kit/Chip'
import { FileNotes } from '../../../components/metrics/fileNotes'
import { notComparedInFiles } from '../../../utils/notCompared'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import { formatCount, formatSignedCount } from '../../../utils/numberFormat'
import { useEffect, useMemo } from 'react'
import { useVelocity } from '../../../hooks/useVelocity'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useVelocityControls } from '../../../hooks/useVelocityControls'
import { useVelocityChartData } from '../../../hooks/useVelocityChartData'
import type { SessionColumnDef, DeltaColumnDef } from '../../../components/velocity'
import {
  SessionBreakdownTable,
  WeeklyDeltaTable,
  priorSessionCount,
  priorWeeksToDate,
  vsPriorSamePoint,
  cancelledIn,
  comparedLatest,
} from '../../../components/velocity'
import type {
  PriorYearSessionSummary,
  VelocityCurve,
  WeeklyDataPoint,
} from '../../../types/velocity'
import type { DefinitionNote } from '../../../kit/DefinitionNotes'
import {
  sessionGenderCount,
  velocityFallbackSeasons,
  velocityGenderSeries,
} from '../../../components/velocity/velocityGenderSeries'
import { VelocitySeasons } from '../../../components/velocity/VelocitySeasons'
import { PaceChips, PaceLines, SessionChange } from '../../../components/velocity/SessionPace'
import { hasNoHistory, notComparedNotes } from '../../../components/velocity/seasonView'
import type { SeasonView } from '../../../components/velocity/seasonView'
import { useVelocityPace } from '../../../components/velocity/useVelocityPace'
import { AddedInLine } from '../../../components/metrics/AddedInLine'
import { ComparedWithLine } from '../../../components/velocity/ComparedWithLine'
import { addedInRows, breakdownOf, rowsAndPicked } from '../../../components/velocity/addedIn'
import { velocitySessionName } from '../../../components/velocity/velocitySessionName'
import type { PriorAt } from '../../../components/velocity/addedIn'
import { lengthExport, lengthTotal } from '../../../components/velocity/lengthTotal'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { VelocityGenderNotes } from '../../../components/velocity/VelocityGenderNotes'
import { historyGapNotes } from '../../../components/velocity/velocityHistoryGap'
import { genderNote } from '../../../components/metrics/genderNotes'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { deltaInk } from '../../../utils/deltaTokens'
import { EmptyPanel, LoadingBlock } from '../../../kit/States'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { KIT_SMALL } from '../../../kit/tokens'
import { Card } from '../../../kit/CardSurface'

/** Inverted delta color: more cancellations = red (bad), fewer = green (good). */
function invertedDeltaColorClass(value: number | null): string {
  return deltaInk(value ?? 0, 'up-bad')
}

export default function CancellationVelocityPage() {
  const csvFile = useCsvFilename()
  const { pickedSessions, sessionTypesParam, sessions, durationParam } = useMetricsSession()
  const { currentYear, availableYears } = useCurrentYear()
  const controls = useVelocityControls(availableYears, currentYear)

  const { data, isLoading, error, refetch, isPlaceholderData } = useVelocity(currentYear, {
    sessionCmId: pickedSessions,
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
  const isApart = useMemo(
    () => (data ? cancelledIn(data, comparisonYear, sessions) : () => false),
    [data, comparisonYear, sessions]
  )
  const pace = useVelocityPace(
    data,
    chartData.sortedBySession,
    chartData.priorSessionMap,
    comparisonYear,
    durationParam,
    'cancelled',
    isApart
  )

  // #2898 answer #78: Boys / Girls on the Gender field, one line and column per identity group on identity,
  // as the response was built (never ahead of it while a new basis loads).
  const genderSeries = useMemo(() => velocityGenderSeries(data), [data])
  const { dailyChartData, weeklyChartData } = chartData
  const { selectedPriorYears, splitByGender } = controls
  const seasonView = useMemo<SeasonView | null>(
    () =>
      data
        ? {
            data,
            count: 'cancelled',
            selectedYears: selectedPriorYears,
            comparisonYear,
            split: splitByGender,
            genderSeries,
            daily: dailyChartData,
            weekly: weeklyChartData,
          }
        : null,
    [
      data,
      selectedPriorYears,
      comparisonYear,
      splitByGender,
      genderSeries,
      dailyChartData,
      weeklyChartData,
    ]
  )

  // The comparison year's figures for the tables, the ones the seasons table shows at rest
  const summaryCards = useMemo(() => {
    if (!data) return null
    const currentWeekly = data.combined.weekly
    if (!currentWeekly.length) return null

    const currentLatest = currentWeekly.at(-1)
    if (!currentLatest) return null
    const currentMaxWeek = currentLatest.week_number
    const currentCancelled = currentLatest.enrolled // repurposed as cancelled count

    // One comparison year for every figure (#3209). The backend omits a prior year that has no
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
    const delta = vsPriorSamePoint(comparedLatest(data, comparisonYear, 'cancelled'), priorAtWeek)

    return {
      currentCancelled,
      currentWeekNumber: currentMaxWeek,
      priorAtWeek,
      priorFinal,
      priorYear,
      delta,
      noHistory: priorYear !== null && hasNoHistory(data, priorYear),
    }
  }, [data, comparisonYear, controls.selectedPriorYears])

  // The default comparison year (the latest) with no records compares with nothing: it is
  // dropped and the page says so once. A year staff tick themselves is honoured, with its per-cell dashes.
  const defaultPrior = controls.implicitDefaultPrior
  const dropYear =
    defaultPrior !== null && !isPlaceholderData && data && hasNoHistory(data, defaultPrior)
      ? defaultPrior
      : null
  const { dropDefaultPrior } = controls
  useEffect(() => {
    if (dropYear !== null) dropDefaultPrior(dropYear)
  }, [dropYear, dropDefaultPrior])
  const droppedYear = controls.droppedDefaultPrior

  // While a new season loads, the last one's response is still here: an empty one says nothing about the new season
  if (isLoading || (isPlaceholderData && data.combined.weekly.length === 0)) {
    return <LoadingBlock>Loading cancellation data...</LoadingBlock>
  }

  if (error && !data) {
    return <LoadError label="cancellation" error={error} onRetry={() => void refetch()} />
  }

  if (!data || !seasonView || data.combined.weekly.length === 0) {
    return (
      <EmptyPanel
        title={
          data?.prior_unavailable_reason === 'no_registration_anchor'
            ? `${currentYear} has no registration dates set, so there are no cancellations to show.`
            : `No cancellations to show for ${currentYear} yet.`
        }
      />
    )
  }

  // Build gender breakdown lookup for session table
  const genderBreakdownMap = new Map(data.session_gender_breakdown.map((b) => [b.session_cm_id, b]))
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
  const latestWeek = data.combined.weekly.at(-1)

  // A session compares with its match and what ran inside it; a length compares as one total (owner, 2026-12-22)
  const comparesSessions = hasPriorYear && !durationParam
  const lineAt: PriorAt = data.prior_basis === 'final' ? 'final' : 'same_point'
  const addedIn =
    comparesSessions && comparisonYear != null
      ? addedInRows(
          rowsAndPicked(
            chartData.sortedBySession,
            pickedSessions,
            sessions,
            chartData.priorSessionMap,
            currentYear
          ),
          chartData.priorSessionMap,
          'enrolled',
          lineAt
        )
      : []
  const showBySession = chartData.sortedBySession.length > (durationParam ? 0 : 1)
  const sessionNow = (session: VelocityCurve) => session.weekly.at(-1)?.enrolled ?? 0
  const paceOf = (session: VelocityCurve) =>
    pace?.rows.find((row) => row.cmId === session.session_cm_id)
  // Same point last year, not last year's final (#3209 row 19)
  const changeOf = (session: VelocityCurve, prior: PriorYearSessionSummary | undefined) =>
    vsPriorSamePoint(session.weekly.at(-1)?.enrolled, prior?.enrolled_at_current_week)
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
      value: (session) =>
        `${velocitySessionName(session)}${comparesSessions && isApart(session.session_cm_id) ? ` (cancelled in ${String(comparisonYear)})` : ''}`,
      accessor: velocitySessionName,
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
      value: sessionNow,
      accessor: (session) => (
        <span className="text-red-600 dark:text-red-400">{formatCount(sessionNow(session))}</span>
      ),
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
            value: changeOf,
            accessor: (session, priorSession) => {
              // A session the comparison year has no match for is new, not missing data. A year
              // with no records has no sessions to match, so its rows read '—' (ruling 6).
              if (!priorSession && isApart(session.session_cm_id)) return '—'
              if (!priorSession && comparisonYear != null && !summaryCards?.noHistory) {
                return (
                  <Chip shape="pill" tone="stone" className="ml-1.5">
                    new
                  </Chip>
                )
              }
              const row = paceOf(session)
              if (pace && row) return <SessionChange row={row} scale={pace.scale} cancellations />
              const vsPrior = changeOf(session, priorSession)
              return (
                <span className={invertedDeltaColorClass(vsPrior)}>
                  {vsPrior != null ? formatSignedCount(vsPrior) : '—'}
                </span>
              )
            },
            className: pace ? 'text-left w-[250px]' : 'text-right',
          } satisfies SessionColumnDef,
        ]
      : []),
    ...(durationParam && hasPriorYear && summaryCards ? lengthExport(summaryCards) : []),
    {
      header: 'Weeks Tracked',
      value: (session) => session.weekly.length,
      accessor: () => null,
      exportOnly: true,
    },
  ]

  // The week still running reads last year at the same registration day as the seasons table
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

  const page = (
    <Busy
      busy={isPlaceholderData}
      what={String(currentYear)}
      steady
      refreshFailed={error !== null}
      onRetry={() => void refetch()}
    >
      <div className="space-y-6">
        <VelocitySeasons
          view={seasonView}
          controls={controls}
          drawnKey={`${String(currentYear)}:${String(data.year)}:${String(weeklyChartData.length)}`}
          notes={[...pageNotes, ...historyGap]}
          headlineNotes={[...pageNotes, ...historyGap].map((note) => note.n)}
          lead={
            <SwapNote
              cancelled={data.cancelled_to_date ?? 0}
              swaps={data.session_swap_count ?? 0}
              campersGone={data.departed_camper_count ?? 0}
            />
          }
          genderNotes={
            splitByGender && (
              <VelocityGenderNotes
                basis={genderBasis}
                metric="cancellation"
                noteN={genderNoteN}
                seasons={fallbackSeasons}
              />
            )
          }
          addedIn={
            droppedYear !== null && !hasPriorYear ? (
              <p className={KIT_SMALL}>{droppedYear} has no cancellation history.</p>
            ) : comparisonYear != null && !showBySession && addedIn.length > 0 ? (
              <AddedInLine
                rows={addedIn}
                year={currentYear}
                priorYear={comparisonYear}
                className=""
              />
            ) : null
          }
        />

        {showBySession && (
          <Card pad="4">
            <div className="mb-1 flex flex-wrap items-baseline gap-3">
              <h3 className="text-foreground text-base font-semibold">
                Cancellations by session
                {comparesSessions && priorLabel ? `, against ${priorLabel}` : ''}
              </h3>
              {pace && <PaceChips counts={pace.counts} cancellations />}
            </div>
            <SessionBreakdownTable
              sortedBySession={chartData.sortedBySession}
              priorSessionMap={chartData.priorSessionMap}
              columns={sessionColumns}
              exportFile={csvFile(currentYear, 'Trends cancellation velocity by session')}
            />
            {pace && comparisonYear != null && (
              <PaceLines
                model={pace}
                year={currentYear}
                priorYear={comparisonYear}
                over={false}
                cancellations
              />
            )}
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

        <Card className="overflow-hidden">
          <div className={TABLE_LOOK.report.headBar}>
            <h3 className="text-foreground text-base font-semibold">Cancellations week by week</h3>
          </div>
          <WeeklyDeltaTable
            weeks={data.combined.weekly}
            priorWeekMap={priorWeekMap}
            columns={deltaColumns}
            firstWeeks={12}
            currentWeek={todayDayOffset != null ? latestWeek?.week_number : undefined}
            exportFile={csvFile(currentYear, 'Trends cancellation velocity weekly')}
          />
        </Card>
      </div>
    </Busy>
  )
  return <FileNotes value={notComparedInFiles(...notComparedNotes(seasonView))}>{page}</FileNotes>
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
    <p data-testid="swap-note" className="mb-1 text-[13px]">
      <span className="font-medium text-amber-800 dark:text-amber-300">{lead}</span>
      <span className="text-muted-foreground">
        {` ${moved}`}
        {others > 0 && ` ${rest}`}
      </span>
    </p>
  )
}
