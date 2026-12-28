import { Link } from 'react-router'

import { KIT_LINK } from '../../../kit/tokens'
import { StateLine } from '../../../kit/States'
import { aidHref, type AidView } from '../view/asOf'

/** The server's word that a season's awards were never recorded by request (through 2025; owner 232). */
interface AwardsRead {
  readonly year: number
  readonly awards_recorded?: boolean | undefined
}

/**
 * The line without its link, for a CSV or a copied table; null for a season whose awards are recorded.
 * `noRequests`: the season has no request in Kindred either (every one before 2025; owner 267).
 */
// eslint-disable-next-line react-refresh/only-export-components -- the same words, for the exports
export function awardsNotRecordedWords(read: AwardsRead, noRequests = false): string | null {
  return read.awards_recorded === false
    ? `${noRequests ? 'Applications and awards' : 'Awards'} for ${String(read.year)} weren't recorded request by request, so they show as — here.`
    : null
}

/** One line over the figures: why what was given reads "—", and the page that has the season's totals. */
export function AwardsNotRecorded({
  read,
  view,
  noRequests = false,
}: {
  read: AwardsRead
  view: AidView
  noRequests?: boolean
}) {
  const words = awardsNotRecordedWords(read, noRequests)
  if (words === null) return null
  return (
    <StateLine testId="awards-not-recorded">
      {words}{' '}
      <Link to={aidHref('/aid/reports/year-over-year', view)} className={KIT_LINK}>
        Year over year ›
      </Link>{' '}
      {/* it holds no applications of a season without requests */}
      {noRequests ? "has the season's award totals." : "has the season's totals."}
    </StateLine>
  )
}
