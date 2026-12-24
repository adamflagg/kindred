import type { Program } from '../contexts/ProgramContext'

/** `/aid` and `/aid/…`, never `/aide` (a segment boundary). */
function isAidPath(path: string): boolean {
  return path === '/aid' || path.startsWith('/aid/')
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
