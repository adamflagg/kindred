import { ShortNamesLine } from '../../../components/ShortNamesLine'
import { summerNamed } from '../../../components/shortNamesTypes'
import { useState, useCallback, useMemo } from 'react'
import { formatCount } from '../../../utils/numberFormat'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import {
  useSessionAvailability,
  type SessionAvailabilityData,
  type AGSessionAvailabilityData,
  type TeenSessionAvailabilityData,
  type MaxStatus,
  type WaitlistedPerson,
} from '../../../hooks/useSessionAvailability'
import { splitCampAndQuest } from '../../../utils/sessionUtils'
import { sessionName } from '../../../utils/sessionName'
import { Chip, ChipButton } from '../../../kit/Chip'
import { QueryGuard } from '../../../kit/QueryGuard'
import { WaitlistTooltip } from '../../../components/metrics/WaitlistTooltip'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useTableSort, type SortHeads } from '../../../hooks/useTableSort'
import { TableSortHeader } from '../../../kit/TableSortHeader'
import { HEAD_TINT, TABLE_LOOK, heatInCard } from '../../../kit/tableLooks'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import type { SortValue } from '../../../utils/tableSort'
import { AVAIL_TONE } from '../../../kit/charts/chartLook'
import { KeyRow, KeySwatch } from '../../../kit/Legend'
import { Card } from '../../../kit/CardSurface'
import { EmptyPanel } from '../../../kit/States'

const GRADES = [2, 3, 4, 5, 6, 7, 8, 9, 10]
// Teen programs only serve rising-11th (TLI) and rising-12th (SCIT) graders,
// so their box shows just these two columns instead of the full camp range.
const TEEN_GRADES = [11, 12]

function gradeLabel(grade: number): string {
  if (grade === 2) return '2nd'
  if (grade === 3) return '3rd'
  return `${grade}th`
}

type Status = MaxStatus | 'na'

/** What a row's colour reads: one status for the whole session, all-gender cabin or teen program (#2942). */
type Judged = Pick<
  AGSessionAvailabilityData,
  'min_grade' | 'max_grade' | 'enrolled' | 'max' | 'status'
>

function statusForGrade({ min_grade: min, max_grade: max, status }: Judged, grade: number): Status {
  return min !== null && max !== null && (grade < min || grade > max) ? 'na' : status
}

const LOOK = heatInCard(TABLE_LOOK.figures)
/** A waitlist's pill is 2px higher than words: every row is as high as one with a pill. */
const ROW = `${LOOK.rowMid} h-[35px]`
const CELL = `${LOOK.tdTint} min-w-10`
/** Between the girls' grades and the boys': plain white from head to foot, so no row line crosses it. */
const GAP = `${LOOK.tdBare.replace('border-b ', '')} w-3`
const HEAD = {
  girlsTop: `${LOOK.thTint} ${HEAD_TINT.girlsTop}`,
  girls: `${LOOK.thTint} ${HEAD_TINT.girls}`,
  boysTop: `${LOOK.thTint} ${HEAD_TINT.boysTop}`,
  boys: `${LOOK.thTint} ${HEAD_TINT.boys}`,
  allGender: `${LOOK.thTint} ${HEAD_TINT.allGender}`,
  teen: `${LOOK.thTint} ${HEAD_TINT.teen}`,
}

function cellClass(status: Status): string {
  const base = CELL
  switch (status) {
    case 'open':
      return `${base} ${AVAIL_TONE.open}`
    case 'limited':
      return `${base} ${AVAIL_TONE.limited}`
    case 'full':
      return `${base} ${AVAIL_TONE.full}`
    case 'not_set':
      return `${base} ${AVAIL_TONE.notSet}`
    case 'na':
      return `${base} ${AVAIL_TONE.na}`
  }
}

type AvailField = 'name' | 'girls' | 'girlsWl' | 'boys' | 'boysWl'

/** Places available under the Max (below zero when over it), or null with none to count against. */
const available = ({ max, enrolled }: Judged): number | null =>
  max === null ? null : max - enrolled

function availSortValue(
  session: SessionAvailabilityData,
  field: Exclude<AvailField, 'name'>
): SortValue {
  switch (field) {
    // One Max a session, so either half's heading sorts by it
    case 'girls':
    case 'boys':
      return available(session)
    case 'girlsWl':
      return session.girls.waitlisted
    case 'boysWl':
      return session.boys.waitlisted
  }
}

/** What the file holds, its grade columns included: those of the tables on the page. */
const fileHeaders = (grades: readonly number[]) => [
  'Session',
  'Group',
  'Gender',
  'Enrolled',
  'Session enrolled',
  'Max',
  'Available',
  'Status',
  'Waitlisted',
  ...grades.flatMap((g) => [`${gradeLabel(g)} status`, `${gradeLabel(g)} waitlisted`]),
]

/** A status in the file's words. */
const fileStatus = (status: Status) => (status === 'not_set' ? 'Max not set' : status)

/**
 * The matrix as a file: one row per session and gender (AG and teen programs have one box, gender "All"). Max and
 * Available are the whole session's, on both of its rows, so Session enrolled is what they compare. A grade the page
 * has no column for in a row's own table reads "na".
 */
function availabilityFile(
  groups: ReadonlyArray<{ label: string; sessions: readonly SessionAvailabilityData[] }>,
  ag: readonly AGSessionAvailabilityData[],
  teen: readonly TeenSessionAvailabilityData[]
): { headers: string[]; rows: Array<Array<string | number | null>> } {
  const camp = ag.length > 0 || groups.some((group) => group.sessions.length > 0)
  const columns = [...(camp ? GRADES : []), ...(teen.length > 0 ? TEEN_GRADES : [])]
  const row = (
    session: Judged & { session_name: string },
    group: string,
    gender: string,
    box: Pick<AGSessionAvailabilityData, 'enrolled' | 'waitlisted' | 'waitlisted_by_grade'>,
    shown: readonly number[]
  ) => [
    session.session_name,
    group,
    gender,
    box.enrolled,
    session.enrolled,
    session.max,
    available(session),
    fileStatus(session.status),
    box.waitlisted,
    ...columns.flatMap((g) => [
      fileStatus(shown.includes(g) ? statusForGrade(session, g) : 'na'),
      box.waitlisted_by_grade[g] ?? 0,
    ]),
  ]
  return {
    headers: fileHeaders(columns),
    rows: [
      ...groups.flatMap(({ label, sessions }) =>
        sessions.flatMap((s) => [
          row(s, label, 'Girls', s.girls, GRADES),
          row(s, label, 'Boys', s.boys, GRADES),
        ])
      ),
      ...ag.map((s) => row(s, 'AG Sessions', 'All', s, GRADES)),
      ...teen.map((s) => row(s, 'Teen Programs', 'All', s, TEEN_GRADES)),
    ],
  }
}

interface WaitlistHandlers {
  onHover?: (
    e: React.MouseEvent,
    totalCount: number,
    genderLabel: string,
    persons: WaitlistedPerson[],
    gradeSuffix?: string
  ) => void
  onMove?: (e: React.MouseEvent) => void
  onLeave?: () => void
  onCellClick?: (
    sessionCmId: number,
    sessionName: string,
    genderCode: string,
    genderLabel: string,
    totalCount: number,
    grade?: number
  ) => void
}

function SessionRow({
  session,
  gender,
  onHover,
  onMove,
  onLeave,
  onCellClick,
}: {
  session: SessionAvailabilityData
  gender: 'girls' | 'boys'
} & WaitlistHandlers) {
  const genderData = session[gender]
  const hasWaitlist = genderData.waitlisted > 0
  const genderCode = gender === 'girls' ? 'F' : 'M'

  return (
    <>
      {GRADES.map((g) => {
        const status = statusForGrade(session, g)
        const wlCount = genderData.waitlisted_by_grade[g] ?? 0
        return (
          <td
            key={g}
            className={[cellClass(status), wlCount > 0 && 'cursor-pointer']
              .filter(Boolean)
              .join(' ')}
            onMouseEnter={
              wlCount > 0
                ? (e) => onHover?.(e, wlCount, gender, [], `(${gradeLabel(g)})`)
                : undefined
            }
            onMouseMove={wlCount > 0 ? (e) => onMove?.(e) : undefined}
            onMouseLeave={wlCount > 0 ? () => onLeave?.() : undefined}
            onClick={
              wlCount > 0
                ? () =>
                    onCellClick?.(
                      session.session_cm_id,
                      session.session_name,
                      genderCode,
                      gender,
                      genderData.waitlisted,
                      g
                    )
                : undefined
            }
          >
            {wlCount > 0 && (
              <span className="text-[10px] font-bold text-amber-800 dark:text-amber-400">
                {formatCount(wlCount)}
              </span>
            )}
          </td>
        )
      })}
      {/* WL pill column */}
      <td className={`${LOOK.tdMid} min-w-10`}>
        {hasWaitlist ? (
          <ChipButton
            shape="pill"
            tone="amber"
            onMouseEnter={(e) =>
              onHover?.(e, genderData.waitlisted, gender, genderData.waitlisted_persons)
            }
            onMouseMove={(e) => onMove?.(e)}
            onMouseLeave={() => onLeave?.()}
            onClick={() =>
              onCellClick?.(
                session.session_cm_id,
                session.session_name,
                genderCode,
                gender,
                genderData.waitlisted
              )
            }
          >
            {formatCount(genderData.waitlisted)}
          </ChipButton>
        ) : (
          <span className="text-muted-foreground">&mdash;</span>
        )}
      </td>
    </>
  )
}

function AGSessionRow({
  session,
  onHover,
  onMove,
  onLeave,
  onCellClick,
}: {
  session: AGSessionAvailabilityData
} & WaitlistHandlers) {
  const hasWaitlist = session.waitlisted > 0

  return (
    <>
      {GRADES.map((g) => {
        const status = statusForGrade(session, g)
        const wlCount = session.waitlisted_by_grade[g] ?? 0
        return (
          <td
            key={g}
            className={[cellClass(status), wlCount > 0 && 'cursor-pointer']
              .filter(Boolean)
              .join(' ')}
            onMouseEnter={
              wlCount > 0 ? (e) => onHover?.(e, wlCount, '', [], `(${gradeLabel(g)})`) : undefined
            }
            onMouseMove={wlCount > 0 ? (e) => onMove?.(e) : undefined}
            onMouseLeave={wlCount > 0 ? () => onLeave?.() : undefined}
            onClick={
              wlCount > 0
                ? () =>
                    onCellClick?.(
                      session.session_cm_id,
                      session.session_name,
                      '',
                      '',
                      session.waitlisted,
                      g
                    )
                : undefined
            }
          >
            {wlCount > 0 && (
              <span className="text-[10px] font-bold text-amber-800 dark:text-amber-400">
                {formatCount(wlCount)}
              </span>
            )}
          </td>
        )
      })}
      {/* WL pill column */}
      <td className={`${LOOK.tdMid} min-w-10`}>
        {hasWaitlist ? (
          <ChipButton
            shape="pill"
            tone="amber"
            onMouseEnter={(e) => onHover?.(e, session.waitlisted, '', session.waitlisted_persons)}
            onMouseMove={(e) => onMove?.(e)}
            onMouseLeave={() => onLeave?.()}
            onClick={() =>
              onCellClick?.(session.session_cm_id, session.session_name, '', '', session.waitlisted)
            }
          >
            {formatCount(session.waitlisted)}
          </ChipButton>
        ) : (
          <span className="text-muted-foreground">&mdash;</span>
        )}
      </td>
    </>
  )
}

function TeenSessionRow({
  session,
  onHover,
  onMove,
  onLeave,
  onTeenCellClick,
}: {
  session: TeenSessionAvailabilityData
  /** Teen rows share session_cm_id=0, so the drilldown keys off teen type. */
  onTeenCellClick?: (teenType: string, sessionName: string, grade?: number) => void
} & Omit<WaitlistHandlers, 'onCellClick'>) {
  const hasWaitlist = session.waitlisted > 0

  return (
    <>
      {TEEN_GRADES.map((g) => {
        const status = statusForGrade(session, g)
        const wlCount = session.waitlisted_by_grade[g] ?? 0
        return (
          <td
            key={g}
            className={[cellClass(status), wlCount > 0 && 'cursor-pointer']
              .filter(Boolean)
              .join(' ')}
            onMouseEnter={
              wlCount > 0 ? (e) => onHover?.(e, wlCount, '', [], `(${gradeLabel(g)})`) : undefined
            }
            onMouseMove={wlCount > 0 ? (e) => onMove?.(e) : undefined}
            onMouseLeave={wlCount > 0 ? () => onLeave?.() : undefined}
            onClick={
              wlCount > 0
                ? () => onTeenCellClick?.(session.session_type, session.session_name, g)
                : undefined
            }
          >
            {wlCount > 0 && (
              <span className="text-[10px] font-bold text-amber-800 dark:text-amber-400">
                {formatCount(wlCount)}
              </span>
            )}
          </td>
        )
      })}
      {/* WL pill column */}
      <td className={`${LOOK.tdMid} min-w-10`}>
        {hasWaitlist ? (
          <ChipButton
            shape="pill"
            tone="amber"
            onMouseEnter={(e) => onHover?.(e, session.waitlisted, '', session.waitlisted_persons)}
            onMouseMove={(e) => onMove?.(e)}
            onMouseLeave={() => onLeave?.()}
            onClick={() => onTeenCellClick?.(session.session_type, session.session_name)}
          >
            {formatCount(session.waitlisted)}
          </ChipButton>
        ) : (
          <span className="text-muted-foreground">&mdash;</span>
        )}
      </td>
    </>
  )
}

function Legend() {
  return (
    <KeyRow
      variant="availability"
      tour="reg-availability-legend"
      items={[
        {
          key: 'open',
          swatch: <KeySwatch shape="box" tone={AVAIL_TONE.open} />,
          label: 'Open Space',
        },
        {
          key: 'limited',
          swatch: <KeySwatch shape="box" tone={AVAIL_TONE.limited} />,
          label: 'Limited Space',
        },
        { key: 'full', swatch: <KeySwatch shape="box" tone={AVAIL_TONE.full} />, label: 'Full' },
        {
          key: 'not_set',
          swatch: <KeySwatch shape="box" tone={AVAIL_TONE.notSet} />,
          label: 'Max not set',
        },
        { key: 'na', swatch: <KeySwatch shape="box" tone={AVAIL_TONE.na} />, label: 'N/A' },
        {
          key: 'grade',
          swatch: (
            <span className="text-[10px] font-bold text-amber-800 dark:text-amber-400">4</span>
          ),
          label: 'Waitlisted (grade)',
        },
        {
          key: 'total',
          swatch: (
            <Chip shape="pill" tone="amber">
              12
            </Chip>
          ),
          label: 'Waitlisted (total)',
        },
      ]}
    />
  )
}

/** What stands under a table in the same card brings the line between them. */
const UNDER = 'border-border border-t'
/** Beside a longer table a shorter one ends first, so its last row keeps its line; over another (narrow) it doesn't. */
const SHORTER_END = 'max-lg:[&>tr:last-child>*]:border-b-0'

function SectionTitle({ children }: { children: string }) {
  return (
    <div className={LOOK.titleBar}>
      <h4 className="text-foreground text-base font-semibold">{children}</h4>
    </div>
  )
}

function SessionsTable({
  sessions,
  handlers,
  sort,
}: {
  sessions: SessionAvailabilityData[]
  handlers: WaitlistHandlers
  sort: SortHeads<AvailField>
}) {
  return (
    <div className="overflow-x-auto">
      <table className={LOOK.tableHeat}>
        <thead>
          <tr>
            <TableSortHeader
              bare
              rowSpan={2}
              label="Session"
              align="left"
              {...sort.head('name')}
              className={`${LOOK.th} ${LOOK.pin}`}
            />
            <TableSortHeader
              bare
              colSpan={GRADES.length + 1}
              label="Girls' Availability"
              align="center"
              title="Sort by places available"
              {...sort.head('girls')}
              className={HEAD.girlsTop}
            />
            <th rowSpan={2} className={GAP} aria-hidden="true" />
            <TableSortHeader
              bare
              colSpan={GRADES.length + 1}
              label="Boys' Availability"
              align="center"
              title="Sort by places available"
              {...sort.head('boys')}
              className={HEAD.boysTop}
            />
          </tr>
          <tr>
            {GRADES.map((g) => (
              <th key={`g-${g}`} className={HEAD.girls}>
                {gradeLabel(g)}
              </th>
            ))}
            <TableSortHeader
              bare
              label="WL"
              align="center"
              title="Sort by waitlisted"
              {...sort.head('girlsWl')}
              className={HEAD.girls}
            />
            {GRADES.map((g) => (
              <th key={`b-${g}`} className={HEAD.boys}>
                {gradeLabel(g)}
              </th>
            ))}
            <TableSortHeader
              bare
              label="WL"
              align="center"
              title="Sort by waitlisted"
              {...sort.head('boysWl')}
              className={HEAD.boys}
            />
          </tr>
        </thead>
        <tbody className={LOOK.bodyEnd}>
          {sessions.map((session) => (
            <tr key={session.session_cm_id} className={ROW}>
              <td className={`${LOOK.rowHead} ${LOOK.pin}`}>{session.session_name}</td>
              <SessionRow session={session} gender="girls" {...handlers} />
              <td className={GAP} aria-hidden="true" />
              <SessionRow session={session} gender="boys" {...handlers} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function SessionAvailability() {
  const csvFile = useCsvFilename()
  const { currentYear } = useCurrentYear()
  const { pickedSessions, sessionTypesParam, activeSessionTypes, durationParam } =
    useMetricsSession()
  const { data, isLoading, error, refetch, isPlaceholderData } = useSessionAvailability(
    currentYear,
    sessionTypesParam,
    pickedSessions ?? undefined,
    durationParam
  )

  const { camp: campSessions, quest: questSessions } = useMemo(
    () => splitCampAndQuest(data?.sessions ?? []),
    [data?.sessions]
  )

  const sort = useTableSort<AvailField>('name')
  const shownName = (s: SessionAvailabilityData) =>
    sessionName(s.session_name, 'short', currentYear)
  const sortSessions = (list: SessionAvailabilityData[]) =>
    sort.apply(list, (session, field) =>
      field === 'name' ? shownName(session) : availSortValue(session, field)
    )

  // Tooltip state
  const [tooltipData, setTooltipData] = useState<{
    totalCount: number
    genderLabel: string
    persons: WaitlistedPerson[]
    gradeSuffix: string | undefined
  } | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })

  // Drilldown
  const { setFilter, drilldownModal } = useDrilldown({
    year: currentYear,
    sessionTypes: [...activeSessionTypes],
    statusFilter: ['waitlisted'],
    sessionCmId: pickedSessions ?? undefined,
    duration: durationParam,
  })

  // Tooltip handlers
  const handleHover = useCallback(
    (
      e: React.MouseEvent,
      totalCount: number,
      genderLabel: string,
      persons: WaitlistedPerson[],
      gradeSuffix?: string
    ) => {
      setTooltipData({ totalCount, genderLabel, persons, gradeSuffix })
      setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
    },
    []
  )

  const handleMove = useCallback(
    (e: React.MouseEvent) => {
      if (!tooltipData) return
      setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
    },
    [tooltipData]
  )

  const handleLeave = useCallback(() => {
    setTooltipData(null)
  }, [])

  // Click any waitlist element (grade cell or WL pill) -> drilldown modal
  // grade is undefined when clicking the WL pill (shows all), or a number for grade cells
  const handleCellClick = useCallback(
    (
      sessionCmId: number,
      sessionName: string,
      genderCode: string,
      genderLabel: string,
      _totalCount: number,
      grade?: number
    ) => {
      setTooltipData(null)
      const gradeStr = grade != null ? `:${grade}` : ''
      const gradeSuffix = grade != null ? ` (${gradeLabel(grade)})` : ''
      const genderPrefix = genderLabel
        ? genderLabel.charAt(0).toUpperCase() + genderLabel.slice(1)
        : 'Campers'
      setFilter({
        type: 'waitlist_session_gender',
        value: `${sessionCmId}:${genderCode}${gradeStr}`,
        label: `${genderPrefix} Waitlisted — ${sessionName}${gradeSuffix}`,
        titleFormat: 'adjective',
        statusOverride: ['waitlisted'],
        waitlistContext: true,
      })
    },
    [setFilter]
  )

  // Teen rows aggregate under session_cm_id=0, so the drilldown is keyed on the
  // teen program type (scit/tli); the backend resolves it to real session ids.
  const handleTeenCellClick = useCallback(
    (teenType: string, sessionName: string, grade?: number) => {
      setTooltipData(null)
      const gradeStr = grade != null ? `:${grade}` : ''
      const gradeSuffix = grade != null ? ` (${gradeLabel(grade)})` : ''
      setFilter({
        type: 'waitlist_teen_program',
        value: `${teenType}${gradeStr}`,
        label: `Campers Waitlisted — ${sessionName}${gradeSuffix}`,
        titleFormat: 'adjective',
        statusOverride: ['waitlisted'],
        waitlistContext: true,
      })
    },
    [setFilter]
  )

  const waitlistHandlers: WaitlistHandlers = {
    onHover: handleHover,
    onMove: handleMove,
    onLeave: handleLeave,
    onCellClick: handleCellClick,
  }

  return (
    <QueryGuard
      onRetry={() => void refetch()}
      isPlaceholderData={isPlaceholderData}
      loadingLabel={String(currentYear)}
      isLoading={isLoading}
      error={error}
      data={data}
      label="availability"
      emptyMessage="No availability data for the selected filters"
    >
      {(guardedData) => {
        if (
          guardedData.sessions.length === 0 &&
          guardedData.ag_sessions.length === 0 &&
          guardedData.teen_sessions.length === 0
        ) {
          return <EmptyPanel title="No availability data for the selected filters" />
        }

        const { ag_sessions } = guardedData
        const teenSessions = guardedData.teen_sessions
        // The file keeps CampMinder's names, as its all-gender rows do.
        const inTable = (list: readonly SessionAvailabilityData[]) =>
          list.map((s) => ({ ...s, session_name: shownName(s) }))
        const shownCamp = sortSessions(campSessions)
        const shownQuest = sortSessions(questSessions)

        return (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-foreground text-lg font-semibold">Session Availability</h2>
                <p className="text-muted-foreground text-sm">
                  Grade-level availability by session and gender for {currentYear}
                </p>
              </div>
              <TableExportButtons
                filename={csvFile(currentYear, 'Session Availability')}
                {...availabilityFile(
                  [
                    { label: 'Sessions', sessions: shownCamp },
                    { label: 'Quests', sessions: shownQuest },
                  ],
                  ag_sessions,
                  teenSessions
                )}
              />
            </div>

            <ShortNamesLine year={currentYear} types={summerNamed(activeSessionTypes)} />

            <Card tour="reg-availability-heatmap" className="overflow-clip">
              {/* Camp sessions matrix (main + embedded) */}
              {campSessions.length > 0 && (
                <SessionsTable
                  sessions={inTable(shownCamp)}
                  handlers={waitlistHandlers}
                  sort={sort}
                />
              )}

              {/* AG Sessions + Teen Programs share one row: AG is the wide
                    2/3 column, the teen box slides into the narrow 1/3 column.
                    Either may be absent depending on the selected scope. */}
              {(ag_sessions.length > 0 || teenSessions.length > 0) && (
                <div
                  className={`grid grid-cols-1 lg:grid-cols-3 ${campSessions.length > 0 ? UNDER : ''}`}
                >
                  {/* AG Sessions */}
                  {ag_sessions.length > 0 && (
                    <div
                      data-section="ag"
                      className={
                        teenSessions.length > 0 ? 'min-w-0 lg:col-span-2' : 'min-w-0 lg:col-span-3'
                      }
                    >
                      <SectionTitle>AG Sessions</SectionTitle>
                      <div className="overflow-x-auto">
                        <table className={LOOK.tableHeat}>
                          <thead>
                            <tr>
                              <th className={`${LOOK.th} ${LOOK.pin}`}>Session</th>
                              {GRADES.map((g) => (
                                <th key={g} className={HEAD.allGender}>
                                  {gradeLabel(g)}
                                </th>
                              ))}
                              <th className={HEAD.allGender}>WL</th>
                            </tr>
                          </thead>
                          <tbody
                            className={
                              ag_sessions.length < teenSessions.length ? SHORTER_END : LOOK.bodyEnd
                            }
                          >
                            {ag_sessions.map((session) => (
                              <tr key={session.session_cm_id} className={ROW}>
                                <td className={`${LOOK.rowHead} ${LOOK.pin}`}>
                                  {sessionName(session.session_name, 'short', currentYear)}
                                </td>
                                <AGSessionRow session={session} {...waitlistHandlers} />
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Teen Programs (SCIT / TLI) — 11th & 12th grade only */}
                  {teenSessions.length > 0 && (
                    <div
                      data-section="teen"
                      className={
                        ag_sessions.length > 0
                          ? `min-w-0 lg:col-span-1 ${UNDER} lg:border-t-0 lg:border-l`
                          : 'min-w-0 lg:col-span-3'
                      }
                    >
                      <SectionTitle>Teen Programs</SectionTitle>
                      <div className="overflow-x-auto">
                        <table className={LOOK.tableHeat}>
                          <thead>
                            <tr>
                              <th className={`${LOOK.th} ${LOOK.pin}`}>Session</th>
                              {TEEN_GRADES.map((g) => (
                                <th key={g} className={HEAD.teen}>
                                  {gradeLabel(g)}
                                </th>
                              ))}
                              <th className={HEAD.teen}>WL</th>
                            </tr>
                          </thead>
                          <tbody
                            className={
                              teenSessions.length < ag_sessions.length ? SHORTER_END : LOOK.bodyEnd
                            }
                          >
                            {teenSessions.map((session) => (
                              <tr
                                key={`${session.session_type}-${session.session_cm_id}`}
                                className={ROW}
                              >
                                <td className={`${LOOK.rowHead} ${LOOK.pin}`}>
                                  {session.session_name}
                                </td>
                                <TeenSessionRow
                                  session={session}
                                  {...waitlistHandlers}
                                  onTeenCellClick={handleTeenCellClick}
                                />
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Quest sessions */}
              {questSessions.length > 0 && (
                <div
                  className={
                    campSessions.length + ag_sessions.length + teenSessions.length > 0 ? UNDER : ''
                  }
                >
                  <SectionTitle>Quests</SectionTitle>
                  <SessionsTable
                    sessions={inTable(shownQuest)}
                    handlers={waitlistHandlers}
                    sort={sort}
                  />
                </div>
              )}

              <Legend />
            </Card>

            <WaitlistTooltip
              isVisible={tooltipData !== null}
              position={tooltipPos}
              totalCount={tooltipData?.totalCount ?? 0}
              genderLabel={tooltipData?.genderLabel ?? ''}
              persons={tooltipData?.persons ?? []}
              gradeSuffix={tooltipData?.gradeSuffix}
            />

            {drilldownModal}
          </div>
        )
      }}
    </QueryGuard>
  )
}
