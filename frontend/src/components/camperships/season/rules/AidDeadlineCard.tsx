import { Link, useLocation } from 'react-router'

import { useSeasonFacts } from '../../../../hooks/useSeasonFacts'
import { formatLongDate } from '../../../../kit/dates'
import { KIT_BODY, KIT_LINK, KIT_PILL } from '../../../../kit/tokens'
import { keepSeason } from '../../../../utils/programUrls'

/**
 * Rules' Dates chapter: the aid application deadline, read-only. It is a season fact now, edited on Manage › Registration
 * and locked once Round 1 posts (#3236), so Rules shows it and points there rather than editing it.
 */
export function AidDeadlineCard({ year }: { year: number }) {
  const { data: facts, error } = useSeasonFacts(year)
  const { search } = useLocation()
  const deadline = facts?.application_deadline ?? null
  // Nothing while loading, and the error when the read fails: a corrupt stored row must stay loud, never read as
  // "no deadline".
  const shown = error
    ? `Couldn't load the aid deadline: ${error.message}`
    : facts === undefined
      ? null
      : deadline === null
        ? 'No deadline set yet.'
        : formatLongDate(deadline)
  return (
    <div
      id="card-aid-deadline"
      className={`${KIT_BODY} flex flex-wrap items-baseline gap-x-2 gap-y-1`}
    >
      <span className="font-semibold">Aid application deadline</span>
      {shown !== null && <span>{shown}</span>}
      {facts?.locked === true && <span className={KIT_PILL.stone}>Locked: Round 1 has posted</span>}
      <span>
        Also the default &quot;received through&quot; date for reports and what-ifs. Set it on{' '}
        <Link to={keepSeason('/manage/registration', search)} className={KIT_LINK}>
          Manage › Registration ›
        </Link>
      </span>
    </div>
  )
}
