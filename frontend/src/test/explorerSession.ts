/**
 * One fictional session of the lineage explorer's payload, for tests (`ExplorerSession` is the server's row).
 * Defaults: a summer session in `year`, five nights, linked by rule to the same id a year earlier.
 */
import type { ExplorerSession, ExplorerTab } from '../types/api-generated'

export const TABS: ExplorerTab[] = [
  { key: 'summer', label: 'At Camp' },
  { key: 'quest', label: 'Quests' },
  { key: 'teen', label: 'Teen Programs' },
]

export function session(
  year: number,
  cmId: number,
  over: Partial<ExplorerSession> = {}
): ExplorerSession {
  const base: ExplorerSession = {
    id: `${year}:${cmId}`,
    year,
    season: year,
    cm_id: cmId,
    name: 'Session A',
    session_type: 'main',
    tab: 'summer',
    start_date: `${year}-06-13`,
    end_date: `${year}-06-18`,
    nights: 5,
    group: null,
    order: 0,
    riders: [],
    prev: [`${year - 1}:${cmId}`],
    gap: false,
    link: 'rule',
    via: 'same_id',
    state: 'linked',
    marker: null,
    kept: false,
    can_unlink: over.link === 'hand' && !over.kept,
    not_same: null,
    check: null,
    role: 'member',
    key: `ID:${cmId}`,
    note: '',
    hint: null,
  }
  return { ...base, ...over }
}

/** A session with nothing earlier and no row: it sits on the to-link list. */
export function unlinked(year: number, cmId: number, over: Partial<ExplorerSession> = {}) {
  return session(year, cmId, {
    prev: [],
    link: 'none',
    via: null,
    state: 'to_link',
    ...over,
  })
}

/** A session of the first season shown. */
export function first(year: number, cmId: number, over: Partial<ExplorerSession> = {}) {
  return session(year, cmId, { prev: [], link: 'none', via: null, state: 'first', ...over })
}
