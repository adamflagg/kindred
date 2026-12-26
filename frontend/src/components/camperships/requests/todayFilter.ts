/**
 * Requests' `?today=<line key>`: the requests one of Today's lines counted, from the ids the server names on the line
 * (TodayLineOut.request_ids, D21), the way `?report=` shows a Reports count's. Only for the lines that are no Requests
 * view of their own; the link carries the line, not its ids, so it stays short and follows the line as it changes.
 * Pure: the page reads Today through `useAidToday`.
 */
import type { ApiAidToday } from '../../../types/api-types'
import type { TodayKey } from '../today/todayModel'

/** The lines whose Open › is their own list of requests (`listed` in api/services/financial_aid_today.py). */
export const LISTED_LINES = [
  'late_outside_grant',
  'lower_award',
  'refund_grant',
  'ohc_both',
  'intake',
] as const satisfies readonly TodayKey[]
export type ListedLine = (typeof LISTED_LINES)[number]

/** Each line in a word or two, for its toolbar chip (owner 2026-12-24); the line's own words are the chip's title. */
export const LISTED_CHIPS: Readonly<Record<ListedLine, string>> = {
  late_outside_grant: 'Late grant',
  lower_award: 'Over cost',
  refund_grant: 'Refund due',
  ohc_both: 'Grant + match',
  intake: 'Intake',
}

/** The line a link names; null for none, or for a key that lists no requests here (the grid then shows every row). */
export function parseTodayLine(raw: string | null): ListedLine | null {
  return LISTED_LINES.find((key) => key === raw) ?? null
}

/** The line's own requests; null when this Today has no such line (one the viewer's permissions leave out). */
export function todayRequestIds(today: ApiAidToday, key: ListedLine): ReadonlySet<string> | null {
  const lines = [...(today.casework ?? []), ...(today.finance ?? [])]
  const found = lines.find((line) => line.key === key)
  return found === undefined ? null : new Set(found.request_ids ?? [])
}
