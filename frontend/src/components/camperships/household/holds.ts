import type { ApiAidHouseholdPage } from '../../../types/api-types'
import { needsCamperOnPage } from '../grants/placeModel'

/**
 * Holds that clear only when their cause is fixed: no release lifts them. This mirrors UNRELEASABLE
 * in bunking/financial_aid/decisions/holds.py, which holds.test.ts reads (Decision 25).
 */
export const UNRELEASABLE_CODES: ReadonlySet<string> = new Set([
  'award_above_cost',
  'household_income_conflict',
  'payer_shares_incomplete',
  'awaiting_approved_rules',
  'unmatched_session',
  'session_not_running',
  'no_approved_rules',
  'not_priceable',
  'manual_hold',
  'grant_not_attached',
])

/**
 * Where on the page a hold's cause is fixed (B30: Title Case, as the grid's next steps): "Enter the
 * Income ↓" to the income, "Set the Shares ↓" and "Change the Amount ↓" to the request's card, where
 * Payer Shares… and the money editors are.
 */
export function fixLink(code: string, requestId: string): { label: string; href: string } | null {
  if (code === 'household_income_conflict' || code === 'placeholder_income') {
    return { label: 'Enter the Income ↓', href: '#income' }
  }
  if (code === 'household_answer_conflict') return { label: 'Choose Which Form ↓', href: '#income' }
  if (code === 'payer_shares_incomplete')
    return { label: 'Set the Shares ↓', href: `#request-${requestId}` }
  if (code === 'award_above_cost')
    return { label: 'Change the Amount ↓', href: `#request-${requestId}` }
  return null
}

/**
 * B26 (ruled 10-04 late): an above-cost hold clears only when aid plus grants fits under the cost,
 * so the banner names all three ways through. Only the amount has an editor on this page (the card's);
 * the cost and the grants are fixed where they are entered.
 */
export function fixWords(code: string): string | null {
  return code === 'award_above_cost' ? 'Three fixes: the cost, the grants, or the amount.' : null
}

/**
 * CS-30 D3: a grant-before-offer hold clears only when the grant is attached. A line on no one on this page is placed
 * from the Grants tab's own Place on a Camper… (no new dialog); otherwise the waiting line is the camp's match no
 * request takes, placed in Money › To place. (The page's grants are its payer-share scope's: an outside line on a
 * linked household outside that scope is not on this page, and is placed from Grants' "needs a camper" list.)
 */
export function grantHoldFix(
  page: Pick<ApiAidHouseholdPage, 'grants'>
): { label: string; href: string } | 'to_place' {
  return page.grants.some(needsCamperOnPage)
    ? { label: 'Place on a Camper ↓', href: '#grants' }
    : 'to_place'
}
