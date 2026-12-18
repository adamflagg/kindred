import type { ApiAidHouseholdPage } from '../../../types/api-types'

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

/** Where a grant-before-offer hold's waiting line is placed: this page's Grants tab, or To place for one family
 * (`householdCmId`) or for every family (null). */
export type GrantHoldLink =
  { readonly kind: 'grants' } | { readonly kind: 'to_place'; readonly householdCmId: number | null }

/**
 * CS-30 D3: a grant-before-offer hold clears only when every line it waits on is attached. The server names what
 * waits (`causes`) and marks the page's own waiting lines (`holds_offer`, the hold's own filter: an outside line on no
 * one, not reversed, not pays-last). An outside line this page shows is placed from its Grants tab's own Place on a
 * Camper… (no new dialog); the camp's match no request takes is placed in the family's To place. An outside line the
 * page can't show sits on a linked household outside its payer-share scope: the family's To place lists only this
 * household's needs-a-camper lines, so it links To place for every family, whose list carries it (and the match).
 */
export function grantHoldLinks(
  page: Pick<ApiAidHouseholdPage, 'grants' | 'household_cm_id'>,
  causes: readonly string[]
): GrantHoldLink[] {
  const outside = causes.includes('outside')
  const match = causes.includes('match')
  const family: GrantHoldLink = { kind: 'to_place', householdCmId: page.household_cm_id }
  if (outside && !page.grants.some((g) => g.holds_offer === true)) {
    return [{ kind: 'to_place', householdCmId: null }]
  }
  return [...(outside ? [{ kind: 'grants' } as const] : []), ...(match ? [family] : [])]
}
