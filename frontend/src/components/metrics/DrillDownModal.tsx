/**
 * DrillDownModal - Modal displaying attendees matching a chart segment.
 *
 * Features:
 * - Header with count and filter description
 * - Search input to filter displayed results
 * - Sortable columns
 * - CSV export
 * - Rows: Campers | Enrollments (decision 8, #3207): one row per camper, or one per enrollment,
 *   newest first by the list's own date
 * - Enrolled on (decision 37) on lists of enrolled campers; the CSV adds Zip and Caregivers
 *   (decisions 13, 44), never as modal columns
 * - Group: Flat | Household (decision 39, PR 6b): every list, Retention included, can group its
 *   rows by the camper's primary childhood household; the CSV always has its Household ID
 */

import { formatCount } from '../../utils/numberFormat'
import { Fragment, useState, useMemo, useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { keepSeason } from '../../utils/programUrls'
import { X, ArrowUpDown } from 'lucide-react'
import { SortIcon } from './SortIcon'
import {
  SortableColumnHeader,
  type SortDirection as HeaderSortDirection,
} from '../../kit/SortableColumnHeader'
import { useDrilldownAttendees, type OtherSeason } from '../../hooks/useDrilldownAttendees'
import { calledFullName, withoutQuotes } from '../../utils/nickname'
import { sessionName } from '../../utils/sessionName'
import { buildCsvContent, downloadCsv as triggerCsvDownload } from '../../utils/csvExport'
import { campToday, formatLongDate } from '../../kit/dates'
import { Chip } from '../../kit/Chip'
import { CsvButton } from '../../kit/CsvButton'
import { Cut } from '../../kit/Cut'
import type { RowsMode } from './exportFilename'
import { useCsvFilename } from '../../hooks/useCsvFilename'
import { Segmented } from '../../kit/Segmented'
import { DefinitionNotes, DefRef, type DefinitionNote } from '../../kit/DefinitionNotes'
import { KIT_BTN2_BAR, KIT_GLYPH_BTN } from '../../kit/tokens'
import { ToolbarRow, ToolbarText } from '../../kit/ToolbarParts'
import { ToolbarSearch } from '../../kit/ToolbarSearch'
import { matchesSearch } from '../../kit/table'
import { TABLE_LOOK, roomy } from '../../kit/tableLooks'
import { groupByHousehold, householdCountWords } from './householdGroups'
import { GenderFallbackLine } from './genderIdentityNotes'
import { genderDisplayName } from '../../kit/genderIdentity'
import { isRetired, retiredSinceDate } from '../../utils/retired'
import type { DrilldownAttendee, DrilldownFilter, DrilldownSession } from '../../types/metrics'
import { FailedLine } from '../../kit/QueryGuard'
import { EmptyPanel, ErrorPanel, LoadingBlock } from '../../kit/States'
import { DialogFrame } from '../../kit/DialogFrame'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import type { OneOrMore, PickedSessions } from '../../utils/analyticsPick'

/** A list of people, with air (owner, 2026-12-31). */
const LOOK = roomy(TABLE_LOOK.list)
const HEAD_BTN = 'hover:text-foreground font-semibold'
/** A head's note mark, in a line of its own: as the button's own flex item it can't be raised, and reads as a figure. */
const HEAD_NOTE = (
  <span>
    <DefRef n={1} />
  </span>
)
const NOBODY: DrilldownAttendee[] = []

/** Get display session name: comma-joined if multi-session, fallback to single session_name. */
function getSessionDisplay(a: DrilldownAttendee, year: number): string {
  if (a.sessions && a.sessions.length > 0) {
    return a.sessions.map((s) => sessionName(s.session_name, 'short', year)).join(', ')
  }
  return sessionName(a.session_name, 'short', year)
}

/** Get enrolled sessions display: comma-joined or "—" if empty. */
function getEnrolledDisplay(a: DrilldownAttendee, year: number): string {
  if (a.enrolled_sessions && a.enrolled_sessions.length > 0) {
    return a.enrolled_sessions.map((s) => sessionName(s.session_name, 'short', year)).join(', ')
  }
  return '—'
}

/** A calendar date ("Dec 17, 2025"). `effective_date` is a day stored as midnight UTC, so it is
 *  read by its YYYY-MM-DD part: through `new Date()` it would show the day before in a western zone. */
function formatDay(value: string | undefined | null): string {
  if (!value) return '—'
  return formatLongDate(value)
}

/** A moment's day on camp time ("Mar 3, 2026"). `enrollment_date` is a true UTC instant
 *  (CampMinder's PostDate), so its day is the Pacific one, whatever zone the browser is in. */
function formatCampDay(value: string | undefined | null): string {
  if (!value) return '—'
  const at = new Date(value.replace(' ', 'T'))
  if (Number.isNaN(at.getTime())) return value
  return formatLongDate(campToday(at))
}

/** The registration date as shown: each source keeps its own reading (see formatDay, formatCampDay). */
function formatRegistrationDate(a: DrilldownAttendee): string {
  return a.effective_date ? formatDay(a.effective_date) : formatCampDay(a.enrollment_date)
}

/** Registered as shown. Beside Enrolled on it is effective_date alone, never the status date a
 *  second time; elsewhere it falls back to the status date (formatRegistrationDate). */
function formatRegisteredBeside(a: DrilldownAttendee, besideEnrolledOn: boolean): string {
  return besideEnrolledOn ? formatDay(a.effective_date) : formatRegistrationDate(a)
}

/** Registered's sortable day, read the way formatRegisteredBeside shows it. */
function registeredKey(a: DrilldownAttendee, besideEnrolledOn: boolean): string {
  return besideEnrolledOn || a.effective_date
    ? dayKey(a.effective_date)
    : campDayKey(a.enrollment_date)
}

/** A calendar date's sortable day: its YYYY-MM-DD part (see formatDay). */
function dayKey(value: string | undefined | null): string {
  return value ? value.slice(0, 10) : ''
}

/** An instant's sortable day: its camp-time YYYY-MM-DD (see formatCampDay). */
function campDayKey(value: string | undefined | null): string {
  if (!value) return ''
  const at = new Date(value.replace(' ', 'T'))
  return Number.isNaN(at.getTime()) ? value : campToday(at)
}

const ROWS_OPTIONS = [
  { value: 'campers', label: 'Campers' },
  { value: 'enrollments', label: 'Enrollments' },
] as const

type GroupMode = 'flat' | 'household'

/** Enrolled In and the Other Sessions lists read past the page's filter (G20-09), so the list says how far. */
const looksElsewhereNote = (term: 'Enrolled In' | 'No Other Sessions'): DefinitionNote => ({
  n: 1,
  term,
  text: `${term}: Looks across any summer or teen session this season, whatever filter is picked.`,
})

const GROUP_OPTIONS = [
  { value: 'flat', label: 'Flat' },
  { value: 'household', label: 'Household' },
] as const

function earliest(values: ReadonlyArray<string | null | undefined>): string | undefined {
  let first: string | undefined
  for (const value of values) if (value && (first === undefined || value < first)) first = value
  return first
}

/** `a` with its two dates replaced (a missing one stays missing). */
function withDates(
  a: DrilldownAttendee,
  effective: string | null | undefined,
  enrolled: string | null | undefined
): DrilldownAttendee {
  const row: DrilldownAttendee = { ...a }
  delete row.effective_date
  delete row.enrollment_date
  if (effective) row.effective_date = effective
  if (enrolled) row.enrollment_date = enrolled
  return row
}

/** Campers mode: one row per camper. With two or more enrollments, both sessions share the
 *  Session cell (as today) and each date is the earliest of them. */
function camperRow(a: DrilldownAttendee): DrilldownAttendee {
  const sessions = a.sessions ?? []
  if (sessions.length < 2) return a
  return withDates(
    a,
    earliest(sessions.map((s) => s.effective_date)) ?? a.effective_date,
    earliest(sessions.map((s) => s.enrollment_date)) ?? a.enrollment_date
  )
}

/** Enrollments mode: one row per session in the camper's Session cell, each with its own dates. */
function enrollmentRows(a: DrilldownAttendee): DrilldownAttendee[] {
  const sessions = a.sessions ?? []
  if (sessions.length < 2) return [a]
  return sessions.map((s: DrilldownSession) => ({
    ...withDates(a, s.effective_date, s.enrollment_date),
    session_name: s.session_name,
    session_cm_id: s.session_cm_id,
    sessions: [s],
  }))
}

type CsvColumn = readonly [header: string, cell: (a: DrilldownAttendee) => string | number]

interface DrillDownModalProps {
  year: number
  filter: DrilldownFilter | null
  sessionCmId?: PickedSessions | undefined
  sessionTypes?: string[] | undefined
  statusFilter?: string[] | undefined
  duration?: OneOrMore<string> | undefined
  allParts?: boolean | undefined
  countedTogether?: string | undefined
  otherSeason?: OtherSeason | undefined
  /** The season its figure is read beside (`useDrilldown`) */
  beside?: number | undefined
  onClose: () => void
}

type SortField =
  | 'name'
  | 'grade'
  | 'gender'
  | 'school'
  | 'city'
  | 'session'
  | 'years'
  | 'enrolled'
  | 'enrolled_current'
  | 'registration'
  | 'enrolled_on'
  | 'cancelled'
type SortDirection = 'asc' | 'desc'

export function DrillDownModal({
  year,
  filter,
  sessionCmId,
  sessionTypes,
  statusFilter,
  duration,
  allParts,
  countedTogether,
  otherSeason,
  beside,
  onClose,
}: DrillDownModalProps) {
  const csvFile = useCsvFilename()
  const { search } = useLocation()
  // Another season's camper opens in that season: this one may have no record of them
  const camperSeason = otherSeason ? `?year=${String(year)}` : search
  // `??` never reached waitlistContext (startsWith returns a boolean), so the Waitlist page's grade
  // bars and gender rings opened the default columns (decision 43).
  const isWaitlistDrilldown =
    (filter?.type.startsWith('waitlist_') ?? false) || filter?.waitlistContext === true

  const [searchTerm, setSearchTerm] = useState('')
  // Today's "View all" opens at Enrollments, newest first by Enrolled on (#3207 PR 8)
  const opensAtEnrollments = filter?.initialRows === 'enrollments'
  const [sortField, setSortField] = useState<SortField>(
    opensAtEnrollments ? 'enrolled_on' : isWaitlistDrilldown ? 'registration' : 'name'
  )
  const [sortDirection, setSortDirection] = useState<SortDirection>(
    opensAtEnrollments ? 'desc' : 'asc'
  )
  const isRetentionDrilldown = !!filter?.retentionContext
  // Who came back is read one season later than the session they came from
  const enrolledYear = filter?.retentionContext?.compareYear ?? year
  const isCancellationDrilldown = filter?.type.startsWith('cancellation_') ?? false
  // These cancellation types use default layout (School + Session columns)
  const isCancellationDefaultLayout =
    filter?.type === 'cancellation_no_other_sessions' || filter?.type === 'cancellation_re_enrolled'
  // Show special cancellation columns (Cancelled Session + Enrolled In)
  const isCancellationSpecial = isCancellationDrilldown && !isCancellationDefaultLayout
  const isDefaultLayout = !isWaitlistDrilldown && !isRetentionDrilldown && !isCancellationSpecial
  // "Enrolled on" only on lists of enrolled campers (owner Q-EN): on a cancelled or waitlisted row
  // enrollment_date is the date of that status, not of an enrollment.
  const showEnrolledOn =
    filter?.type === 'cancellation_re_enrolled' ||
    (isDefaultLayout &&
      !isCancellationDrilldown &&
      (filter?.statusOverride ?? statusFilter ?? ['enrolled']).every((s) => s === 'enrolled'))
  // A retention list asks whether a person came back, so it stays one row per camper.
  const showRowsSwitch = !isRetentionDrilldown
  const [rowsMode, setRowsMode] = useState<RowsMode>(opensAtEnrollments ? 'enrollments' : 'campers')
  const mode: RowsMode = showRowsSwitch ? rowsMode : 'campers'
  // "Newest first" reads each list's own date (mock, small proposals).
  const newestField: SortField = isWaitlistDrilldown
    ? 'registration'
    : isCancellationSpecial
      ? 'cancelled'
      : showEnrolledOn
        ? 'enrolled_on'
        : 'registration'

  // Every list opens Flat (owner ruling #37): the choice is never remembered.
  const [groupMode, setGroupMode] = useState<GroupMode>('flat')
  const grouped = groupMode === 'household'
  // Groups start open (#38). Which are closed is view state only, reset when Rows or Group changes.
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const changeGroupMode = (next: GroupMode) => {
    setGroupMode(next)
    setFolded(new Set())
  }

  const changeRowsMode = (next: RowsMode) => {
    setRowsMode(next)
    setFolded(new Set())
    setSortField(
      next === 'enrollments' ? newestField : isWaitlistDrilldown ? 'registration' : 'name'
    )
    setSortDirection(next === 'enrollments' ? 'desc' : 'asc')
  }
  const formatRegistered = (a: DrilldownAttendee) => formatRegisteredBeside(a, showEnrolledOn)

  const { data, isLoading, error, refetch, isRefetchError } = useDrilldownAttendees({
    year,
    filter,
    sessionCmId,
    sessionTypes,
    statusFilter,
    duration,
    allParts,
    beside,
    otherSeason,
  })
  const attendees = data ?? NOBODY

  // Handle escape key to close modal.
  //
  // CORRECT AS-IS, no overlay token (kindred#2237): it IS a full-viewport
  // modal (the fixed backdrop below), but its single mount site
  // (`hooks/useDrilldown.tsx`, on the metrics pages) puts no other
  // Escape-handling surface on screen with it — nothing to yield to, and
  // nothing that needs to yield to it.
  useEffect(() => {
    if (!filter) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [filter, onClose])

  // One row per camper, or one per enrollment; Today's window keeps the enrollments Enrolled on since a day
  const since = filter?.enrolledSince
  const rows = useMemo(() => {
    const all =
      mode === 'enrollments' ? attendees.flatMap(enrollmentRows) : attendees.map(camperRow)
    if (!since) return all
    const enrolledDays = (a: DrilldownAttendee) =>
      a.sessions?.length
        ? a.sessions.map((s) => campDayKey(s.enrollment_date))
        : [campDayKey(a.enrollment_date)]
    return all.filter((a) => enrolledDays(a).some((day) => day !== '' && day >= since))
  }, [attendees, mode, since])

  // Filter rows by search term: every word in some field, so a full name finds its camper. School and the other sessions
  // are searched only on the lists that show them
  const filteredAttendees = useMemo(
    () =>
      rows.filter((a) =>
        matchesSearch(
          [
            a.first_name,
            a.last_name,
            a.preferred_name ?? null,
            isDefaultLayout ? (a.school ?? null) : null,
            a.city ?? null,
            a.state ?? null,
            getSessionDisplay(a, year),
            isDefaultLayout ? null : getEnrolledDisplay(a, enrolledYear),
          ],
          withoutQuotes(searchTerm)
        )
      ),
    [rows, searchTerm, isDefaultLayout, year, enrolledYear]
  )

  // Sort attendees
  const sortedAttendees = useMemo(() => {
    const sorted = [...filteredAttendees]
    sorted.sort((a, b) => {
      let aVal: string | number | null | undefined
      let bVal: string | number | null | undefined

      switch (sortField) {
        case 'name':
          aVal = `${a.last_name} ${a.first_name}`.toLowerCase()
          bVal = `${b.last_name} ${b.first_name}`.toLowerCase()
          break
        case 'grade':
          aVal = a.grade ?? -1
          bVal = b.grade ?? -1
          break
        case 'gender':
          aVal = a.gender ?? ''
          bVal = b.gender ?? ''
          break
        case 'school':
          aVal = a.school?.toLowerCase() ?? ''
          bVal = b.school?.toLowerCase() ?? ''
          break
        case 'city':
          aVal = a.city?.toLowerCase() ?? ''
          bVal = b.city?.toLowerCase() ?? ''
          break
        case 'session':
          aVal = getSessionDisplay(a, year).toLowerCase()
          bVal = getSessionDisplay(b, year).toLowerCase()
          break
        case 'years':
          aVal = a.years_at_camp ?? 0
          bVal = b.years_at_camp ?? 0
          break
        case 'enrolled':
          aVal = getEnrolledDisplay(a, enrolledYear).toLowerCase()
          bVal = getEnrolledDisplay(b, enrolledYear).toLowerCase()
          break
        case 'enrolled_current':
          aVal = getEnrolledDisplay(a, enrolledYear).toLowerCase()
          bVal = getEnrolledDisplay(b, enrolledYear).toLowerCase()
          break
        case 'registration':
          aVal = registeredKey(a, showEnrolledOn)
          bVal = registeredKey(b, showEnrolledOn)
          break
        case 'enrolled_on':
        case 'cancelled':
          aVal = campDayKey(a.enrollment_date)
          bVal = campDayKey(b.enrollment_date)
          break
      }

      // Nulls/empty last for date sorts
      if (
        sortField === 'registration' ||
        sortField === 'cancelled' ||
        sortField === 'enrolled_on'
      ) {
        if (!aVal && bVal) return 1
        if (aVal && !bVal) return -1
      }
      if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1
      if (aVal > bVal) return sortDirection === 'asc' ? 1 : -1
      // Ties read by name, A to Z, whichever way the column runs
      const aName = `${a.last_name} ${a.first_name}`.toLowerCase()
      const bName = `${b.last_name} ${b.first_name}`.toLowerCase()
      return aName < bName ? -1 : aName > bName ? 1 : 0
    })
    return sorted
  }, [filteredAttendees, sortField, sortDirection, showEnrolledOn, year, enrolledYear])

  // Each household sits where its first camper sits in the sort (#39); search empties drop out,
  // but a group keeps the name and town its whole household gives it.
  const groups = useMemo(
    () => (grouped ? groupByHousehold(sortedAttendees, rows) : []),
    [grouped, sortedAttendees, rows]
  )
  // The list's order on screen, which the CSV follows (a closed group's rows included).
  const listedRows = grouped ? groups.flatMap((g) => g.rows) : sortedAttendees
  const anyFolded = groups.some((g) => folded.has(g.key))
  const allFolded = groups.every((g) => folded.has(g.key))
  const toggleFold = (key: string) =>
    setFolded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDirection('asc')
    }
  }

  const headerDirection = (field: SortField): HeaderSortDirection | null =>
    sortField === field ? (sortDirection === 'desc' ? 'descending' : 'ascending') : null

  /** Same faint ArrowUpDown-when-inactive treatment for every column — unlike
   *  the other two sites converted for #2068, this one shows a sort affordance
   *  even before a column is ever clicked. */
  const headerIndicator = (field: SortField) => (
    <SortIcon
      field={field}
      activeField={sortField}
      direction={sortDirection}
      inactiveIcon={ArrowUpDown}
      inactiveClassName="h-3 w-3 opacity-50"
    />
  )

  const downloadCsv = () => {
    // Zip and Caregivers are CSV-only (decisions 13, 44); Age is the server's season-year rule.
    const lead: CsvColumn[] = [
      ['CampMinder ID', (a) => a.person_id],
      ['Name', calledFullName],
      ['Grade', (a) => a.grade ?? ''],
      // #80: identity as the list shows it, and the binary Gender field beside it.
      ['Gender identity', (a) => (a.gender ? genderDisplayName(a.gender) : '')],
      ['Gender field', (a) => a.gender_field ?? ''],
      ['Age', (a) => a.age ?? ''],
      ['School', (a) => a.school ?? ''],
      ['City', (a) => a.city ?? ''],
      ['State', (a) => a.state ?? ''],
      ['Zip', (a) => a.zip ?? ''],
    ]
    const middle: CsvColumn[] = isWaitlistDrilldown
      ? [
          ['Waitlisted For', (a) => getSessionDisplay(a, year)],
          ['Enrolled In', (a) => getEnrolledDisplay(a, enrolledYear)],
          ['Applied', formatRegistrationDate],
        ]
      : isRetentionDrilldown
        ? [
            ['Prior Session', (a) => getSessionDisplay(a, year)],
            ['Session', (a) => getEnrolledDisplay(a, enrolledYear)],
          ]
        : isCancellationSpecial
          ? [
              ['Cancelled Session', (a) => getSessionDisplay(a, year)],
              ['Enrolled In', (a) => getEnrolledDisplay(a, enrolledYear)],
              ['Registered', (a) => formatDay(a.effective_date)],
              ['Cancelled', (a) => formatCampDay(a.enrollment_date)],
            ]
          : [
              ['Session', (a) => getSessionDisplay(a, year)],
              ['Registered', formatRegistered],
              ...(showEnrolledOn
                ? [
                    [
                      'Enrolled on',
                      (a: DrilldownAttendee) => formatCampDay(a.enrollment_date),
                    ] as const,
                  ]
                : []),
            ]
    const tail: CsvColumn[] = [
      ['Years at Camp', (a) => a.years_at_camp ?? ''],
      ['Status', (a) => a.status],
      ['Returning', (a) => (a.is_returning ? 'Yes' : isRetentionDrilldown ? 'DNR' : 'No')],
      // OD-08: the day CampMinder stopped returning the camper, on camp time; blank while live.
      [
        'No longer in CampMinder since',
        (a) => (isRetired(a.retired_at) ? retiredSinceDate(a.retired_at ?? '') : ''),
      ],
      // Grouped or not, every list's file has it (owner ruling #42).
      ['Household ID', (a) => a.household_cm_id ?? ''],
      ['Caregivers', (a) => (a.caregivers ?? []).join('; ')],
    ]
    const columns = [...lead, ...middle, ...tail]

    // The CSV follows the switches: one row per camper or per enrollment, in the list's order.
    const headers = columns.map(([header]) => header)
    const stringRows = listedRows.map((a) => columns.map(([, cell]) => String(cell(a))))
    const csv = buildCsvContent(headers, stringRows)
    triggerCsvDownload(csv, csvFile(year, filter?.label, mode))
  }

  // Numbered notes, never hover (owner Q-NOTE): what Enrolled on means, how far Enrolled In looks, what the CSV adds.
  const looksElsewhere =
    isWaitlistDrilldown ||
    isCancellationSpecial ||
    filter?.type === 'cancellation_no_other_sessions'
  const csvNote = showEnrolledOn || looksElsewhere ? 2 : 1
  const notes: DefinitionNote[] = [
    ...(looksElsewhere
      ? [looksElsewhereNote(isCancellationDefaultLayout ? 'No Other Sessions' : 'Enrolled In')]
      : []),
    ...(showEnrolledOn
      ? [
          {
            n: 1,
            text: 'Enrolled on is the day the camper became enrolled, on camp time (Pacific). Registered is the day they registered. A priority-day sign-up is often enrolled the next morning.',
            alsoBold: ['Enrolled on', 'Registered'],
          },
        ]
      : []),
    {
      n: csvNote,
      text: `The CSV also has each camper's zip, their household ID and caregivers (in the household's mailing-title order), and Age = ${String(year)} − birth year, the rule CampMinder uses (blank with no birth date).`,
    },
    ...(grouped
      ? [
          {
            n: csvNote + 1,
            text: "A household is the camper's primary childhood household in CampMinder, the one CampMinder groups by. It is named for its campers' surnames, with its town.",
            alsoBold: ['household'],
          },
        ]
      : []),
  ]
  // #80 / ruling 58: campers with no identity answer are counted by the Gender field; their cell carries
  // this note's number, and a visible line under the list says how many (nothing at 0).
  const fallbackCampers = new Set(
    sortedAttendees.filter((a) => a.gender_counted_by_field).map((a) => a.person_id)
  ).size
  const genderNoteN = fallbackCampers > 0 ? notes.length + 1 : undefined
  if (genderNoteN !== undefined) {
    notes.push({
      n: genderNoteN,
      term: 'Gender',
      text: `Gender: gender identity from CampMinder; a write-in counts as Self-described. ${formatCount(fallbackCampers)} of these campers ${fallbackCampers === 1 ? 'has' : 'have'} no gender identity answer and ${fallbackCampers === 1 ? 'is' : 'are'} counted by the Gender field (F as Girl/woman, M as Boy/man); their Gender cell is marked ${String(genderNoteN)}.`,
    })
  }
  const noun = mode === 'enrollments' ? 'enrollment' : 'camper'
  const titleNoun = mode === 'enrollments' ? 'Enrollment' : 'Camper'
  const plural = sortedAttendees.length === 1 ? '' : 's'
  // No number until the list is read, never 0: "Campers in Oakdale, CA"
  const counted = data !== undefined
  const shownCampers = new Set(sortedAttendees.map((a) => a.person_id)).size
  const showSchool = !isWaitlistDrilldown && !isRetentionDrilldown && !isCancellationSpecial
  // Name, Grade, Gender, City, the session column and Years, plus each layout's own columns.
  const columnCount =
    6 +
    (showSchool ? 1 : 0) +
    (isWaitlistDrilldown ? 2 : 0) +
    (isRetentionDrilldown ? 1 : 0) +
    (isCancellationSpecial ? 3 : 0) +
    (isDefaultLayout ? 1 : 0) +
    (showEnrolledOn ? 1 : 0)

  const attendeeRow = (attendee: DrilldownAttendee, index: number) => (
    <tr key={`${attendee.person_id}-${attendee.session_cm_id}-${index}`} className={LOOK.rowMid}>
      <td
        className={`${LOOK.td} max-w-[180px] truncate font-medium`}
        title={calledFullName(attendee)}
      >
        {/* A long name gives way, never the R */}
        <div className="flex items-center">
          <Link
            to={keepSeason(`/camper/${attendee.person_id}`, camperSeason)}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-forest-700 dark:hover:text-forest-400 min-w-0 transition-colors"
          >
            <Cut text={calledFullName(attendee)} title={null} />
          </Link>
          {attendee.is_returning && (
            <Chip shape="pill" tone="ok" className="ml-1.5">
              R
            </Chip>
          )}
        </div>
      </td>
      <td className={LOOK.tdMid}>{attendee.grade ?? '—'}</td>
      <td className={LOOK.tdMid}>
        {attendee.gender ? genderDisplayName(attendee.gender) : '—'}
        {attendee.gender_counted_by_field && genderNoteN !== undefined && (
          <DefRef n={genderNoteN} look="em80" />
        )}
      </td>
      {!isWaitlistDrilldown && !isRetentionDrilldown && !isCancellationSpecial && (
        <td className={`${LOOK.td} max-w-[160px] truncate`} title={attendee.school ?? undefined}>
          {attendee.school ?? '—'}
        </td>
      )}
      <td
        className={`${LOOK.td} max-w-[140px] truncate`}
        title={
          attendee.city
            ? attendee.state
              ? `${attendee.city}, ${attendee.state}`
              : attendee.city
            : undefined
        }
      >
        {attendee.city
          ? attendee.state
            ? `${attendee.city}, ${attendee.state}`
            : attendee.city
          : '—'}
      </td>
      <td className={LOOK.td}>{getSessionDisplay(attendee, year)}</td>
      {isWaitlistDrilldown && (
        <td
          className={`${LOOK.td} max-w-[180px] truncate`}
          title={getEnrolledDisplay(attendee, enrolledYear)}
        >
          {getEnrolledDisplay(attendee, enrolledYear)}
        </td>
      )}
      {isWaitlistDrilldown && <td className={LOOK.td}>{formatRegistrationDate(attendee)}</td>}
      {isRetentionDrilldown && (
        <td className={LOOK.td}>
          {getEnrolledDisplay(attendee, enrolledYear) !== '—'
            ? getEnrolledDisplay(attendee, enrolledYear)
            : '—'}
          {!attendee.is_returning && (
            <Chip shape="pill" tone="amber" className="ml-1.5">
              DNR
            </Chip>
          )}
        </td>
      )}
      {isCancellationSpecial && (
        <>
          <td
            className={`${LOOK.td} max-w-[180px] truncate`}
            title={getEnrolledDisplay(attendee, enrolledYear)}
          >
            {getEnrolledDisplay(attendee, enrolledYear)}
          </td>
          <td className={LOOK.td}>{formatDay(attendee.effective_date)}</td>
          <td className={LOOK.td}>{formatCampDay(attendee.enrollment_date)}</td>
        </>
      )}
      {isDefaultLayout && <td className={LOOK.td}>{formatRegistered(attendee)}</td>}
      {showEnrolledOn && <td className={LOOK.td}>{formatCampDay(attendee.enrollment_date)}</td>}
      <td className={LOOK.tdMid}>{attendee.years_at_camp ?? '—'}</td>
    </tr>
  )

  if (!filter) return null

  return (
    <DialogFrame variant="drilldown">
      {/* Header */}
      <div className="border-border flex items-center justify-between border-b px-6 py-4">
        <div>
          <h2 className="text-foreground text-lg font-semibold">
            {filter.titleFormat === 'adjective'
              ? `${counted ? `${formatCount(sortedAttendees.length)} ` : ''}${filter.label} ${titleNoun}${plural}`
              : counted
                ? `${formatCount(sortedAttendees.length)} ${noun}${plural} in ${filter.label}`
                : `${titleNoun}s in ${filter.label}`}
          </h2>
          <p className="text-muted-foreground text-sm">
            {isRetentionDrilldown
              ? `${filter.retentionContext?.baseYear} → ${filter.retentionContext?.compareYear} retention data`
              : otherSeason?.asOf
                ? `${year} as it stood on ${formatDay(otherSeason.asOf)}`
                : `${year} enrollment data`}
            {countedTogether && ` · ${countedTogether}`}
            {counted &&
              mode === 'enrollments' &&
              ` · ${formatCount(shownCampers)} camper${shownCampers !== 1 ? 's' : ''}`}
            {grouped &&
              groups.length > 0 &&
              ` · ${formatCount(groups.length)} household${groups.length !== 1 ? 's' : ''}`}
            {counted && searchTerm && ` (filtered from ${formatCount(rows.length)})`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <CsvButton
            onWhite
            onDownload={downloadCsv}
            disabled={sortedAttendees.length === 0}
            note={csvNote}
          />
          <button onClick={onClose} className={KIT_GLYPH_BTN}>
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* The Rows and Group switches, and the search */}
      <ToolbarRow
        variant="listDialog"
        right={
          <ToolbarSearch
            width={280}
            type="text"
            placeholder={
              isWaitlistDrilldown
                ? 'Search by name, city, session, enrolled...'
                : isRetentionDrilldown
                  ? 'Search by name, city, session...'
                  : isCancellationSpecial
                    ? 'Search by name, city, session...'
                    : 'Search by name, school, city, session...'
            }
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        }
      >
        {showRowsSwitch && (
          <>
            <ToolbarText variant="flabel">Rows</ToolbarText>
            <Segmented label="Rows" value={mode} options={ROWS_OPTIONS} onChange={changeRowsMode} />
          </>
        )}
        <ToolbarText variant="flabel">Group</ToolbarText>
        <Segmented
          label="Group"
          value={groupMode}
          options={GROUP_OPTIONS}
          onChange={changeGroupMode}
        />
        {/* Open All / Close All keep their space while Flat, so the switches never move (#36). */}
        <span
          data-fold-buttons=""
          aria-hidden={!grouped || undefined}
          className={grouped ? 'flex flex-none gap-2' : 'invisible flex flex-none gap-2'}
        >
          <button
            type="button"
            className={KIT_BTN2_BAR}
            disabled={!grouped || !anyFolded}
            onClick={() => setFolded(new Set())}
          >
            Open All
          </button>
          <button
            type="button"
            className={KIT_BTN2_BAR}
            disabled={!grouped || allFolded}
            onClick={() => setFolded(new Set(groups.map((g) => g.key)))}
          >
            Close All
          </button>
        </span>
      </ToolbarRow>

      {isRefetchError && <FailedLine className="px-6 pb-2" onRetry={() => void refetch()} />}

      {/* Table */}
      <div className="flex-1 overflow-auto">
        <table className={LOOK.table}>
          <thead className="sticky top-0 z-10">
            <tr>
              <SortableColumnHeader
                label="Name"
                direction={headerDirection('name')}
                onSort={() => handleSort('name')}
                indicator={headerIndicator('name')}
                className={LOOK.th}
                buttonClassName={HEAD_BTN}
              />
              <SortableColumnHeader
                label="Grade"
                direction={headerDirection('grade')}
                onSort={() => handleSort('grade')}
                indicator={headerIndicator('grade')}
                className={LOOK.thMid}
                buttonClassName={`${HEAD_BTN} justify-center`}
              />
              <SortableColumnHeader
                label="Gender"
                direction={headerDirection('gender')}
                onSort={() => handleSort('gender')}
                indicator={headerIndicator('gender')}
                className={LOOK.thMid}
                buttonClassName={`${HEAD_BTN} justify-center`}
              />
              {!isWaitlistDrilldown && !isRetentionDrilldown && !isCancellationSpecial && (
                <SortableColumnHeader
                  label="School"
                  direction={headerDirection('school')}
                  onSort={() => handleSort('school')}
                  indicator={headerIndicator('school')}
                  className={LOOK.th}
                  buttonClassName={HEAD_BTN}
                />
              )}
              <SortableColumnHeader
                label="City"
                direction={headerDirection('city')}
                onSort={() => handleSort('city')}
                indicator={headerIndicator('city')}
                className={LOOK.th}
                buttonClassName={HEAD_BTN}
              />
              <SortableColumnHeader
                label={
                  isWaitlistDrilldown
                    ? 'Waitlisted For'
                    : isRetentionDrilldown
                      ? 'Prior Session'
                      : isCancellationSpecial
                        ? 'Cancelled Session'
                        : 'Session'
                }
                direction={headerDirection('session')}
                onSort={() => handleSort('session')}
                indicator={headerIndicator('session')}
                className={LOOK.th}
                buttonClassName={HEAD_BTN}
              />
              {isWaitlistDrilldown && (
                <SortableColumnHeader
                  label="Enrolled In"
                  direction={headerDirection('enrolled')}
                  onSort={() => handleSort('enrolled')}
                  labelSuffix={HEAD_NOTE}
                  indicator={headerIndicator('enrolled')}
                  className={LOOK.th}
                  buttonClassName={HEAD_BTN}
                />
              )}
              {isWaitlistDrilldown && (
                <SortableColumnHeader
                  label="Applied"
                  direction={headerDirection('registration')}
                  onSort={() => handleSort('registration')}
                  indicator={headerIndicator('registration')}
                  className={LOOK.th}
                  buttonClassName={HEAD_BTN}
                />
              )}
              {isRetentionDrilldown && (
                <SortableColumnHeader
                  label="Session"
                  direction={headerDirection('enrolled_current')}
                  onSort={() => handleSort('enrolled_current')}
                  indicator={headerIndicator('enrolled_current')}
                  className={LOOK.th}
                  buttonClassName={HEAD_BTN}
                />
              )}
              {isCancellationSpecial && (
                <>
                  <SortableColumnHeader
                    label="Enrolled In"
                    direction={headerDirection('enrolled')}
                    onSort={() => handleSort('enrolled')}
                    labelSuffix={HEAD_NOTE}
                    indicator={headerIndicator('enrolled')}
                    className={LOOK.th}
                    buttonClassName={HEAD_BTN}
                  />
                  <SortableColumnHeader
                    label="Registered"
                    direction={headerDirection('registration')}
                    onSort={() => handleSort('registration')}
                    indicator={headerIndicator('registration')}
                    className={LOOK.th}
                    buttonClassName={HEAD_BTN}
                  />
                  <SortableColumnHeader
                    label="Cancelled"
                    direction={headerDirection('cancelled')}
                    onSort={() => handleSort('cancelled')}
                    indicator={headerIndicator('cancelled')}
                    className={LOOK.th}
                    buttonClassName={HEAD_BTN}
                  />
                </>
              )}
              {isDefaultLayout && (
                <SortableColumnHeader
                  label="Registered"
                  direction={headerDirection('registration')}
                  onSort={() => handleSort('registration')}
                  indicator={headerIndicator('registration')}
                  className={LOOK.th}
                  buttonClassName={HEAD_BTN}
                />
              )}
              {showEnrolledOn && (
                <SortableColumnHeader
                  label="Enrolled on"
                  direction={headerDirection('enrolled_on')}
                  onSort={() => handleSort('enrolled_on')}
                  labelSuffix={HEAD_NOTE}
                  indicator={headerIndicator('enrolled_on')}
                  className={LOOK.th}
                  buttonClassName={HEAD_BTN}
                />
              )}
              <SortableColumnHeader
                label="Years"
                direction={headerDirection('years')}
                onSort={() => handleSort('years')}
                indicator={headerIndicator('years')}
                className={LOOK.thMid}
                buttonClassName={`${HEAD_BTN} justify-center`}
              />
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={99}>
                  <LoadingBlock>Loading campers...</LoadingBlock>
                </td>
              </tr>
            ) : error && !isRefetchError ? (
              <tr>
                <td colSpan={99}>
                  <ErrorPanel frame={false} title={`Failed to load data: ${error.message}`} />
                </td>
              </tr>
            ) : sortedAttendees.length === 0 ? (
              <tr>
                <td colSpan={99}>
                  <EmptyPanel
                    frame={false}
                    title={searchTerm ? 'No campers match your search' : 'No campers found'}
                  />
                </td>
              </tr>
            ) : grouped ? (
              groups.map((g) => {
                const closed = folded.has(g.key)
                return (
                  <Fragment key={g.key}>
                    <tr>
                      {/* The kit's green section row (#46); the heading folds its group. */}
                      <td colSpan={columnCount} className={LOOK.groupCell} data-group-heading="">
                        <button
                          type="button"
                          className={`${BUTTON_LOOK.pointer} sticky left-3`}
                          onClick={() => toggleFold(g.key)}
                        >
                          <span className="mr-1 inline-block">{closed ? '▸' : '▾'}</span>
                          <span>{g.label}</span>
                          {g.town && (
                            <span className="text-muted-foreground font-normal">
                              {` · ${g.town}`}
                            </span>
                          )}
                        </button>
                        <span
                          data-group-count=""
                          className="text-muted-foreground ml-1.5 text-xs font-normal"
                        >
                          {householdCountWords(g.campers, g.rows.length, mode)}
                        </span>
                      </td>
                    </tr>
                    {!closed && g.rows.map(attendeeRow)}
                  </Fragment>
                )
              })
            ) : (
              sortedAttendees.map(attendeeRow)
            )}
          </tbody>
        </table>
      </div>

      {/* Numbered notes */}
      <div className="border-border border-t px-6 pb-2">
        {genderNoteN !== undefined && (
          <GenderFallbackLine
            n={genderNoteN}
            count={fallbackCampers}
            className="text-muted-foreground pt-2 text-xs leading-[17px]"
          />
        )}
        <DefinitionNotes notes={notes} />
      </div>
    </DialogFrame>
  )
}
