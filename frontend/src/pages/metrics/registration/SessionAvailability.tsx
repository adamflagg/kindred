import { useState, useMemo } from 'react'
import { formatCount } from '../../../utils/numberFormat'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import {
  useSessionAvailability,
  type GroupAvailability,
  type MaxStatus,
  type SessionAvailabilityData,
  type TeenSessionAvailabilityData,
  type WaitlistedPerson,
  type Waiting,
} from '../../../hooks/useSessionAvailability'
import { splitCampAndQuest } from '../../../utils/sessionUtils'
import { maxGap, placesLeft } from '../../../utils/sessionMax'
import { sessionName } from '../../../utils/sessionName'
import { Chip, ChipButton } from '../../../kit/Chip'
import { QueryGuard } from '../../../kit/QueryGuard'
import { WaitlistTooltip } from '../../../components/metrics/WaitlistTooltip'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useTableSort } from '../../../hooks/useTableSort'
import { TableSortHeader } from '../../../kit/TableSortHeader'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { csvFilename } from '../../../components/metrics/exportFilename'
import type { SortValue } from '../../../utils/tableSort'
import { AVAIL_TONE } from '../../../kit/charts/chartLook'
import { KeyRow, KeySwatch } from '../../../kit/Legend'
import { Card } from '../../../kit/CardSurface'
import { StateLine } from '../../../kit/States'

const GRADES = [2, 3, 4, 5, 6, 7, 8, 9, 10]
// Teen programs only serve rising-11th (TLI) and rising-12th (SCIT) graders,
// so their box shows just these two columns instead of the full camp range.
const TEEN_GRADES = [11, 12]

function gradeLabel(grade: number): string {
  if (grade === 2) return '2nd'
  if (grade === 3) return '3rd'
  return `${grade}th`
}

type Gender = 'girls' | 'boys'
const GENDERS: ReadonlyArray<{ key: Gender; label: string; code: 'F' | 'M'; letter: string }> = [
  { key: 'girls', label: 'Girls', code: 'F', letter: 'G' },
  { key: 'boys', label: 'Boys', code: 'M', letter: 'B' },
]

type CellStatus = MaxStatus | 'na'

/** A grade the session takes wears the session's one status; any other grade is not its own. */
function statusForGrade(group: GroupAvailability, grade: number): CellStatus {
  const { min_grade: min, max_grade: max } = group
  if (min !== null && max !== null && (grade < min || grade > max)) return 'na'
  return group.status
}

const LOOK = TABLE_LOOK.availability
/** A waitlist count in a grade's cell. */
const WAITING = 'text-[10px] font-bold text-amber-800 dark:text-amber-400'
const TONE: Record<CellStatus, string> = {
  not_set: AVAIL_TONE.notSet,
  open: AVAIL_TONE.open,
  limited: AVAIL_TONE.limited,
  full: AVAIL_TONE.full,
  na: AVAIL_TONE.na,
}

/** Places left under the Max, or null with none to count against. */
const leftOf = (g: GroupAvailability): number | null => (g.max === null ? null : g.max - g.enrolled)

type AvailField = 'name' | 'enrolled' | 'max' | 'left' | 'girls' | 'girlsWl' | 'boys' | 'boysWl'

function availSortValue(session: SessionAvailabilityData, field: AvailField): SortValue {
  switch (field) {
    case 'name':
      return session.session_name
    case 'enrolled':
      return session.enrolled
    case 'max':
      return session.max
    case 'left':
      return leftOf(session)
    case 'girls':
    case 'boys':
      return session[field].enrolled
    case 'girlsWl':
      return session.girls.waitlisted
    case 'boysWl':
      return session.boys.waitlisted
  }
}

interface AvailSort {
  direction: (field: AvailField) => 'ascending' | 'descending' | null
  toggle: (field: AvailField) => void
}

const AVAIL_HEADERS = [
  'Session',
  'Group',
  'Status',
  'Enrolled',
  'Max',
  'Places left',
  'Waitlisted',
  ...GENDERS.flatMap((g) => [`${g.label} enrolled`, `${g.label} waitlisted`]),
  'AG cabins enrolled',
  ...GRADES.concat(TEEN_GRADES).flatMap((g) => [
    `${gradeLabel(g)} status`,
    `${gradeLabel(g)} waitlisted`,
    ...GENDERS.map(({ key }) => `${gradeLabel(g)} ${key} waitlisted`),
  ]),
]

const STATUS_WORD: Record<CellStatus, string> = {
  not_set: 'Max not set',
  open: 'open',
  limited: 'limited',
  full: 'full',
  na: 'na',
}

/** The matrix as a file: one row per session. AG cabins and teen programs are not counted by gender. */
function availabilityRows(
  groups: ReadonlyArray<{
    label: string
    rows: ReadonlyArray<GroupAvailability & Partial<SessionAvailabilityData>>
    grades: readonly number[]
  }>
): Array<Array<string | number | null>> {
  return groups.flatMap(({ label, rows, grades }) =>
    rows.map((s) => [
      s.session_name,
      label,
      STATUS_WORD[s.status],
      s.enrolled,
      s.max,
      leftOf(s),
      s.waitlisted,
      ...GENDERS.flatMap(({ key }) => [s[key]?.enrolled ?? null, s[key]?.waitlisted ?? null]),
      s.cabins_enrolled ?? null,
      ...GRADES.concat(TEEN_GRADES).flatMap((g) => [
        grades.includes(g) ? STATUS_WORD[statusForGrade(s, g)] : 'na',
        s.waitlisted_by_grade[g] ?? 0,
        ...GENDERS.map(({ key }) => (s[key] ? (s[key].waitlisted_by_grade[g] ?? 0) : null)),
      ]),
    ])
  )
}

interface Waiters {
  count: number
  gender: Gender | null
  persons: WaitlistedPerson[]
  grade?: number
}

interface WaitlistHandlers {
  onHover: (e: React.MouseEvent, waiters: Waiters) => void
  onMove: (e: React.MouseEvent) => void
  onLeave: () => void
}

/** The total waiting, as a pill that opens them. */
function WaitlistPill({
  waiters,
  hover,
  onOpen,
}: {
  waiters: Waiters
  hover: WaitlistHandlers
  onOpen: () => void
}) {
  if (waiters.count === 0) return <span className="text-muted-foreground">&mdash;</span>
  return (
    <ChipButton
      shape="full-1.5x0-10-b+f+border+cursor-pointer+justify-center"
      tone="amber-50.amber-800.b-amber-400.d-amber-900_30.amber-400"
      onMouseEnter={(e) => {
        hover.onHover(e, waiters)
      }}
      onMouseMove={hover.onMove}
      onMouseLeave={hover.onLeave}
      onClick={onOpen}
    >
      {formatCount(waiters.count)}
    </ChipButton>
  )
}

/**
 * One table: a row per group, its enrolled, its Max and the places left, then its grades in its one status. A
 * session's girls and boys are counts beside it, with no status of their own (owner, 2026-12-23); a quest, an
 * all-gender cabin and a teen program are one group and show one waitlist.
 */
function AvailabilityTable<T extends GroupAvailability>({
  rows,
  grades,
  headLook,
  nameOf = (row) => row.session_name,
  gendersOf,
  sort,
  hover,
  onOpen,
}: {
  rows: readonly T[]
  grades: readonly number[]
  headLook: string
  nameOf?: (row: T) => string
  /** The counts by gender, on a table of camp sessions. */
  gendersOf?: (row: T) => Pick<SessionAvailabilityData, Gender | 'cabins_enrolled'>
  sort?: AvailSort
  hover: WaitlistHandlers
  onOpen: (row: T, gender: Gender | null, grade?: number) => void
}) {
  const withCabins = gendersOf !== undefined && rows.some((r) => gendersOf(r).cabins_enrolled > 0)
  const head = (label: string, field: AvailField, look = headLook, title?: string) =>
    sort ? (
      <TableSortHeader
        bare
        label={label}
        align={field === 'name' ? 'left' : 'center'}
        {...(title && { title })}
        direction={sort.direction(field)}
        onSort={() => {
          sort.toggle(field)
        }}
        className={look}
      />
    ) : (
      <th className={look}>{label}</th>
    )

  const gradeCell = (row: T, grade: number) => {
    const look = `${LOOK.td} ${TONE[statusForGrade(row, grade)]}`
    const genders = gendersOf?.(row)
    if (genders)
      return (
        <td key={grade} className={look}>
          <span className="flex flex-wrap justify-center gap-x-1.5">
            {GENDERS.map(({ key, letter }) => {
              const count = genders[key].waitlisted_by_grade[grade] ?? 0
              return (
                count > 0 && (
                  <button
                    key={key}
                    type="button"
                    onMouseEnter={(e) => {
                      hover.onHover(e, { count, gender: key, persons: [], grade })
                    }}
                    onMouseMove={hover.onMove}
                    onMouseLeave={hover.onLeave}
                    onClick={() => {
                      onOpen(row, key, grade)
                    }}
                  >
                    <span className={WAITING}>{`${formatCount(count)} ${letter}`}</span>
                  </button>
                )
              )
            })}
          </span>
        </td>
      )
    const count = row.waitlisted_by_grade[grade] ?? 0
    if (count === 0) return <td key={grade} className={look} />
    return (
      <td
        key={grade}
        className={`${look} cursor-pointer`}
        onMouseEnter={(e) => {
          hover.onHover(e, { count, gender: null, persons: [], grade })
        }}
        onMouseMove={hover.onMove}
        onMouseLeave={hover.onLeave}
        onClick={() => {
          onOpen(row, null, grade)
        }}
      >
        <span className={WAITING}>{formatCount(count)}</span>
      </td>
    )
  }

  const waitlist = (row: T, gender: Gender | null, from: Waiting) => (
    <td className={LOOK.td}>
      <WaitlistPill
        waiters={{ count: from.waitlisted, gender, persons: from.waitlisted_persons }}
        hover={hover}
        onOpen={() => {
          onOpen(row, gender)
        }}
      />
    </td>
  )

  return (
    <div className="overflow-x-auto">
      <table className={LOOK.table}>
        <thead>
          <tr>
            {head('Session', 'name', LOOK.pinHead)}
            {head('Enrolled', 'enrolled')}
            {head('Max', 'max')}
            {head('Left', 'left', headLook, 'Places left under the Max')}
            {grades.map((g) => (
              <th key={g} className={headLook}>
                {gradeLabel(g)}
              </th>
            ))}
            {gendersOf ? (
              <>
                {head('Girls', 'girls', LOOK.thGirls)}
                {head('WL', 'girlsWl', LOOK.thGirls)}
                {head('Boys', 'boys', LOOK.thBoys)}
                {head('WL', 'boysWl', LOOK.thBoys)}
                {withCabins && <th className={LOOK.thPurple}>AG</th>}
              </>
            ) : (
              <th className={headLook}>WL</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const genders = gendersOf?.(row)
            const left = leftOf(row)
            return (
              <tr key={`${String(row.session_cm_id)}-${row.session_name}`}>
                <td className={LOOK.pinCell}>{nameOf(row)}</td>
                <td className={LOOK.tdNumber}>{formatCount(row.enrolled)}</td>
                {left === null ? (
                  <td colSpan={2} className={LOOK.tdGap}>
                    {maxGap(row.max_missing)}
                  </td>
                ) : (
                  <>
                    <td className={LOOK.tdNumber}>{formatCount(row.max)}</td>
                    <td className={`${LOOK.tdNumber} whitespace-nowrap`}>{placesLeft(left)}</td>
                  </>
                )}
                {grades.map((g) => gradeCell(row, g))}
                {genders ? (
                  <>
                    <td className={LOOK.tdNumber}>{formatCount(genders.girls.enrolled)}</td>
                    {waitlist(row, 'girls', genders.girls)}
                    <td className={LOOK.tdNumber}>{formatCount(genders.boys.enrolled)}</td>
                    {waitlist(row, 'boys', genders.boys)}
                    {withCabins && (
                      <td className={LOOK.tdNumber}>
                        {genders.cabins_enrolled > 0 ? formatCount(genders.cabins_enrolled) : '—'}
                      </td>
                    )}
                  </>
                ) : (
                  waitlist(row, null, row)
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** `split`: a table on show marks its waiting campers by girls and boys (camp sessions only). */
function Legend({ split }: { split: boolean }) {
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
          swatch: <span className={WAITING}>{split ? '4 G' : '4'}</span>,
          label: split ? 'Waitlisted (grade): G girls, B boys' : 'Waitlisted (grade)',
        },
        {
          key: 'total',
          swatch: (
            <Chip
              shape="full-1.5x0-10-b+f+border+justify-center"
              tone="amber-50.amber-800.b-amber-400.d-amber-900_30.amber-400"
            >
              12
            </Chip>
          ),
          label: 'Waitlisted (total)',
        },
      ]}
    />
  )
}

export default function SessionAvailability() {
  const { currentYear } = useCurrentYear()
  const { selectedSessionCmId, sessionTypesParam, activeSessionTypes, durationParam } =
    useMetricsSession()
  const { data, isLoading, error, refetch, isPlaceholderData } = useSessionAvailability(
    currentYear,
    sessionTypesParam,
    selectedSessionCmId ?? undefined,
    durationParam
  )

  const { camp: campSessions, quest: questSessions } = useMemo(
    () => splitCampAndQuest(data?.sessions ?? []),
    [data?.sessions]
  )

  const sort = useTableSort<AvailField>('name')
  const sortSessions = (list: SessionAvailabilityData[]) =>
    sort.apply(list, (session, field) => availSortValue(session, field))

  // Tooltip state
  const [tooltipData, setTooltipData] = useState<Waiters | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })

  // Drilldown
  const { setFilter, DrilldownModal } = useDrilldown({
    year: currentYear,
    sessionTypes: [...activeSessionTypes],
    statusFilter: ['waitlisted'],
    sessionCmId: selectedSessionCmId ?? undefined,
    duration: durationParam,
  })

  const hover: WaitlistHandlers = {
    onHover: (e, waiters) => {
      setTooltipData(waiters)
      setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
    },
    onMove: (e) => {
      if (tooltipData) setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
    },
    onLeave: () => {
      setTooltipData(null)
    },
  }

  /** Open who waits: a whole group's pill, or one grade of it. */
  const openWaitlist = (
    type: 'waitlist_session_gender' | 'waitlist_teen_program',
    value: string,
    who: string,
    name: string,
    grade: number | undefined
  ) => {
    setTooltipData(null)
    setFilter({
      type,
      value: grade === undefined ? value : `${value}:${String(grade)}`,
      label: `${who} Waitlisted — ${name}${grade === undefined ? '' : ` (${gradeLabel(grade)})`}`,
      titleFormat: 'adjective',
      statusOverride: ['waitlisted'],
      waitlistContext: true,
    })
  }
  const openSession = (row: GroupAvailability, gender: Gender | null, grade?: number) => {
    const one = GENDERS.find((g) => g.key === gender)
    openWaitlist(
      'waitlist_session_gender',
      `${String(row.session_cm_id)}:${one?.code ?? ''}`,
      one?.label ?? 'Campers',
      row.session_name,
      grade
    )
  }
  // Teen rows aggregate under session_cm_id=0, so the drilldown is keyed on the
  // teen program type (scit/tli); the backend resolves it to real session ids.
  const openTeen = (row: TeenSessionAvailabilityData, _gender: Gender | null, grade?: number) => {
    openWaitlist('waitlist_teen_program', row.session_type, 'Campers', row.session_name, grade)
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
          return (
            <StateLine tone="muted" as="div" className="flex items-center justify-center py-12">
              No availability data for the selected filters
            </StateLine>
          )
        }

        const { ag_sessions } = guardedData
        const teenSessions = guardedData.teen_sessions
        const shownCamp = sortSessions(campSessions)
        const shownQuest = sortSessions(questSessions)

        return (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-foreground text-lg font-semibold">Session Availability</h2>
                <p className="text-muted-foreground text-sm">
                  Each session&apos;s enrolled campers against its Max, by grade, for {currentYear}
                </p>
              </div>
              <TableExportButtons
                filename={csvFilename(currentYear, 'Session Availability')}
                headers={AVAIL_HEADERS}
                rows={availabilityRows([
                  { label: 'Sessions', rows: shownCamp, grades: GRADES },
                  { label: 'Quests', rows: shownQuest, grades: GRADES },
                  { label: 'AG Sessions', rows: ag_sessions, grades: GRADES },
                  { label: 'Teen Programs', rows: teenSessions, grades: TEEN_GRADES },
                ])}
              />
            </div>

            <Card pad="4" tour="reg-availability-heatmap">
              <div className="space-y-6">
                {/* Camp sessions matrix (main + embedded) */}
                {campSessions.length > 0 && (
                  <AvailabilityTable
                    rows={shownCamp}
                    grades={GRADES}
                    headLook={LOOK.th}
                    gendersOf={(row) => row}
                    sort={sort}
                    hover={hover}
                    onOpen={openSession}
                  />
                )}

                {/* AG Sessions + Teen Programs share one row: AG is the wide
                    2/3 column, the teen box slides into the narrow 1/3 column.
                    Either may be absent depending on the selected scope. */}
                {(ag_sessions.length > 0 || teenSessions.length > 0) && (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                    {/* AG Sessions */}
                    {ag_sessions.length > 0 && (
                      <div
                        data-section="ag"
                        className={teenSessions.length > 0 ? 'lg:col-span-2' : 'lg:col-span-3'}
                      >
                        <h4 className="text-muted-foreground mb-3 text-sm font-semibold">
                          AG Sessions
                        </h4>
                        <AvailabilityTable
                          rows={ag_sessions}
                          grades={GRADES}
                          headLook={LOOK.thPurple}
                          nameOf={(row) => sessionName(row.session_name, undefined, 'matrix')}
                          hover={hover}
                          onOpen={openSession}
                        />
                      </div>
                    )}

                    {/* Teen Programs (SCIT / TLI) — 11th & 12th grade only */}
                    {teenSessions.length > 0 && (
                      <div
                        data-section="teen"
                        className={ag_sessions.length > 0 ? 'lg:col-span-1' : 'lg:col-span-3'}
                      >
                        <h4 className="text-muted-foreground mb-3 text-sm font-semibold">
                          Teen Programs
                        </h4>
                        <AvailabilityTable
                          rows={teenSessions}
                          grades={TEEN_GRADES}
                          headLook={LOOK.thTeal}
                          hover={hover}
                          onOpen={openTeen}
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Quest sessions */}
                {questSessions.length > 0 && (
                  <div>
                    <h4 className="text-muted-foreground mb-3 text-sm font-semibold">Quests</h4>
                    <AvailabilityTable
                      rows={shownQuest}
                      grades={GRADES}
                      headLook={LOOK.th}
                      sort={sort}
                      hover={hover}
                      onOpen={openSession}
                    />
                  </div>
                )}
              </div>

              <Legend split={campSessions.length > 0} />
            </Card>

            <WaitlistTooltip
              isVisible={tooltipData !== null}
              position={tooltipPos}
              totalCount={tooltipData?.count ?? 0}
              genderLabel={tooltipData?.gender ?? ''}
              persons={tooltipData?.persons ?? []}
              gradeSuffix={
                tooltipData?.grade == null ? undefined : `(${gradeLabel(tooltipData.grade)})`
              }
            />

            <DrilldownModal />
          </div>
        )
      }}
    </QueryGuard>
  )
}
