import { Link } from 'react-router'

import type { ApiAidSeasonClosing } from '../../../types/api-types'
import { aidHref } from '../common/asOf'
import { KIT_BODY, KIT_LINK, KIT_WARN_INK, KIT_WARN_LINE } from '../../../kit/kitType'
import { formatLongDate, formatShortDate } from '../../../kit/dates'
import { REQUEST_VIEWS } from '../requests/views'

const LIVE = { kind: 'live' } as const

/** The two Requests views whose rows the line counts, in the line's order. */
const VIEWS = [
  { key: 'not_reconciled', count: (c: ApiAidSeasonClosing) => c.not_reconciled },
  { key: 'to_reverse', count: (c: ApiAidSeasonClosing) => c.to_reverse },
] as const

/**
 * Decide walk #50 (PA-3319-4; owner ruling 12-08, "B, and each year thereafter"; mock
 * docs/plans/2026-12-09-mocks/close-warning/): from Sept 15 until a season closes on Oct 15, Today warns
 * "<year> closes Oct 15: N money rows still not reconciled", N its requests in To reverse or Not reconciled,
 * each once, with a link to each view in that season (a view with nothing in it is left out). A block that
 * needs staff, so the warn line (`KIT_WARN_LINE`). The season still closes on schedule; nothing is deleted.
 */
export function SeasonClosingLine({ closing }: { readonly closing: ApiAidSeasonClosing }) {
  const season = String(closing.year)
  const rows = `${String(closing.rows)} money ${closing.rows === 1 ? 'row' : 'rows'}`
  const links = VIEWS.flatMap(({ key, count }) => {
    const view = REQUEST_VIEWS.find((v) => v.key === key)
    const n = count(closing)
    return view && n > 0 ? [{ key, label: `${String(n)} ${view.label} ›`, slug: view.slug }] : []
  })
  return (
    <div
      data-testid="season-closing"
      title={`${season} closes on ${formatLongDate(closing.closes_on)}. After that its requests are history and can't change. Nothing is deleted: the rows stay in ${season}.`}
      className={`${KIT_WARN_LINE} ${KIT_BODY} px-3.5 py-2`}
    >
      <b className={KIT_WARN_INK}>{`${season} closes ${formatShortDate(closing.closes_on)}:`}</b>
      {` ${rows} still not reconciled`}
      {links.map((link) => (
        <span key={link.key}>
          <span className="text-muted-foreground">{' · '}</span>
          <Link
            className={KIT_LINK}
            to={aidHref('/aid/requests', { year: closing.year, asOf: LIVE }, { view: link.slug })}
          >
            {link.label}
          </Link>
        </span>
      ))}
    </div>
  )
}
