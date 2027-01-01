/** The cancellation mode of Manage › Registration as data: its groups and rows, and what a Save writes. */
import type { SeasonSession } from '../../../hooks/useCancelledSessions'
import { formatDayRange } from '../../../kit/dateFormats'
import { campDay, campToday, formatLongDate, formatShortDate } from '../../../kit/dates'
import type { SessionCancelledIn } from '../../../types/api-generated'
import { isCancelled } from '../../../utils/cancelled'
import {
  getSummerWindow,
  registrationSection,
  type RegistrationSection,
} from '../../../utils/sessionTypePredicates'
import { sortSessionsByDate } from '../../../utils/sessionUtils'
import { setupNames } from './seasonSetupModel'

/** The boxes staff changed, by session. One put back is no longer here. */
export type Marks = ReadonlyMap<number, boolean>
export const NO_MARKS: Marks = new Map()

export interface MarkRow {
  cm_id: number
  name: string
  /** This year's half of a weekend's name, or ''. */
  yearName: string
  fullName: string
  dates: string
  enrolled: number
  /** What the box shows. */
  ticked: boolean
  changed: boolean
  /** "Cancelled Mar 5", the day at camp it was marked; '' while it runs. */
  since: string
}

export interface MarkGroup {
  /** The heading over its columns, or the small one inside them. */
  label: string
  rows: MarkRow[]
}

/** Without the year when the season's page says it already. */
function datesOf(s: SeasonSession, year: number): string {
  const inSeason = [s.start_date, s.end_date].every((day) => day.startsWith(`${String(year)}-`))
  const range = formatDayRange(s.start_date, s.end_date)
  return inSeason ? range.replace(`, ${String(year)}`, '') : range
}

function sinceOf(s: SeasonSession): string {
  if (!isCancelled(s.cancelled_at)) return ''
  const day = campDay(s.cancelled_at)
  const thisYear = day.slice(0, 4) === campToday().slice(0, 4)
  return `Cancelled ${thisYear ? formatShortDate(day) : formatLongDate(day)}`
}

const CAMP: ReadonlyArray<[RegistrationSection, string]> = [
  ['summer', 'Summer'],
  ['quest', 'Quests'],
  ['teen', 'Teen Programs'],
]
const BAY_AREA = new Set(['bmitzvah', 'hebrew'])

/** Every session in the card's own sections and order; the ones behind "No fee set" are "The rest". */
export function markGroups(
  sessions: readonly SeasonSession[],
  marks: Marks,
  year: number
): { camp: MarkGroup[]; other: MarkGroup[] } {
  const window = getSummerWindow([...sessions])
  const nameOf = setupNames(sessions, year)
  const placed = sortSessionsByDate([...sessions]).map((s) => {
    const was = isCancelled(s.cancelled_at)
    const ticked = marks.get(s.cm_id) ?? was
    const row: MarkRow = {
      cm_id: s.cm_id,
      ...nameOf(s),
      fullName: s.name,
      dates: datesOf(s, year),
      enrolled: s.enrolled,
      ticked,
      changed: ticked !== was,
      since: sinceOf(s),
    }
    return { row, type: s.session_type, section: registrationSection(s, window) }
  })
  const group = (label: string, belongs: (p: (typeof placed)[number]) => boolean): MarkGroup => ({
    label,
    rows: placed.filter(belongs).map((p) => p.row),
  })
  const filled = (groups: MarkGroup[]) => groups.filter((g) => g.rows.length > 0)
  const down = (p: (typeof placed)[number]) => p.section === 'downTheMountain'
  return {
    camp: filled(CAMP.map(([section, label]) => group(label, (p) => p.section === section))),
    other: filled([
      group('Family Camp', (p) => p.section === 'family'),
      group(
        'Adult weekends, B*Mitzvah and Hebrew',
        (p) => p.section === 'adult' || (down(p) && BAY_AREA.has(p.type))
      ),
      group('The rest', (p) => down(p) && !BAY_AREA.has(p.type)),
    ]),
  }
}

export function toggleMark(marks: Marks, row: MarkRow): Marks {
  const next = new Map(marks)
  if (row.changed) next.delete(row.cm_id)
  else next.set(row.cm_id, !row.ticked)
  return next
}

/** One entry per session whose mark changes. Somebody else may have set one since, so it asks the rows. */
export const markWrites = (rows: readonly MarkRow[]): SessionCancelledIn[] =>
  rows.filter((r) => r.changed).map((r) => ({ cm_id: r.cm_id, cancelled: r.ticked }))

/** "Session 3: 41 people are still enrolled.", for each one just ticked. */
export const stillEnrolled = (rows: readonly MarkRow[]): string =>
  rows
    .filter((r) => r.changed && r.ticked && r.enrolled > 0)
    .map(
      (r) =>
        `${r.name}: ${String(r.enrolled)} ${r.enrolled === 1 ? 'person is' : 'people are'} still enrolled.`
    )
    .join(' ')
