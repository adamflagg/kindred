/**
 * Analytics › Registration › Forecast: enrollment against the budget goals and the two seasons before, by session as
 * Today compares them, At Camp by program length below, and new campers and boys last (owner, 2026-12-22). A picked week
 * reads every table on that day; Day 1 of an opening reads each season at the end of the day after its own. A length
 * picked is a plain filter, as on Today (owner, 2026-12-23): both tables stay, cut to its rows, and no row's figure moves.
 */
import { ShortNamesLine } from '../../../components/ShortNamesLine'
import { PROGRAM_NAMED, summerNamed } from '../../../components/shortNamesTypes'
import { Fragment, useMemo } from 'react'
import { formatCount, formatPercent } from '../../../utils/numberFormat'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useForecast, useForecastPrograms } from '../../../hooks/useForecast'
import { metricsFilter } from '../../../hooks/useMetrics'
import { useWaitingForApproval } from '../../../hooks/useWaitingForApproval'
import { useForecastPoint } from '../../../hooks/useForecastPoint'
import { SnapshotDateSelector } from '../../../components/metrics/SnapshotDateSelector'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  sortSessionDataByCampThenQuest,
} from '../../../utils/sessionUtils'
import { listedSessionName } from '../../../utils/sessionName'
import { LENGTH_SESSION_TYPES } from '../../../utils/sessionTypePredicates'
import { buildForecastSections } from '../../../utils/forecastUtils'
import { notComparedInFiles, notComparedNote, nothingToCompare } from '../../../utils/notCompared'
import { lengthsInWords, noProgramIn } from '../../../utils/noProgramIn'
import { forecastNotLoaded } from '../../../utils/forecastNotLoaded'
import { unreadWords } from '../../../utils/failedReads'
import { formatLongDate } from '../../../kit/dates'
import { Busy, FailedLine, LoadError } from '../../../kit/QueryGuard'
import { useTableSort } from '../../../hooks/useTableSort'
import { FileNotes } from '../../../components/metrics/fileNotes'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import { EmptyPanel, LoadingBlock, StateLine } from '../../../kit/States'
import { WaitingLine, WaitingScope } from '../../../kit/WaitingLine'
import { pctColor } from './forecastFormat'
import {
  PRIOR_FIELDS,
  PICKED_TOTAL,
  SUMMER_TOTAL,
  countsLessThanEnrolled,
  maxCountsLessThanEnrolled,
  forecastCsvHeaders,
  forecastCsvRows,
  forecastSortValue,
  type ForecastField,
  type SectionInView,
} from './forecastRows'
import {
  ForecastFrame,
  ForecastHeading,
  ForecastNotes,
  Term,
  type ForecastRead,
} from './forecastParts'
import { ForecastLengthTable } from './ForecastLengthTable'
import { ForecastPrograms } from './ForecastPrograms'
import { csvBasisOf, programCsvRows, sectionsOf } from './forecastPrograms'
import type { PickGroup } from '../../../utils/analyticsPick'
import { ForecastSessionNotes, GoalCountNote, MaxCountNote } from './ForecastSessionNotes'
import { ForecastSessionTable, SessionRow } from './ForecastSessionTable'

/** The picker's groups each section holds. */
const SECTION_GROUPS: Record<string, readonly PickGroup[]> = {
  camp: ['camp'],
  quest: ['quests'],
  teen: ['scit', 'tli'],
}

export default function ForecastPage() {
  const csvFile = useCsvFilename()
  const { currentYear } = useCurrentYear()
  const {
    selectedSessionCmId,
    selectedTeenType,
    durationParam,
    pickedSessions,
    several,
    pick,
    sessionTypesParam,
    viewMode,
    sessions: metricsSessions,
  } = useMetricsSession()
  const { point, setPoint, weekOptions, waiting: pointUnknown } = useForecastPoint()
  const sort = useTableSort<ForecastField>('name')

  // A length is camp sessions only, as on Today: a teen program's length changes apart from camp's. A link can name a
  // session or a teen program beside a length; the filter's label reads that one, so the page does too
  const length = selectedSessionCmId !== null || selectedTeenType ? undefined : durationParam
  const byLength = Boolean(length)
  const { data, isLoading, error, refetch, isPlaceholderData } = useForecast(currentYear, {
    sessionCmId: pickedSessions,
    sessionTypes: byLength ? LENGTH_SESSION_TYPES.join(',') : sessionTypesParam,
    point,
    duration: length,
    hold: pointUnknown,
  })

  // The weekend and Bay Area programs stand below all of summer, so no narrower pick shows them
  const allSummer =
    viewMode === 'all' && selectedSessionCmId === null && !selectedTeenType && !durationParam
  const programs = useForecastPrograms(currentYear, point, allSummer && !pointUnknown)

  // Beside today's count only: a past week does not rise. A picked session lists every part, so all are counted
  const waiting = useWaitingForApproval(
    currentYear,
    {
      ...metricsFilter({
        sessionTypes: byLength ? LENGTH_SESSION_TYPES.join(',') : sessionTypesParam,
        sessionCmId: pickedSessions,
        duration: length,
      }),
      ...(pickedSessions === null ? {} : { allParts: true }),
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

  // A link to Day 1 or Final asks for nothing until the season's weeks are in, nor does an older season with nothing
  // picked until the week it opens on is known
  if (isLoading || (pointUnknown && !data)) {
    return <LoadingBlock>Loading forecast data...</LoadingBlock>
  }

  if (error && !data) {
    return <LoadError label="forecast" error={error} onRetry={() => void refetch()} />
  }

  if (!data) return null

  const lengths = data.lengths ?? null
  const durations = data.durations ?? []
  const byLengths = durations.length > 0
  // A picked length this year does not run can still have last year's figure, in its row by length
  const lengthAlone = data.sessions.length === 0 && byLengths && (lengths?.rows.length ?? 0) > 0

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
  // Forecast has no compare control, so it says nothing about a season with none set; dates that could not be read are a
  // failed read, and the page says so (`forecastNotLoaded`).
  const showPrior = data.prior_basis !== 'unavailable'
  const wholeSeason = showPrior
    ? nothingToCompare(data, { year: currentYear, otherYear: currentYear - 1 })
    : null
  const unread = data.not_loaded ?? []
  const read: ForecastRead = {
    year: currentYear,
    priorBasis: data.prior_basis,
    showPrior,
    hasPriorDay: !unread.includes('prior') && (!data.opening || data.prior_as_of_date != null),
    // Last year's Maxes can be the ones that failed: this year's were read when any session has one
    maxUnread: unread.includes('maxes') && data.sessions.every((s) => s.max == null),
    pairingUnread: unread.includes('pairing'),
    picked: durations,
    // Said once for the season, never per session, when all of it was cancelled
    notCompared: wholeSeason === null ? (data.not_compared ?? {}) : {},
    short: (year) => (name) => listedSessionName(name, data.session_types ?? {}, year),
  }

  // Several picked: a section only some of whose sessions are picked never totals as the whole group
  const pickedInPart = (key: string) =>
    several ? !(SECTION_GROUPS[key] ?? []).every((group) => pick.groups.includes(group)) : false
  const grandName = several ? PICKED_TOTAL : SUMMER_TOTAL
  const sections: SectionInView[] = buildForecastSections(allSessions, data).map((section) => {
    const outside = showPrior ? section.outside : []
    // One session picked needs no total, so nothing to add up to
    const lines = section.groups.length + (selectedSessionCmId === null ? outside.length : 0)
    const withTotal = lines >= 2
    return {
      ...section,
      // One length's sessions are only part of At Camp
      label: byLengths ? 'Total' : section.label,
      totalLabel: byLengths || pickedInPart(section.key) ? 'Total' : section.label,
      outside: withTotal ? outside : [],
      withTotal,
      // A cabin stays under its session. MG-8: a sort left on a prior column that is no longer shown leaves the rows in
      // order.
      groups: sort.apply(section.groups, ({ session }, field) =>
        !showPrior && PRIOR_FIELDS.has(field)
          ? null
          : forecastSortValue(session, field, currentYear)
      ),
    }
  })
  const showSectionHeadings = sections.length >= 2
  const showGrandTotal = sections.length >= 2 && selectedSessionCmId === null
  // The two tables compare the picked length two ways, so each heading says its own
  const earlier = `${String(currentYear - 1)} and ${String(currentYear - 2)}`
  const compares =
    byLengths && showPrior
      ? {
          session: `each session beside its own match in ${earlier}`,
          length: `every ${lengthsInWords(durations)} session beside every one in ${earlier}`,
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
  const seasons = { year: currentYear, otherYear: currentYear - 1 }
  // This season cancelled a whole section, which then has no table of its own to say it under
  const undrawnNotes = Object.entries(showPrior ? read.notCompared : {}).flatMap(([key, told]) => {
    const note = sections.some((s) => s.key === key)
      ? null
      : notComparedNote('forecast', told, seasons)
    return note
      ? [
          {
            key: `not-compared-${key}`,
            text: (
              <>
                <Term>{note.label}</Term> {note.text}
              </>
            ),
          },
        ]
      : []
  })
  const goalNotes = showGrandTotal
    ? [
        ...(countsLessThanEnrolled(grand_total)
          ? [
              {
                key: 'goal-total',
                text: <GoalCountNote year={currentYear} total={grand_total} rows={everySession} />,
              },
            ]
          : []),
        ...(maxCountsLessThanEnrolled(grand_total)
          ? [
              {
                key: 'max-total',
                text: <MaxCountNote year={currentYear} total={grand_total} rows={everySession} />,
              },
            ]
          : []),
      ]
    : []
  // A part that could not be read is blank below, and the line above the page says so; the sections under it say only
  // what summer's line does not
  const notLoaded = forecastNotLoaded(currentYear, data)
  const programsNotLoaded = forecastNotLoaded(currentYear, shown)
  const programsAlone =
    programsNotLoaded && !notLoaded?.includes(programsNotLoaded) ? programsNotLoaded : undefined
  const csvColumns = {
    withSection: showSectionHeadings || withPrograms,
    showPrior,
    withInfants: withPrograms,
    short: read.short(currentYear),
    picked: read.picked,
    notCompared: read.notCompared,
  }

  const fileNotes = showPrior
    ? [
        ...Object.values(read.notCompared),
        ...(shown && withPrograms ? [shown.weekend.not_compared, shown.bay_area.not_compared] : []),
      ].map((told) => notComparedNote('forecast', told, seasons))
    : []
  const page = (
    <Busy
      busy={isPlaceholderData || (allSummer && programs.isPlaceholderData)}
      what={String(currentYear)}
      refreshFailed={
        error !== null || (shown !== null && programs.error !== null) || notLoaded !== undefined
      }
      failedWords={notLoaded && unreadWords(notLoaded, error !== null)}
      onRetry={() => {
        if (error || notLoaded) void refetch()
        if (programs.error || programsNotLoaded) void programs.refetch()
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
                filename={csvFile(currentYear, 'Enrollment Forecast')}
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
                    grandName,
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
                  onPointChange={setPoint}
                  weekOptions={weekOptions}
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
                  : point === 'final'
                    ? `Final counts for ${currentYear}: everyone enrolled now, with the sign-ups after the last week`
                    : `Budget goals and revenue projections for ${currentYear}`}
            </p>
            <WaitingLine count={waiting} />
          </div>
          {wholeSeason && <p className="text-muted-foreground text-sm">{wholeSeason}</p>}
        </div>

        {/* Section tables */}
        <div className="space-y-6" data-tour="reg-forecast-table">
          {nothing}
          {lengthAlone && (
            <>
              <div>
                <ForecastHeading>By session</ForecastHeading>
                <StateLine as="div">
                  {noProgramIn(durations, currentYear, data.length_teens_only)}
                </StateLine>
              </div>
              {lengthTable}
            </>
          )}
          {sections.map((section, i) => (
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
                {i === 0 && (
                  <ShortNamesLine
                    year={currentYear}
                    types={[
                      ...summerNamed(sessionTypesParam.split(',')),
                      ...(withPrograms ? PROGRAM_NAMED : []),
                    ]}
                    className="mb-2"
                  />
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
                <SessionRow row={grand_total} name={grandName} kind="total" read={read} />
              </tbody>
            </ForecastFrame>
          )}
          <ForecastNotes testId="forecast-total-notes" notes={[...undrawnNotes, ...goalNotes]} />
          {programsAlone && (
            <FailedLine className="" onRetry={() => void programs.refetch()}>
              {programsAlone}
            </FailedLine>
          )}
          {shown && (
            <ForecastPrograms
              data={shown}
              summerBasis={data.prior_basis}
              summerLeavesOut={Object.values(data.not_compared ?? {}).some(
                (told) => (told.this_year ?? []).length > 0
              )}
            />
          )}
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
  // A file is read without the page, so it says itself why a column is blank
  const unreadInFiles = [notLoaded, programsAlone].filter((words) => words !== undefined)
  return (
    <FileNotes value={[...notComparedInFiles(...fileNotes), ...unreadInFiles]}>{page}</FileNotes>
  )
}
