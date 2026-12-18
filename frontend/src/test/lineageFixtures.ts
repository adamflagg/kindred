/**
 * Fictional session lineage maps for tests, shaped as the server serves them
 * (GET /api/metrics/session-lineages). A session with no `key` gets the server's id lineage,
 * `ID:<cm_id>|<type>`, so a kept id pairs across seasons as inheritance would; give two sessions
 * one `key` to link a rename (what a lineage row does).
 */
import {
  buildSessionLineageMap,
  type SessionLineageEntry,
  type SessionLineageMap,
} from '../utils/sessionLineage'

export interface LineageSpec {
  year: number
  cm_id: number
  type?: string
  key?: string
  role?: SessionLineageEntry['role']
  position?: number
}

export function lineageMap(specs: readonly LineageSpec[]): SessionLineageMap {
  return buildSessionLineageMap(
    specs.map((s) => ({
      year: s.year,
      cm_id: s.cm_id,
      key: s.key ?? `ID:${s.cm_id}|${s.type ?? 'main'}`,
      role: s.role ?? 'member',
      position: s.position ?? s.year,
    }))
  )
}

/** What `useSessionLineages()` returns once loaded, for page tests that mock the hook. */
export function loadedLineages(map: SessionLineageMap = lineageMap([])) {
  return { data: map, isLoading: false, error: null, refetch: () => Promise.resolve() }
}
