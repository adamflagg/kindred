import type { Program } from '../contexts/ProgramContext'

/**
 * Generate a program-specific URL
 */
export function getProgramUrl(path: string, program: Program): string {
  const cleanPath = path.startsWith('/') ? path.slice(1) : path
  // 'manage' replaces 'admin' here: the nav consolidation moved Sync and
  // Configuration under /manage and retired /admin/* outright, so an 'admin'
  // entry would now name a route that does not exist.
  const sharedRoutes = ['user', 'users', 'campers', 'camper', 'manage']
  // Segment boundary, not a bare prefix — otherwise 'manage' matches
  // 'management'/'manage-old' and 'user' matches 'userprofile'.
  const isSharedRoute = sharedRoutes.some(
    (route) => cleanPath === route || cleanPath.startsWith(`${route}/`)
  )
  if (isSharedRoute) {
    return `/${cleanPath}`
  }
  return `/${program}/${cleanPath}`
}

/** `/aid` and `/aid/…`, never `/aide` (a segment boundary, as getProgramUrl's shared routes). */
function isAidPath(path: string): boolean {
  return path === '/aid' || path.startsWith('/aid/')
}

/**
 * Check if a path is a program-specific route
 */
export function isProgramRoute(path: string): boolean {
  return (
    path.startsWith('/summer') ||
    path.startsWith('/weekend') ||
    path.startsWith('/analytics') ||
    isAidPath(path)
  )
}

/**
 * Extract program from a path
 */
export function getProgramFromPath(path: string): Program | null {
  if (path.startsWith('/summer')) return 'summer'
  if (path.startsWith('/weekend')) return 'weekend'
  if (path.startsWith('/analytics')) return 'analytics'
  if (isAidPath(path)) return 'aid'
  return null
}

/** Home URL for each program — single source of truth for redirects and navigation */
const PROGRAM_HOME: Record<Program, string> = {
  summer: '/summer/sessions',
  weekend: '/weekend/sessions',
  analytics: '/analytics',
  aid: '/aid',
}

export function getProgramHomeUrl(program: Program): string {
  return PROGRAM_HOME[program]
}

const PROGRAM_PREFIXES = ['/summer/', '/weekend/', '/analytics/', '/aid/'] as const

/**
 * Remove program prefix from a path
 */
export function removeProgramPrefix(path: string): string {
  for (const prefix of PROGRAM_PREFIXES) {
    if (path.startsWith(prefix)) return path.slice(prefix.length - 1)
  }
  if (path === '/analytics' || path === '/aid') return '/'
  return path
}

/**
 * Generate a summer bunking URL
 */
export function getSummerUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path.slice(1) : path
  return `/summer/${cleanPath}`
}

/**
 * Generate a weekend housing URL
 */
export function getWeekendUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path.slice(1) : path
  return `/weekend/${cleanPath}`
}

/**
 * Generate URL for a session view
 */
export function getSessionUrl(sessionId: string, tab?: string): string {
  const baseUrl = `/summer/session/${sessionId}`
  return tab ? `${baseUrl}/${tab}` : baseUrl
}

export function getCamperUrl(camperId: string | number): string {
  return `/camper/${camperId}`
}

export function getAllCampersUrl(): string {
  return '/campers'
}

export function getUsersUrl(): string {
  return '/users'
}

export function getUserUrl(): string {
  return '/user'
}

export function getSessionsListUrl(): string {
  return '/summer/sessions'
}

/**
 * The path with the season the current URL names (`?year=`), and nothing else from this page.
 *
 * A `?year=` that came from a link is a view override, never saved (`CurrentYearContext`), so a
 * link that drops it sends the viewer back to their own saved season. `path` may have a query.
 */
export function keepSeason(path: string, search: string): string {
  const year = new URLSearchParams(search).get('year')
  if (!year) return path
  return `${path}${path.includes('?') ? '&' : '?'}year=${encodeURIComponent(year)}`
}
