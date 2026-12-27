/**
 * Analytics › Registration › Forecast: enrollment against the budget goals and the two seasons before, by session as
 * Today compares them, At Camp by program length below, and new campers and boys last (owner, 2026-12-22). A picked week
 * reads every table on that day; Day 1 of an opening reads each season at the end of the day after its own. A length
 * picked is a plain filter, as on Today (owner, 2026-12-23): both tables stay, cut to its rows, and no row's figure moves.
 */
import { Fragment, useState, useMemo } from 'react'
import { formatCount, formatPercent } from '../../../utils/numberFormat'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useForecast, useForecastPrograms } from '../../../hooks/useForecast'
import { metricsFilter } from '../../../hooks/useMetrics'
import { useWaitingForApproval } from '../../../hooks/useWaitingForApproval'
import { useWeekOptions } from '../../../hooks/useWeekOptions'
import type { ForecastPoint } from '../../../types/forecast'
import { SnapshotDateSelector } from '../../../components/metrics/SnapshotDateSelector'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  sortSessionDataByCampThenQuest,
} from '../../../utils/sessionUtils'
import { listedSessionName } from '../../../utils/sessionName'
import { LENGTH_SESSION_TYPES } from '../../../utils/sessionTypePredicates'
import { buildForecastSections } from '../../../utils/forecastUtils'
import { noProgramIn } from '../../../utils/noProgramIn'
import { resolveWeekOffset } from '../../../utils/resolveWeekOffset'
import { formatLongDate } from '../../../kit/dates'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { useTableSort } from '../../../hooks/useTableSort'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { csvFilename } from '../../../components/metrics/exportFilename'
import { EmptyPanel, LoadingBlock, StateLine } from '../../../kit/States'
import { WaitingLine, WaitingScope } from '../../../kit/WaitingLine'
import { pctColor } from './forecastFormat'
import {
  PRIOR_FIELDS,
  SUMMER_TOTAL,
  countsLessThanEnrolled,
  maxCountsLessThanEnrolled,
  forecastCsvHeaders,
  forecastCsvRows,
  forecastSortValue,
  type ForecastField,
  type SectionInView,
} from './forecastRows'
import { ForecastFrame, ForecastHeading, ForecastNotes, type ForecastRead } from './forecastParts'
import { ForecastLengthTable } from './ForecastLengthTable'
import { ForecastPrograms } from './ForecastPrograms'
import { csvBasisOf, programCsvRows, sectionsOf } from './forecastPrograms'
import { ForecastSessionNotes, GoalCountNote, MaxCountNote } from './ForecastSessionNotes'
import { ForecastSessionTable, SessionRow } from './ForecastSessionTable'

export default function ForecastPage() {
  const { currentYear, availableYears } = useCurrentYear()
  const {
    selectedSessionCmId,
    selectedTeenType,
    selectedDuration,
    sessionTypesParam,
    viewMode,
    sessions: metricsSessions,
  } = useMetricsSession()
  const [picked, setPicked] = useState<ForecastPoint>(null)
  const sort = useTableSort<ForecastField>('name')
  const { data: weekOptions, isPending: optionsPending } = useWeekOptions(currentYear)

  // Always know "today's week" from the latest (current) season — React Query
  // deduplicates when currentYear === latestYear, so no extra fetch in that case
  const latestYear = Math.max(0, ...availableYears)
  const { data: latestYearOptions = [] } = useWeekOptions(latestYear)
  const todayWeek = latestYearOptions.find((o) => o.is_today)?.week_number ?? null

  // Where the pick lands in this season; undefined when it stands. Only once the season's weeks have loaded: while they
  // load, or when they fail to, the pick is kept. Set while drawing, so once they are known another season's day is never
  // asked for
  const moved = weekOptions && resolveWeekOffset(picked, weekOptions, todayWeek)
  if (moved !== undefined) setPicked(moved)
  // An opening picked in another season is asked for only once this one is known to have it
  const offered =
    typeof picked !== 'string' || (weekOptions ?? []).some((o) => o.opening === picked)
  const point = offered ? picked : null

  // A length is camp sessions only, as on Today: a teen program's length changes apart from camp's. A link can name a
  // session or a teen program beside a length; the filter's label reads that one, so the page does too
  const length = selectedSessionCmId !== null || selectedTeenType ? null : selectedDuration
  const byLength = Boolean(length)
  const { data, isLoading, error, refetch, isPlaceholderData } = useForecast(currentYear, {
    sessionCmId: selectedSessionCmId,
    sessionTypes: byLength ? LENGTH_SESSION_TYPES.join(',') : sessionTypesParam,
    point,
    duration: length,
    hold: !offered && optionsPending,
  })

  // The weekend and Bay Area programs stand below all of summer, so no narrower pick shows them
  const allSummer =
    viewMode === 'all' && selectedSessionCmId === null && !selectedTeenType && !selectedDuration
  const programs = useForecastPrograms(
    currentYear,
    point,
    allSummer && (offered || !optionsPending)
  )

  // Beside today's count only: a past week does not rise. A picked session lists every part, so all are counted
  const waiting = useWaitingForApproval(
    currentYear,
    {
      ...metricsFilter({
        sessionTypes: byLength ? LENGTH_SESSION_TYPES.join(',') : sessionTypesParam,
        sessionCmId: selectedSessionCmId,
        duration: length,
      }),
      ...(selectedSessionCmId === null ? {} : { allParts: true }),
    },
    data?.prior_basis === 'same_point' && data.day_offset === null
  )

  // Build lookups for camp-then-quest sorting from the session context
  const dateLookup = useMemo(() => buildSessionDateLookup(metricsSessions), [metricsSessions])
  const typeLookup = useMemo(() => buildSessionTypeLookup(metricsSessions), [metricsSessions])

  // Sort sessions: camp chronologically, then quests chronologically
  const allSessions = useMemo(
    () => (data ? sortSessionDataByCampThenQuest(data.sessions, dateLookup, typeLookup) : []),
    [data, dateLookup, typeLookup]
  )

  if (isLoading) {
    return <LoadingBlock>Loading forecast data...</LoadingBlock>
  }

  if (error && !data) {
    return <LoadError label="forecast" error={error} onRetry={() => void refetch()} />
  }

  if (!data) return null

  const lengths = data.lengths ?? null
  const { duration } = data
  // A picked length this year does not run can still have last year's figure, in its row by length
  const lengthAlone =
    data.sessions.length === 0 && duration != null && (lengths?.rows.length ?? 0) > 0

  const shown = allSummer ? (programs.data ?? null) : null
  const withPrograms = shown !== null && sectionsOf(shown).length > 0
  // No summer session yet: the programs below still show, or say they are loading or failed
  const noSummer = data.sessions.length === 0 && !lengthAlone
  const nothing = noSummer && (
    <EmptyPanel title="No forecast data available for the selected filters" />
  )
  if (noSummer && !withPrograms && !(allSummer && (programs.isLoading || programs.error)))
    return nothing

  const { grand_total } = data
  // MG-8: a season whose registration dates can't be used has no comparison: the prior columns go.
  // Forecast has no compare control, so it says nothing about it (no "No comparison" line).
  const showPrior = data.prior_basis !== 'unavailable'
  const read: ForecastRead = {
    year: currentYear,
    priorBasis: data.prior_basis,
    showPrior,
    hasPriorDay: !data.opening || data.prior_as_of_date != null,
    picked: data.duration ?? null,
    short: (name) => listedSessionName(name, data.session_types ?? {}),
  }

  const sections: SectionInView[] = buildForecastSections(allSessions, data).map((section) => {
    const outside = showPrior ? section.outside : []
    // One session picked needs no total, so nothing to add up to
    const lines = section.groups.length + (selectedSessionCmId === null ? outside.length : 0)
    const withTotal = lines >= 2
    return {
      ...section,
      // One length's sessions are only part of At Camp
      label: duration ? 'Total' : section.label,
      outside: withTotal ? outside : [],
      withTotal,
      // A cabin stays under its session. MG-8: a sort left on a prior column that is no longer shown leaves the rows in
      // order.
      groups: sort.apply(section.groups, ({ session }, field) =>
        !showPrior && PRIOR_FIELDS.has(field) ? null : forecastSortValue(session, field)
      ),
    }
  })
  const showSectionHeadings = sections.length >= 2
  const showGrandTotal = sections.length >= 2 && selectedSessionCmId === null
  // The two tables compare the picked length two ways, so each heading says its own
  const earlier = `${String(currentYear - 1)} and ${String(currentYear - 2)}`
  const compares =
    duration && showPrior
      ? {
          session: `each session beside its own match in ${earlier}`,
          length: `every ${duration} session beside every one in ${earlier}`,
        }
      : null
  const lengthTable = lengths && (
    <ForecastLengthTable
      lengths={lengths}
      read={read}
      heading={showSectionHeadings ? 'At Camp by program length' : 'By program length'}
      compares={compares?.length ?? null}
      hasCabins={sections.some(
        (s) => s.key === 'camp' && s.groups.some((g) => g.cabins.length > 0)
      )}
      pastWeek={data.day_offset !== null}
    />
  )
  // The goal's total compares only the sessions that have one, as Today's does; Enrolled stays everyone
  const headlineEnrolled = grand_total.goal_enrolled ?? grand_total.enrolled
  const everySession = sections.flatMap((s) => s.groups.map((g) => g.session))
  const grandNotes = showGrandTotal
    ? [
        ...(countsLessThanEnrolled(grand_total)
          ? [{ key: 'goal-total', text: <GoalCountNote total={grand_total} rows={everySession} /> }]
          : []),
        ...(maxCountsLessThanEnrolled(grand_total)
          ? [{ key: 'max-total', text: <MaxCountNote total={grand_total} rows={everySession} /> }]
          : []),
      ]
    : []
  const csvColumns = {
    withSection: showSectionHeadings || withPrograms,
    showPrior,
    withInfants: withPrograms,
  }

  return (
    <Busy
      busy={isPlaceholderData || (allSummer && programs.isPlaceholderData)}
      what={String(currentYear)}
      refreshFailed={error !== null || (shown !== null && programs.error !== null)}
      onRetry={() => {
        if (error) void refetch()
        if (programs.error) void programs.refetch()
      }}
    >
      <WaitingScope on={waiting !== null} className="space-y-6">
        <div data-tour="reg-forecast-snapshot">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="text-lg font-semibold">Enrollment Forecast</h2>
            {grand_total.participant_goal !== null && grand_total.participant_goal > 0 && (
              <span className="text-muted-foreground text-sm">
                <span className="text-foreground font-medium">
                  {formatCount(headlineEnrolled)}/{formatCount(grand_total.participant_goal)}
                </span>
                {headlineEnrolled === grand_total.enrolled
                  ? ' enrolled'
                  : ' enrolled in sessions with a goal'}
                {grand_total.pct_of_goal !== null && (
                  <span className={`ml-1 font-medium ${pctColor(grand_total.pct_of_goal)}`}>
                    ({formatPercent(grand_total.pct_of_goal)} of goal)
                  </span>
                )}
              </span>
            )}
            <div className="ml-auto flex items-center gap-3">
              <TableExportButtons
                filename={csvFilename(currentYear, 'Enrollment Forecast')}
                headers={forecastCsvHeaders(
                  csvBasisOf(data.prior_basis, shown),
                  csvColumns.withSection,
                  withPrograms
                )}
                rows={[
                  ...forecastCsvRows(sections, {
                    ...csvColumns,
                    year: currentYear,
                    grandTotal: showGrandTotal ? grand_total : null,
                  }),
                  ...(shown ? programCsvRows(shown, csvColumns) : []),
                ]}
                waitingFor={
                  allSummer && shown === null ? 'the weekend and Bay Area programs' : null
                }
              />
              <div data-app-chrome>
                <SnapshotDateSelector
                  point={point}
                  onPointChange={setPicked}
                  weekOptions={weekOptions ?? []}
                />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-muted-foreground text-sm">
              {data.opening && data.as_of_date
                ? `Enrollment through ${formatLongDate(data.as_of_date)}, the day after ${data.opening} registration opened.${
                    data.prior_as_of_date
                      ? ` Prior Yr is through ${formatLongDate(data.prior_as_of_date)}.`
                      : ''
                  }`
                : typeof point === 'number'
                  ? `Enrollment at Week ${data.week_number ?? Math.floor(point / 7)} (${point} days after priority reg)`
                  : `Budget goals and revenue projections for ${currentYear}`}
            </p>
            <WaitingLine count={waiting} />
          </div>
        </div>

        {/* Section tables */}
        <div className="space-y-6" data-tour="reg-forecast-table">
          {nothing}
          {lengthAlone && (
            <>
              <div>
                <ForecastHeading>By session</ForecastHeading>
                <StateLine as="div">
                  {noProgramIn(duration, currentYear, data.length_teens_only)}
                </StateLine>
              </div>
              {lengthTable}
            </>
          )}
          {sections.map((section) => (
            <Fragment key={section.key}>
              <div>
                {showSectionHeadings ? (
                  <ForecastHeading>{section.label}</ForecastHeading>
                ) : (
                  lengths && (
                    <ForecastHeading compares={compares?.session ?? null}>
                      By session
                    </ForecastHeading>
                  )
                )}
                <ForecastSessionTable section={section} read={read} sort={sort} />
                <ForecastSessionNotes section={section} read={read} />
              </div>
              {section.key === 'camp' && lengthTable}
            </Fragment>
          ))}

          {/* Summer total (standalone row when 2+ sections visible) */}
          {showGrandTotal && (
            <ForecastFrame>
              <tbody>
                <SessionRow row={grand_total} name={SUMMER_TOTAL} kind="total" read={read} />
              </tbody>
            </ForecastFrame>
          )}
          <ForecastNotes testId="forecast-total-notes" notes={grandNotes} />
          {shown && <ForecastPrograms data={shown} summerBasis={data.prior_basis} />}
          {allSummer && programs.isLoading && (
            <LoadingBlock>Loading weekend and Bay Area programs...</LoadingBlock>
          )}
          {allSummer && programs.error && !shown && (
            <LoadError
              label="weekend and Bay Area"
              error={programs.error}
              onRetry={() => void programs.refetch()}
            />
          )}
        </div>
      </WaitingScope>
    </Busy>
  )
}
