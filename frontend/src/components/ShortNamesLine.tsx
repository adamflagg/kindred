/**
 * The amber line on a page that lists a season's sessions while one has no short name (owner, ruling 271): how many, and
 * the way to their boxes on Manage › Registration. Only for who may type them, and only for this season and later: an
 * older season's long names stand as they are.
 */
import { Link, useLocation } from 'react-router'

import { Permission } from '../constants/permissions'
import { useCurrentYear } from '../hooks/useCurrentYear'
import { usePermissions } from '../hooks/usePermissions'
import { useSessionNames } from '../hooks/useSessionNames'
import { KIT_LINK_SM } from '../kit/tokens'
import { keepSeason } from '../utils/programUrls'
import { flagsMissingNames } from './shortNamesTypes'

interface Props {
  /** The season on screen. */
  readonly year: number
  /** The types of session the page lists by their short name. */
  readonly types: readonly string[]
  readonly className?: string
}

export function ShortNamesLine(props: Props) {
  const { configuredYear } = useCurrentYear()
  return flagsMissingNames(props.year, configuredYear) ? <Line {...props} /> : null
}

function Line({ year, types, className = '' }: Props) {
  const { hasPermission } = usePermissions()
  const { search } = useLocation()
  const names = useSessionNames(year, {
    enabled: hasPermission(Permission.REGISTRATION_MANAGE),
  }).data?.names
  const missing =
    names?.filter((s) => s.short_name === '' && types.includes(s.session_type)).length ?? 0
  if (missing === 0) return null
  return (
    <p className={`text-xs print:hidden ${className}`}>
      <span className="text-amber-700 dark:text-amber-400">
        {missing === 1
          ? "1 session has no short name yet, so CampMinder's name shows."
          : `${String(missing)} sessions have no short name yet, so CampMinder's names show.`}
      </span>{' '}
      <Link to={keepSeason('/manage/registration', search)} className={KIT_LINK_SM}>
        {missing === 1 ? 'Type it' : 'Type them'}
      </Link>
    </p>
  )
}
