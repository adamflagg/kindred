import { Link } from 'react-router'

import type { ApiAidLastSeasonRefunds } from '../../../types/api-types'
import { aidHref } from '../view/asOf'
import { formatShortDate } from '../../../kit/dates'
import { formatWholeMoney } from '../../../kit/money'
import { KIT_BODY, KIT_LINK, KIT_WARN_INK, KIT_WARN_LINE } from '../../../kit/tokens'

const LIVE = { kind: 'live' } as const

/**
 * Owner ruling 2026-12-21: a full-cost partner is refunded by Oct 30 of the season, but the dashboard moves to the next
 * season on Oct 15. So the new season's Today says what last season still owes, with a link to that season's own Today,
 * where the line names the households. Drawn like the season-closing line; the server sends it until nothing is owed.
 */
export function LastSeasonRefundsLine({ refunds }: { readonly refunds: ApiAidLastSeasonRefunds }) {
  const season = String(refunds.year)
  const requests = `${String(refunds.requests)} ${refunds.requests === 1 ? 'request' : 'requests'}`
  return (
    <div data-testid="last-season-refunds" className={`${KIT_WARN_LINE} ${KIT_BODY} px-3.5 py-2`}>
      <b className={KIT_WARN_INK}>
        {`${season} refunds ${refunds.overdue ? 'overdue since' : 'due'} ${formatShortDate(refunds.refund_by)}:`}
      </b>
      {` ${formatWholeMoney(refunds.amount)} to refund on ${requests}`}
      <span className="text-muted-foreground">{' · '}</span>
      <Link className={KIT_LINK} to={aidHref('/aid/today', { year: refunds.year, asOf: LIVE })}>
        {`Open ${season} ›`}
      </Link>
    </div>
  )
}
