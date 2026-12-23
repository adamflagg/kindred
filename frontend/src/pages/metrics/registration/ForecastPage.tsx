/**
 * Analytics › Registration › Forecast: enrollment against the budget goals and the two seasons before, by session as
 * Today compares them, At Camp by program length below, and new campers and boys last (owner, 2026-12-22). A picked week
 * reads every table on that day; Day 1 of an opening reads each season at the end of the day after its own. With a
 * length picked the page compares that length alone, as Today does, so the other two tables go.
 */
import { Fragment, useState, useMemo, useEffect } from 'react'
import { formatCount, formatPercent } from '../../../utils/numberFormat'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useForecast } from '../../../hooks/useForecast'
import { useWeekOptions } from '../../../hooks/useWeekOptions'
import type { ForecastPoint } from '../../../types/forecast'
import { SnapshotDateSelector } from '../../../components/metrics/SnapshotDateSelector'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  sortSessionDataByCampThenQuest,
} from '../../../utils/sessionUtils'
import { AT_CAMP_TYPES } from '../../../utils/sessionTypePredicates'
import { buildForecastSections } from '../../../utils/forecastUtils'
import { resolveWeekOffset } from '../../../utils/resolveWeekOffset'
import { formatLongDate } from '../../../kit/dates'
import { DefinitionNotes } from '../../../kit/DefinitionNotes'
import {
  PRIORITY_DAY_NOTES,
  isPriorityDayOffset,
  readsThroughNextDay,
} from '../../../utils/priorityDay'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { useTableSort } from '../../../hooks/useTableSort'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { csvFilename } from '../../../components/metrics/exportFilename'
import { LoadingBlock, StateLine } from '../../../kit/States'
import { pctColor } from './forecastFormat'
import {
  PRIOR_FIELDS,
  countsLessThanEnrolled,
  forecastCsvHeaders,
  forecastCsvRows,
  forecastSortValue,
  type ForecastField,
  type SectionInView,
} from './forecastRows'
import { ForecastFrame, ForecastHeading, ForecastNotes, type ForecastRead } from './forecastParts'
import { ForecastLengthTable } from './ForecastLengthTable'
import { ForecastNewAndBoysTable } from './ForecastNewAndBoysTable'
import { ForecastSessionNotes, GoalCountNote } from './ForecastSessionNotes'
import { ForecastSessionTable, SessionRow } from './ForecastSessionTable'

export default function ForecastPage() {
  const { currentYear, availableYears } = useCurrentYear()
  const {
    selectedSessionCmId,
    selectedTeenType,
    selectedDuration,
    sessionTypesParam,
    sessions: metricsSessions,
  } = useMetricsSession()
  const [picked, setPicked] = useState<ForecastPoint>(null)
  const sort = useTableSort<ForecastField>('name')
  const { data: weekOptions = [], isPending: optionsPending } = useWeekOptions(currentYear)
  // An opening picked in another season is asked for only once this one is known to have it
  const offered = typeof picked !== 'string' || weekOptions.some((o) => o.opening === picked)
  const point = offered ? picked : null

  // Always know "today's week" from the latest (current) season — React Query
  // deduplicates when currentYear === latestYear, so no extra fetch in that case
  const latestYear = Math.max(0, ...availableYears)
  const { data: latestYearOptions = [] } = useWeekOptions(latestYear)
  const todayWeek = latestYearOptions.find((o) => o.is_today)?.week_number ?? null
  // Live mode (no week picked) reads at Today's offset in the selected season.
  const todayOffset = weekOptions.find((o) => o.is_today)?.day_offset ?? null

  // Remap week selection when year changes or todayWeek becomes known
  useEffect(() => {
    // For past seasons, wait until todayWeek is loaded before remapping
    const isPastSeason = !weekOptions.some((o) => o.is_today)
    if (isPastSeason && todayWeek === null) return

    const resolved = resolveWeekOffset(picked, weekOptions, todayWeek)
    if (resolved !== undefined) {
      setPicked(resolved)
    }
  }, [weekOptions, todayWeek]) // eslint-disable-line react-hooks/exhaustive-deps -- picked excluded to avoid feedback loop

  // A length is camp sessions only, as on Today: a teen program's length changes apart from camp's. A link can name a
  // session or a teen program beside a length; the filter's label reads that one, so the page does too
  const length = selectedSessionCmId !== null || selectedTeenType ? null : selectedDuration
  const byLength = Boolean(length)
  const { data, isLoading, error, refetch, isPlaceholderData } = useForecast(currentYear, {
    sessionCmId: selectedSessionCmId,
    sessionTypes: byLength ? AT_CAMP_TYPES.join(',') : sessionTypesParam,
    point,
    duration: length,
    hold: !offered && optionsPending,
  })

  // Build lookups for camp-then-quest sorting from the session context
  const dateLookup = useMemo(() => buildSessionDateLookup(metricsSessions), [metricsSessions])
  const typeLookup = useMemo(() => buildSessionTypeLookup(metricsSessions), [metricsSessions])

  // Sort sessions: camp chronologically, then quests chronologically
  const allSessions = useMemo(
    () => (data ? sortSessionDataByCampThenQuest(data.sessions, dateLookup, typeLookup) : []),
    [data, dateLookup, typeLookup]
  )

  if (isLoading) {
    return <LoadingBlock variant="pageMuted">Loading forecast data...</LoadingBlock>
  }

  if (error) {
    return <LoadError label="forecast" error={error} onRetry={() => void refetch()} />
  }

  if (!data) return null

  if (data.sessions.length === 0) {
    return (
      <StateLine tone="muted" as="div" className="flex items-center justify-center py-12">
        No forecast data available for the selected filters
      </StateLine>
    )
  }

  const { grand_total } = data
  // MG-8: a season whose registration dates can't be used has no comparison: the prior columns go.
  // Forecast has no compare control, so it says nothing about it (no "No comparison" line).
  const showPrior = data.prior_basis !== 'unavailable'
  const thisYearOffset = data.day_offset ?? todayOffset
  // Ruling 9: only the priority date itself waits a day for this year's data.
  const deltaPending = data.prior_basis === 'same_point' && isPriorityDayOffset(thisYearOffset)

  const read: ForecastRead = {
    year: currentYear,
    priorBasis: data.prior_basis,
    showPrior,
    deltaPending,
    priorityDay:
      data.prior_basis === 'same_point' &&
      readsThroughNextDay(thisYearOffset, data.prior_day_offset),
  }

  const sections: SectionInView[] = buildForecastSections(allSessions, data).map((section) => {
    const outside = showPrior ? section.outside : []
    // One session picked needs no total, so nothing to add up to
    const lines = section.groups.length + (selectedSessionCmId === null ? outside.length : 0)
    const withTotal = lines >= 2 || byLength
    return {
      ...section,
      outside: withTotal ? outside : [],
      withTotal,
      // A cabin stays under its session. A pending vs-prior cell reads "updates tomorrow" and is blank in the CSV, so
      // it sorts as a blank. MG-8: a sort left on a prior column that is no longer shown leaves the rows in order.
      groups: sort.apply(section.groups, ({ session }, field) =>
        (deltaPending && field === 'vsPrior') || (!showPrior && PRIOR_FIELDS.has(field))
          ? null
          : forecastSortValue(session, field)
      ),
    }
  })
  const showSectionHeadings = sections.length >= 2
  const showGrandTotal = sections.length >= 2 && selectedSessionCmId === null
  const lengths = data.lengths ?? null
  // The goal's total compares only the sessions that have one, as Today's does; Enrolled stays everyone
  const headlineEnrolled = grand_total.goal_enrolled ?? grand_total.enrolled
  const grandGoalNote = showGrandTotal && countsLessThanEnrolled(grand_total)

  return (
    <Busy busy={isPlaceholderData} what={String(currentYear)}>
      <div className="space-y-6">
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
                headers={forecastCsvHeaders(data.prior_basis, showSectionHeadings)}
                rows={forecastCsvRows(sections, {
                  year: currentYear,
                  withSection: showSectionHeadings,
                  grandTotal: showGrandTotal ? grand_total : null,
                  deltaPending,
                  showPrior,
                })}
              />
              <div data-app-chrome>
                <SnapshotDateSelector
                  point={point}
                  onPointChange={setPicked}
                  weekOptions={weekOptions}
                />
              </div>
            </div>
          </div>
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
        </div>

        {/* Section tables */}
        <div className="space-y-6" data-tour="reg-forecast-table">
          {sections.map((section) => (
            <Fragment key={section.key}>
              <div>
                {showSectionHeadings ? (
                  <ForecastHeading>{section.label}</ForecastHeading>
                ) : (
                  lengths && <ForecastHeading>By session</ForecastHeading>
                )}
                <ForecastSessionTable
                  section={section}
                  read={read}
                  sort={sort}
                  byLength={byLength}
                />
                <ForecastSessionNotes
                  section={section}
                  read={read}
                  picked={data.picked_length ?? null}
                />
              </div>
              {section.key === 'camp' && lengths && (
                <ForecastLengthTable
                  lengths={lengths}
                  read={read}
                  heading={showSectionHeadings ? 'At Camp by program length' : 'By program length'}
                  hasCabins={section.groups.some((g) => g.cabins.length > 0)}
                  pastWeek={data.day_offset !== null}
                />
              )}
            </Fragment>
          ))}

          {/* Grand total (standalone row when 2+ sections visible) */}
          {showGrandTotal && (
            <ForecastFrame>
              <tbody>
                <SessionRow row={grand_total} name="Grand Total" kind="total" read={read} />
              </tbody>
            </ForecastFrame>
          )}
          {grandGoalNote && (
            <ForecastNotes
              testId="forecast-total-notes"
              notes={[
                {
                  key: 'goal-total',
                  text: (
                    <GoalCountNote
                      total={grand_total}
                      rows={sections.flatMap((s) => s.groups.map((g) => g.session))}
                    />
                  ),
                },
              ]}
            />
          )}
          {data.new_and_boys && (
            <ForecastNewAndBoysTable sections={sections} counts={data.new_and_boys} read={read} />
          )}
        </div>

        {read.priorityDay && <DefinitionNotes notes={PRIORITY_DAY_NOTES} />}
      </div>
    </Busy>
  )
}
