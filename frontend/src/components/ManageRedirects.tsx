import { Navigate, useLocation, useParams } from 'react-router'
import { MANAGE_TABS, canSeeTab } from '../config/manageTabs'
import { SUMMER_SETUP_PATH, SUMMER_SETUP_TABS } from '../config/summerSetup'
import { WEEKEND_SETUP_ACCESS, WEEKEND_SETUP_PATH } from '../config/weekendSetup'
import { useAuth } from '../contexts/AuthContext'
import { usePermissions } from '../hooks/usePermissions'
import { SeasonRedirect } from './SeasonRedirect'

/**
 * `/manage` opens the first Manage tab the person can use. Bunking Staff have none: the one they
 * had is Weekend › Setup now, so that is where they go instead of to a refused tab.
 */
export function ManageRedirect() {
  const { isLoading } = useAuth()
  const { hasPermission, isAdmin } = usePermissions()

  if (isLoading) return null // parent Suspense shows skeleton

  const can = { hasPermission, isAdmin }
  const firstPermitted = MANAGE_TABS.find((tab) => canSeeTab(tab.access, can))
  if (firstPermitted === undefined && canSeeTab(WEEKEND_SETUP_ACCESS, can))
    return <SeasonRedirect to={WEEKEND_SETUP_PATH} />
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- MANAGE_TABS is a compile-time constant, always non-empty
  return <SeasonRedirect to={firstPermitted?.path ?? MANAGE_TABS[0]!.path} />
}

/**
 * Manage › Family Camp Lodging moved to Weekend › Setup (#3511). Its addresses redirect for good, with
 * their whole query: the season, and the weekend a Jotform link names.
 */
export function LodgingMovedRedirect() {
  const { section } = useParams<{ section?: string }>()
  const { search, hash } = useLocation()
  const pathname = section === undefined ? WEEKEND_SETUP_PATH : `${WEEKEND_SETUP_PATH}/${section}`
  return <Navigate to={{ pathname, search, hash }} replace />
}

/**
 * Manage › Configuration moved to Summer › Setup (#3511), and its category ids became the tabs' own. The two
 * categories that held no setting (`history`, `general`) were dropped: their links open Bunk Optimizer.
 */
export function ConfigMovedRedirect() {
  const { category } = useParams<{ category?: string }>()
  const { search, hash } = useLocation()
  const tab = SUMMER_SETUP_TABS.find((entry) => entry.category === category) ?? SUMMER_SETUP_TABS[0]
  return <Navigate to={{ pathname: `${SUMMER_SETUP_PATH}/${tab.id}`, search, hash }} replace />
}
