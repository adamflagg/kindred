/**
 * Which of an adult's journey rows carry "See members" (kindred#3648): the
 * per-adult boxes on a shared Adult Reg card, which replace the household box
 * and would otherwise lose the way to a year's members.
 */
import type { HistoricalRecord } from '../../hooks/camper/types'
import { isAttendingAdultName } from './householdIdentity'
import type { HouseholdJourneyRow } from '../../types/lodging'

/** The people a household year can actually show, which is what gates the link. */
export function journeyMemberCount(row: HouseholdJourneyRow): number {
  // A blank `family_camp_adults` slot is not an attending adult, and neither
  // is a placeholder. The server publishes every row on purpose so one client
  // predicate decides — using it here is what stops a "see members" button
  // opening onto an empty list.
  const adults = (row.adults ?? []).filter((adult) => isAttendingAdultName(adult.display_name))
  return adults.length + (row.children?.length ?? 0)
}

/** The day of a raw PocketBase date string. */
const day = (value: string | undefined): string => (value ?? '').slice(0, 10)

/**
 * True when the household's year is the one the adult's row is about. A family
 * weekend must be one the household's year holds: an adult can have been at a
 * weekend with another household, whose members these would not be. A past
 * Adult Reg row has its own session, which the household record never lists,
 * so its year is all there is to match.
 */
function sameWeekend(record: HistoricalRecord, year: HouseholdJourneyRow): boolean {
  if (record.sessionType === 'family_adult') return true
  return (year.sessions ?? []).some((s) => day(s.start_date) === day(record.startDate))
}

/**
 * The rows to link, each with the household year it opens. Only past Family
 * Camp weekends the adult attended, and one link per year: the household
 * record is one row a year, however many weekends the adult had in it.
 */
export function householdYearLinks(
  history: HistoricalRecord[],
  years: HouseholdJourneyRow[],
  currentYear: number
): Map<HistoricalRecord, HouseholdJourneyRow> {
  const byYear = new Map(
    years.filter((year) => journeyMemberCount(year) > 0).map((year) => [year.year ?? 0, year])
  )
  const links = new Map<HistoricalRecord, HouseholdJourneyRow>()
  const linked = new Set<number>()
  for (const record of history) {
    const familyCamp = record.sessionType === 'family' || record.sessionType === 'family_adult'
    const attended = record.attendeeStatus === undefined
    if (!familyCamp || !attended || record.year >= currentYear || linked.has(record.year)) continue
    const year = byYear.get(record.year)
    if (year === undefined || !sameWeekend(record, year)) continue
    linked.add(record.year)
    links.set(record, year)
  }
  return links
}
