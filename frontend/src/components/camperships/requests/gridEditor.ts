import type { ApiAidGridRow } from '../../../types/api-types'
import { campToday } from '../../../kit/dates'
import { roundOf } from './stage'

/**
 * The request statuses the server takes an ask for (LIVE_STATUSES in
 * api/services/financial_aid_decisions_service.py), held to the shared fixture by both sides.
 */
export const LIVE_REQUEST_STATUSES: readonly string[] = ['active', 'unmatched_session']

/** The server's `_live`: a withdrawn or duplicate request takes no ask, amount, cancellation or hold. */
export const isLiveRequest = (row: ApiAidGridRow): boolean =>
  row.request_status === null || LIVE_REQUEST_STATUSES.includes(row.request_status)

export type AppealTarget =
  | { readonly kind: 'appeal'; readonly initialAmount: number | null }
  | { readonly kind: 'none'; readonly why: string }

/**
 * Whether the grid's editor row can key this row's appeal (Decision 13). When it can't, the row's
 * `appeal_refusal` says why: the write's own sentence, refused the same ways in the same order
 * (`appeal_refusal` in api/services/financial_aid_decisions_service.py, #2997). The frontend keeps
 * no copy of those rules or words.
 */
export function appealTarget(row: ApiAidGridRow): AppealTarget {
  if (row.appeal_refusal) return { kind: 'none', why: row.appeal_refusal }
  return { kind: 'appeal', initialAmount: roundOf(row, 2)?.ask ?? null }
}

/**
 * The day an ask is dated: the day the family first asked, kept through every correction (owner 12-26, 207), so
 * their wait still counts from it. Only a first ask is dated today.
 */
export const askDay = (row: ApiAidGridRow | undefined, round: 2 | 3): string =>
  (row && roundOf(row, round)?.asked_on) ?? campToday()

/** The words keyed with an ask already there, for its editor to open on; undefined for a first ask. */
export function askNote(row: ApiAidGridRow, round: 2 | 3): string | undefined {
  const asked = roundOf(row, round)
  return (asked?.ask ?? null) === null ? undefined : (asked?.ask_note ?? '')
}
