import { Link } from 'react-router'

import type { ApiAidHouseholdPage } from '../../../types/api-types'
import type { AidView } from '../common/asOf'
import { toPlaceHref } from '../money/moneyTabs'
import { TO_PLACE_STEP } from '../requests/attention'
import { grantHoldFix } from './holds'
import { HH_LINK } from './householdStyles'

/**
 * CS-30 D3: the grant-before-offer hold's banner link. It clears only when the grant is attached: "Place on a
 * Camper ↓" opens the Grants tab, whose own Place on a Camper… places it (no new dialog); the camp's match no
 * request takes is placed in To place, filtered to the family, as RequestCard's family-level money is (ruling C).
 */
export function GrantHoldFix({
  page,
  view,
}: {
  page: Pick<ApiAidHouseholdPage, 'grants' | 'household_cm_id'>
  view: AidView
}) {
  const fix = grantHoldFix(page)
  return fix === 'to_place' ? (
    <Link to={toPlaceHref(view, page.household_cm_id)} className={HH_LINK}>
      {`${TO_PLACE_STEP.label} ›`}
    </Link>
  ) : (
    <a href={fix.href} className={HH_LINK}>
      {fix.label}
    </a>
  )
}
