/**
 * PERSON-RETIRE (owner ruling OD-08 = a, "the mix", 2026-12-08). The nightly sync no longer deletes a person,
 * household or referenced session CampMinder stops returning: it stamps `retired_at` and keeps the row. Un-retire is
 * automatic (the stamp clears when CampMinder sends it again).
 *
 * What staff see follows one split:
 * - HIDDEN where staff CHOOSE something (pickers, dropdowns, search): `liveOnly`, or `retired_at = ""` in a
 *   PocketBase filter when the read feeds nothing but a picker.
 * - MARKED where staff READ what happened (detail pages, history): the kit's `RetiredMark`.
 *
 * `isRetired` is the one test for "retired?", so a picker that hides a row and a page that marks it agree on which
 * rows those are. Lookups by cm_id (a saved row's name, a URL) stay unfiltered: a retired row must still resolve.
 */
import { campToday, formatLongDate, parseIsoDay } from '../components/camperships/kit/dates'

/** A PocketBase date field is '' when unset; null and a missing field read the same. */
export function isRetired(retiredAt: string | null | undefined): boolean {
  return typeof retiredAt === 'string' && retiredAt.trim() !== ''
}

/** The rows to OFFER for choosing: retired rows dropped, order kept. */
export function liveOnly<T extends { retired_at?: string | null | undefined }>(
  rows: readonly T[]
): T[] {
  return rows.filter((row) => !isRetired(row.retired_at))
}

/**
 * "Nov 3, 2026": the day the dashboard first noticed the record missing, on camp time (the stamp is UTC, and the
 * nightly run can land after midnight UTC on the camp's previous evening). A bare day is read as that day. Anything
 * unreadable comes back unchanged.
 */
export function retiredSinceDate(retiredAt: string): string {
  const raw = retiredAt.trim()
  if (parseIsoDay(raw) !== null) return formatLongDate(raw)
  const at = new Date(raw.replace(' ', 'T'))
  if (Number.isNaN(at.getTime())) return retiredAt
  return formatLongDate(campToday(at))
}
