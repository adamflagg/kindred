/**
 * VelocityPage - when applications come in, week by week, against earlier seasons.
 *
 * Two views, two questions (owner, 2026-12-22): Applications (everyone who applied, each camper once, on the day they
 * applied) and Enrolled (the camper-sessions enrolled on each day, as Session fill and Forecast count them). Every
 * figure on the page reads the view that is open, and neither count is ever taken from the other. The chart draws
 * either one as a running total or week by week (Weekly Delta).
 *
 * Shows (owner's pick A, 2026-12-26):
 * - The seasons (`VelocitySeasons`): what the page says first, one chart (running total, ahead or behind, week by week)
 *   and a table beside it with every ticked season's figures on the day pointed at
 * - By session, with the change against the comparison year as a bar (rulings #92 to #102, DELTA-PACE)
 * - Week by week, a table of every week
 */

import { FileNotes } from '../../../components/metrics/fileNotes'
import { notComparedInFiles } from '../../../utils/notCompared'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import { formatCount, formatSignedCount } from '../../../utils/numberFormat'
import { useMemo, useState } from 'react'
import { useVelocity } from '../../../hooks/useVelocity'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useVelocityControls } from '../../../hooks/useVelocityControls'
import { useVelocityChartData } from '../../../hooks/useVelocityChartData'
import type { SessionColumnDef, DeltaColumnDef, VelocityCount } from '../../../components/velocity'
import {
  SessionBreakdownTable,
  WeeklyDeltaTable,
  countOf,
  priorSessionCount,
  vsPriorSamePoint,
  cancelledIn,
  comparedLatest,
  priorSameWeek,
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
import { VelocityGenderNotes } from '../../../components/velocity/VelocityGenderNotes'
import { VelocitySeasons } from '../../../components/velocity/VelocitySeasons'
import { PaceChips, PaceLines, SessionChange } from '../../../components/velocity/SessionPace'
import { notComparedNotes } from '../../../components/velocity/seasonView'
import type { SeasonView } from '../../../components/velocity/seasonView'
import { useVelocityPace } from '../../../components/velocity/useVelocityPace'
import { AddedInLine } from '../../../components/metrics/AddedInLine'
import { ComparedWithLine } from '../../../components/velocity/ComparedWithLine'
import { addedInRows, breakdownOf, rowsAndPicked } from '../../../components/velocity/addedIn'
import { velocitySessionName } from '../../../components/velocity/velocitySessionName'
import type { PriorAt } from '../../../components/velocity/addedIn'
import { lengthExport, lengthTotal } from '../../../components/velocity/lengthTotal'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { genderNote } from '../../../components/metrics/genderNotes'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { Chip } from '../../../kit/Chip'
import { DELTA_INK, deltaInk } from '../../../utils/deltaTokens'
import { changeArrow } from '../../../utils/retentionCompare'
import { samePointUnavailableLine } from '../../../utils/samePointUnavailable'
import { EmptyPanel, LoadingBlock } from '../../../kit/States'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { KIT_SMALL } from '../../../kit/tokens'
import { Card } from '../../../kit/CardSurface'

const COUNTS: Record<VelocityCount, { label: string; note: DefinitionNote }> = {
  applications: {
    label: 'Applications',
    note: {
      n: 1,
      text: "Applications: everyone who applied, each camper once, from the day the family sent the application in. Campers who are waitlisted, not approved yet or since cancelled all count. An unfinished registration doesn't. In By session a camper counts once in each session they applied to, so the rows can add up to more than the total.",
    },
  },
  enrolled: {
    label: 'Enrolled',
    note: {
      n: 2,
      text: 'Enrolled: camper-sessions with a confirmed spot, from the day the office enrolled them until the day they cancelled, as Session fill and Forecast count them. A camper in two sessions counts twice. Waitlisted campers and campers not approved yet are not in it. Cancelled counts the spots given up, as the Cancellations page does.',
    },
  },
}

function deltaColorClass(value: number | null): string {
  return deltaInk(value ?? 0, 'up-good')
}

export default function VelocityPage() {
  const csvFile = useCsvFilename()
  const { pickedSessions, sessionTypesParam, sessions, durationParam } = useMetricsSession()
  const { currentYear, availableYears } = useCurrentYear()
  const controls = useVelocityControls(availableYears, currentYear)
  const [count, setCount] = useState<VelocityCount>('applications')
  const enrolledView = count === 'enrolled'
  const { label: countLabel, note: countNote } = COUNTS[count]

  const { data, isLoading, error, refetch, isPlaceholderData } = useVelocity(currentYear, {
    sessionCmId: pickedSessions,
    compareYears: controls.selectedPriorYears,
    sessionTypes: sessionTypesParam,
    splitByGender: controls.splitByGender,
    genderBasis: controls.genderBasis,
    duration: durationParam,
  })

  // While the next length loads the page shows the last answer, so its words keep the length that one is for
  const [answered, setAnswered] = useState(durationParam)
  if (!isPlaceholderData && answered !== durationParam) setAnswered(durationParam)

  const chartData = useVelocityChartData(data, sessions, {
    metric: 'enrollment',
    splitByGender: controls.splitByGender,
    selectedPriorYears: controls.selectedPriorYears,
  })
  const { phaseLines, comparisonYear } = chartData
  // #3207 PR 12: who is ahead, from the By session table's own rows and prior lookup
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
    count,
    isApart
  )
  // MG-8: dates that can't be used are no comparison, said in one line under By session
  const paceUnavailableLine = samePointUnavailableLine(currentYear, data)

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
            count,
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
      count,
      selectedPriorYears,
      comparisonYear,
      splitByGender,
      genderSeries,
      dailyChartData,
      weeklyChartData,
    ]
  )

  // Map week_number -> its PhaseMarkers for table badge lookup (page-specific): two can open in one week
  const phaseByWeek = useMemo(() => {
    const map = new Map<number, typeof phaseLines>()
    for (const phase of phaseLines) {
      map.set(phase.weekNumber, [...(map.get(phase.weekNumber) ?? []), phase])
    }
    return map
  }, [phaseLines])

  // The comparison year's figures for the tables, the ones the seasons table shows at rest
  const summaryCards = useMemo(() => {
    if (!data) return null
    const currentWeekly = data.combined.weekly
    if (!currentWeekly.length) return null

    const currentLatest = currentWeekly.at(-1)
    if (!currentLatest) return null
    const currentMaxWeek = currentLatest.week_number
    const current = countOf(currentLatest, count)

    // One comparison year for every figure (#3209). The backend omits a prior year that has no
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

    const delta = vsPriorSamePoint(comparedLatest(data, comparisonYear, count), priorAtWeek)

    return {
      current,
      currentWeekNumber: currentMaxWeek,
      priorAtWeek,
      priorFinal,
      priorYear,
      delta,
    }
  }, [data, comparisonYear, controls.selectedPriorYears, count])

  if (isLoading) {
    return <LoadingBlock>Loading velocity data...</LoadingBlock>
  }

  if (error && !data) {
    return <LoadError label="velocity" error={error} onRetry={() => void refetch()} />
  }

  if (!data || !seasonView || data.combined.weekly.length === 0) {
    return (
      <EmptyPanel
        title="No velocity data available."
        detail="Nobody has applied yet, or this season has no registration date."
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
  const latestWeek = data.combined.weekly.at(-1)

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
  // The same registration day while the season runs, final with final once it is over (#98)
  const paceOf = (session: VelocityCurve) =>
    pace?.rows.find((row) => row.cmId === session.session_cm_id)
  const changeOf = (session: VelocityCurve, prior: PriorYearSessionSummary | undefined) =>
    paceOf(session)?.change ?? vsPriorSamePoint(sessionNow(session), sessionPrior(prior))
  const sessionEnrolled = (session: VelocityCurve) => session.weekly.at(-1)?.enrolled ?? 0

  // A session compares with its match and what ran inside it; a length compares as one total (owner, 2026-12-22)
  const comparesSessions = hasPriorYear && !durationParam
  const lineAt: PriorAt = seasonOver ? 'final' : 'same_point'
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
      value: (session) =>
        `${velocitySessionName(session)}${comparesSessions && isApart(session.session_cm_id) ? ` (cancelled in ${String(comparisonYear)})` : ''}`,
      accessor: velocitySessionName,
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
            value: (session, priorSession) => changeOf(session, priorSession),
            accessor: (session, priorSession) => {
              // A session the comparison year has no match for is new, not missing data
              if (!priorSession && isApart(session.session_cm_id)) return '—'
              if (!priorSession && comparisonYear != null) {
                return (
                  <Chip shape="pill" tone="stone">
                    new
                  </Chip>
                )
              }
              const row = paceOf(session)
              if (pace && row) return <SessionChange row={row} scale={pace.scale} />
              const change = changeOf(session, priorSession)
              return (
                <span className={deltaColorClass(change)}>
                  {change != null ? formatSignedCount(change) : '—'}
                </span>
              )
            },
            className: pace ? 'text-left w-[250px]' : 'text-right',
            lowestFirst: true,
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
      accessor: () => null,
      exportOnly: true,
    },
  ]

  // Column definitions for weekly delta table. The prior year's figure is the same week's; the latest week, which
  // may still be running, reads the same registration day as the seasons table.
  const { priorWeekMap } = chartData
  const priorOf = (week: WeeklyDataPoint) =>
    priorWeekMap &&
    priorSameWeek(week, data.combined.weekly, priorWeekMap, summaryCards?.priorAtWeek, count)
  // Without what that year cancelled, where it cancelled something this season runs
  const besideWeeks = data.prior_years.find((py) => py.year === comparisonYear)?.beside?.weekly
  const comparedWeek = (week: WeeklyDataPoint) =>
    besideWeeks ? besideWeeks.find((w) => w.week_number === week.week_number) : week
  const vsPriorOf = (week: WeeklyDataPoint) => {
    const mine = comparedWeek(week)
    return vsPriorSamePoint(mine && countOf(mine, count), priorOf(week))
  }
  // Nothing comes off applications: only an enrolled camper-session can be cancelled
  const newInWeek = (week: WeeklyDataPoint) =>
    enrolledView ? week.weekly_enrolled : week.weekly_new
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
          onCount={setCount}
          duration={answered}
          drawnKey={`${String(currentYear)}:${String(data.year)}:${String(weeklyChartData.length)}`}
          notes={pageNotes}
          headlineNotes={[countNote.n, ...(genderNoteN === undefined ? [] : [genderNoteN])]}
          cancelledNoteN={COUNTS.enrolled.note.n}
          genderNotes={
            controls.splitByGender && (
              <VelocityGenderNotes
                basis={genderBasis}
                metric="enrollment"
                noteN={genderNoteN}
                seasons={fallbackSeasons}
              />
            )
          }
          addedIn={
            comparisonYear != null && !showBySession && addedIn.length > 0 ? (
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
                By session{comparesSessions && priorLabel ? `, against ${priorLabel}` : ''}
              </h3>
              {pace && <PaceChips counts={pace.counts} />}
            </div>
            <SessionBreakdownTable
              sortedBySession={chartData.sortedBySession}
              priorSessionMap={chartData.priorSessionMap}
              columns={sessionColumns}
              exportFile={csvFile(currentYear, 'Trends velocity by session')}
            />
            {paceUnavailableLine && comparisonYear != null && (
              <p className={`${KIT_SMALL} mt-2`}>{paceUnavailableLine}</p>
            )}
            {pace && comparisonYear != null && (
              <PaceLines
                model={pace}
                year={currentYear}
                priorYear={comparisonYear}
                over={seasonOver}
              />
            )}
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

        {/* Every week, the season's own */}
        <Card className="overflow-hidden">
          <div className={TABLE_LOOK.report.headBar}>
            <h3 className="text-foreground text-base font-semibold">Week by week</h3>
          </div>
          <WeeklyDeltaTable
            weeks={data.combined.weekly}
            priorWeekMap={priorWeekMap}
            columns={deltaColumns}
            firstWeeks={12}
            currentWeek={todayDayOffset != null ? latestWeek?.week_number : undefined}
            exportFile={csvFile(currentYear, 'Trends velocity weekly')}
            phaseByWeek={phaseByWeek}
          />
        </Card>
      </div>
    </Busy>
  )
  return <FileNotes value={notComparedInFiles(...notComparedNotes(seasonView))}>{page}</FileNotes>
}
