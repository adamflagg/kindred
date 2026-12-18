/**
 * "The same session in another season", read from the server's session lineage map
 * (GET /api/metrics/session-lineages; `docs/reference/session-lineages.md`).
 *
 * The server resolves every scope session's lineage (rows, inheritance by a kept id, the id-lineage
 * type scope) and serves `(year, cm_id) -> key, role, position`. This file only applies the pairing
 * rule over those entries, the same rule as `same_session_in` in `bunking/session_lineage.py`:
 * equal key, the other's position is the season asked, and both roles are `member` or `part`. A
 * placeholder or duplicate pairs with nothing and is never a target. Keys are opaque here. There is
 * no name matching: a renamed session pairs only through its lineage.
 *
 * A session the map does not hold (a fold type such as AG, a retired session, an id of 0) pairs with
 * nothing; a caller that must handle one says so at the call.
 */
import type { SessionLineageEntry as ApiSessionLineageEntry } from '../types/api-generated'

export type SessionLineageEntry = ApiSessionLineageEntry

export interface SessionLineageMap {
  /** `${year}:${cm_id}` → entry. */
  byRef: ReadonlyMap<string, SessionLineageEntry>
  /** key → entries, in the server's order (start date, then cm_id, then year). */
  byKey: ReadonlyMap<string, readonly SessionLineageEntry[]>
  /** cm_id → the seasons that file a session under it (CampMinder reuses ids). */
  yearsByCmId: ReadonlyMap<number, readonly number[]>
}

const TARGET_ROLES: ReadonlySet<string> = new Set(['member', 'part'])

const ref = (year: number, cmId: number) => `${year}:${cmId}`

export function buildSessionLineageMap(entries: readonly SessionLineageEntry[]): SessionLineageMap {
  const byRef = new Map<string, SessionLineageEntry>()
  const byKey = new Map<string, SessionLineageEntry[]>()
  const yearsByCmId = new Map<number, number[]>()
  for (const e of entries) {
    byRef.set(ref(e.year, e.cm_id), e)
    const list = byKey.get(e.key)
    if (list) list.push(e)
    else byKey.set(e.key, [e])
    const years = yearsByCmId.get(e.cm_id)
    if (years) years.push(e.year)
    else yearsByCmId.set(e.cm_id, [e.year])
  }
  return { byRef, byKey, yearsByCmId }
}

/**
 * Whether the map files `(year, cmId)` at all, in any role. A session it does not hold (a fold type
 * such as AG, a retired session) is the caller's to handle; see the file note.
 */
export function holdsSession(map: SessionLineageMap, year: number, cmId: number): boolean {
  return map.byRef.has(ref(year, cmId))
}

/** The entry of `(year, cmId)` when it pairs at all (a member or part), else undefined. */
function pairable(
  map: SessionLineageMap,
  year: number,
  cmId: number
): SessionLineageEntry | undefined {
  const e = map.byRef.get(ref(year, cmId))
  return e && TARGET_ROLES.has(e.role) ? e : undefined
}

/**
 * The cm_ids of every member or part of `(year, cmId)`'s lineage at position `season`, in the
 * server's order. Several are parts of one program, to be summed. Empty when the session is not in
 * the map, is a placeholder or duplicate, or its lineage has nothing at that season.
 */
export function sameSessionIn(
  map: SessionLineageMap,
  year: number,
  cmId: number,
  season: number
): number[] {
  const source = pairable(map, year, cmId)
  if (!source) return []
  return (map.byKey.get(source.key) ?? [])
    .filter((e) => e.position === season && TARGET_ROLES.has(e.role))
    .map((e) => e.cm_id)
}

/**
 * A string that equals `slotOf` of exactly the sessions `sameSessionIn(map, year, cmId, season)`
 * returns: a key for tables that pair rows by a shared key. Null when the session pairs with nothing.
 */
export function slotAsked(
  map: SessionLineageMap,
  year: number,
  cmId: number,
  season: number
): string | null {
  const source = pairable(map, year, cmId)
  return source ? `${source.key}#${season}` : null
}

/** The slot `(year, cmId)` answers to (see `slotAsked`); null when it is never a target. */
export function slotOf(map: SessionLineageMap, year: number, cmId: number): string | null {
  const e = pairable(map, year, cmId)
  return e ? `${e.key}#${e.position}` : null
}
