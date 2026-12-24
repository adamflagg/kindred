import { Link } from 'react-router'

import type { ApiAidHouseholdPage } from '../../../types/api-types'
import type { AidView } from '../view/asOf'
import { toPlaceHref } from '../money/moneyTabs'
import { TO_PLACE_STEP } from '../requests/attention'
import { grantHoldLinks } from './holds'
import { KIT_LINK_INLINE } from '../../../kit/tokens'

/**
 * CS-30 D3: the grant-before-offer hold's banner links, one per place a waiting line is attached (grantHoldLinks):
 * "Place on a Camper ↓" opens the Grants tab, whose own Place on a Camper… places it (no new dialog); To place, for
 * the family (ruling C, as RequestCard's family-level money) or for every family, places the rest.
 */
export function GrantHoldFix({
  page,
  causes,
  view,
}: {
  page: Pick<ApiAidHouseholdPage, 'grants' | 'household_cm_id'>
  causes: readonly string[]
  view: AidView
}) {
  return (
    <>
      {grantHoldLinks(page, causes).map((fix) =>
        fix.kind === 'grants' ? (
          <a
            key="grants"
            href="#grants"
            className={`${KIT_LINK_INLINE} cursor-pointer whitespace-nowrap`}
          >
            Place on a Camper ↓
          </a>
        ) : (
          <Link
            key="to-place"
            to={toPlaceHref(view, fix.householdCmId)}
            className={`${KIT_LINK_INLINE} cursor-pointer whitespace-nowrap`}
          >
            {`${TO_PLACE_STEP.label} ›`}
          </Link>
        )
      )}
    </>
  )
}
