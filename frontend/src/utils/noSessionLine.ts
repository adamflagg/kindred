import type { NamedSession } from './sessionForSeason'
import { sessionName } from './sessionName'

function displayName(session: NamedSession, program: 'summer' | 'weekend'): string {
  return program === 'weekend'
    ? sessionName(session.name, session.session_type, 'short', session.year)
    : session.name
}

/** "Session 3a has no 2027 session". */
export function noSessionLine(
  from: NamedSession,
  season: number,
  program: 'summer' | 'weekend'
): string {
  return `${displayName(from, program)} has no ${String(season)} session`
}
