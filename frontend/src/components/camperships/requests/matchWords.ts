/**
 * The camp's match on Round 1, in staff words (match v2.1). The fund's name comes from the server (data); a round with
 * no name to show says "match". A match recorded after Round 1 posted and still waiting for its offer is not in the
 * amount yet (the server sends `match` 0), so nothing is drawn; once ticked Posted it joins Round 1's lock and is
 * inside the amount again.
 */
import type { ApiAidGridRow, ApiAidRound } from '../../../types/api-types'
import { formatMoney, toCents } from '../../../kit/money'

/** The fund's name as staff read it: the server's, else "match". */
export const matchFundWords = (name: string | null | undefined): string =>
  name === null || name === undefined || name.trim() === '' ? 'match' : name

/** "incl. Riverbend Match $500": the part of Round 1's amount that is the match; null when none is inside it. */
export function matchPartWords(round: ApiAidRound | undefined): string | null {
  if (round === undefined || round.late_match?.status === 'needs_offer') return null
  const match = round.match ?? 0
  if (toCents(match) <= 0) return null
  return `incl. ${matchFundWords(round.match_fund_name)} ${formatMoney(match)}`
}

/**
 * The Requests grid's narrow R1 column: "incl. match $500", the fund's name in its title (the household card names
 * it in full). Null when no match is inside Round 1's amount.
 */
export function matchPartGridWords(
  round: ApiAidRound | undefined
): { readonly text: string; readonly title: string } | null {
  if (matchPartWords(round) === null || round === undefined) return null
  return {
    text: `incl. match ${formatMoney(round.match ?? 0)}`,
    title: matchFundWords(round.match_fund_name),
  }
}

/**
 * The posted Round 1 whose match came after its lock and still needs its own offer, with the match's amount: the
 * server's row_late_match_to_offer (financial_aid_queues.py), which puts the request in Needs an offer. Null when none
 * is owed: no late match, one ticked Posted, one CampMinder covers and tonight's tick posts (`cm_pending`), a round
 * clawed back, or one in Not reconciled (`unticked`).
 */
export function lateMatchOwed(
  row: Pick<ApiAidGridRow, 'rounds' | 'unticked'>
): { readonly round: ApiAidRound; readonly amount: number } | null {
  const round = row.rounds.find((r) => r.round === 1)
  const late = round?.late_match
  if (
    round?.status !== 'posted' ||
    round.clawed_back === true ||
    late?.status !== 'needs_offer' ||
    late.cm_pending === true ||
    (row.unticked ?? []).some((u) => u.round === 1)
  )
    return null
  return { round, amount: late.amount }
}

/**
 * What CampMinder already holds of an unposted Round 1's match: a converted Round 1's match lock (`match_posted`) and
 * a match posted before the offer (`match_in_campminder`). Never offered again: only the regular part is.
 */
export const matchInCampminder = (round: ApiAidRound | undefined): number =>
  round === undefined || round.status === 'posted'
    ? 0
    : (round.match_posted ?? 0) + (round.match_in_campminder ?? 0)
