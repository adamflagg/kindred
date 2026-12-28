/**
 * Family Camp lodging registry CRUD.
 *
 * Writes go straight to PocketBase through the JS SDK, not through FastAPI:
 * every collection reached from here carries the canonical
 * `@request.auth.is_admin = true || @request.auth.cached_permissions ~
 * "bunking.manage"` rule on create, update and delete (1500000130 widened them
 * off admin-only, because the people who do this job hold `bunking.manage`,
 * not admin), so PocketBase is the authorisation boundary, and the Go record
 * hooks in `pocketbase/lodging` are the integrity boundary.
 *
 * Nothing in the registry is hardcoded anywhere in this repo (spec §3.8) —
 * areas, units, aliases, parent relations, staff-default flags and amenity
 * values are all rows, editable here.
 */

import { pb } from '../lib/pocketbase'
import type {
  LodgingAliasInput,
  LodgingAliasRecord,
  LodgingAreaInput,
  LodgingAreaRecord,
  LodgingIngestIssueRecord,
  LodgingUnitInput,
  LodgingUnitRecord,
  WeekendSessionStatusValue,
} from '../types/lodging'

const AREAS = 'lodging_areas'
const UNITS = 'lodging_units'
const ALIASES = 'lodging_unit_aliases'

/**
 * The staff-owned weekend status (kindred#2092, migration 1500000142).
 *
 * The one lodging table with NO SYNC SOURCE. CampMinder's Sessions API exposes
 * twenty properties and none of them is a status or a registration-availability
 * concept, so "this weekend is cancelled" cannot be derived — it is typed here
 * and nowhere else.
 */
const SESSION_STATUS = 'lodging_session_status'

/**
 * The ingest work queue.
 *
 * ONE collection, produced solely by the Go ingest. The plan drafted a separate
 * `lodging_unresolved_aliases`; that was rejected because this model is a
 * superset (it carries `kind`, `candidate_session_cm_ids`, `suggested_session`)
 * and a second producer-less table would only drift.
 */
const INGEST_ISSUES = 'lodging_ingest_issues'

const ALIAS_NEEDS_A_UNIT = 'An alias must map to at least one unit.'

// ── Areas ─────────────────────────────────────────────────────────────────────

export async function listLodgingAreas(year: number): Promise<LodgingAreaRecord[]> {
  return pb
    .collection(AREAS)
    .getFullList<LodgingAreaRecord>({ filter: `year = ${year}`, sort: 'sort_order,name' })
}

export async function createLodgingArea(input: LodgingAreaInput): Promise<LodgingAreaRecord> {
  return pb.collection(AREAS).create<LodgingAreaRecord>({ ...input })
}

export async function updateLodgingArea(
  id: string,
  input: Partial<LodgingAreaInput>
): Promise<LodgingAreaRecord> {
  return pb.collection(AREAS).update<LodgingAreaRecord>(id, { ...input })
}

/**
 * PocketBase blocks this with HTTP 400 when any unit still references the
 * area — `lodging_units.area` is a REQUIRED relation, and PocketBase refuses
 * to delete behind a required relation rather than clearing the reference.
 * The caller should surface that error rather than pre-checking.
 */
export async function deleteLodgingArea(id: string): Promise<void> {
  await pb.collection(AREAS).delete(id)
}

/**
 * Persist a new area order as `sort_order` 1..n.
 *
 * NOT ATOMIC, and sequential does not make it so. A reorder is a swap, so both
 * swapped rows are rewritten; a failure between the two writes leaves them
 * sharing a rank. Sequential only bounds the damage — the loop stops at the
 * first failure, so what survives is a prefix rather than an arbitrary subset,
 * and the caller surfaces the error.
 *
 * Deliberately not moved to PocketBase's batch API: it is used nowhere else in
 * this repo and its endpoint must be enabled in instance settings, so adopting
 * it here would fail closed with a 403 wherever that setting is off. The blast
 * radius does not justify that — eight areas, admin-only, a visible error, and
 * the next reorder overwrites every rank. `groupUnitsByArea` breaks a tie on
 * insertion order, so the worst outcome is two zones stacking in an arbitrary
 * but stable order until someone reorders again.
 */
export async function reorderLodgingAreas(orderedIds: string[]): Promise<void> {
  for (const [index, id] of orderedIds.entries()) {
    await pb.collection(AREAS).update(id, { sort_order: index + 1 })
  }
}

// ── Units ─────────────────────────────────────────────────────────────────────

/**
 * One season's units. The year filter is load-bearing: units are year-scoped
 * since 1500000141, and `code` is unique only per (code, year), so an
 * unfiltered read shows every season's rows stacked in one table.
 */
export async function listLodgingUnits(year: number): Promise<LodgingUnitRecord[]> {
  return pb.collection(UNITS).getFullList<LodgingUnitRecord>({
    filter: `year = ${year}`,
    expand: 'area,parent_unit',
    sort: 'area.sort_order,name',
  })
}

/**
 * Create a unit.
 *
 * `is_active` and `inventory_class` are ALWAYS written, and `is_container`
 * and `is_confirmed` default to false explicitly. PocketBase has no per-field
 * default for bool or select, so anything omitted here lands as `false` / `''`:
 * a unit that no list query returns and that matches neither branch of the
 * availability rules. This is the single most expensive mistake available on
 * this surface.
 */
export async function createLodgingUnit(input: LodgingUnitInput): Promise<LodgingUnitRecord> {
  return pb.collection(UNITS).create<LodgingUnitRecord>({
    ...input,
    is_active: input.is_active,
    inventory_class: input.inventory_class,
    is_container: input.is_container ?? false,
    is_confirmed: input.is_confirmed ?? false,
  })
}

export async function updateLodgingUnit(
  id: string,
  input: Partial<LodgingUnitInput>
): Promise<LodgingUnitRecord> {
  return pb.collection(UNITS).update<LodgingUnitRecord>(id, { ...input })
}

/**
 * Deactivate rather than delete (spec §3.8).
 *
 * A unit with historical assignments must stay resolvable so 2022-2025
 * placements still render. There is deliberately no delete function here;
 * the Go guard in `pocketbase/lodging` blocks a referenced unit's deletion
 * wherever it is attempted from, including the PocketBase admin UI.
 */
export async function deactivateLodgingUnit(id: string): Promise<LodgingUnitRecord> {
  return pb.collection(UNITS).update<LodgingUnitRecord>(id, { is_active: false })
}

/** Undo a deactivation. Distinct from create so it cannot reset other fields. */
export async function reactivateLodgingUnit(id: string): Promise<LodgingUnitRecord> {
  return pb.collection(UNITS).update<LodgingUnitRecord>(id, { is_active: true })
}

/**
 * Confirm a set of units in one staff action.
 *
 * Confirming records that staff have WALKED the cabin this season. It stopped
 * gating any verdict under kindred#2526 — the roster grades every placed
 * cabin at face value — so this is the work-down list's tick, not a switch
 * that turns the fit check on. Doing it one form at a time over a whole
 * season roll is what makes the bulk action worth having.
 *
 * Every write is attempted even if one fails: aborting half way through a
 * 40-unit selection leaves a state nobody can reason about. Returns how many
 * actually landed so the caller can report honestly.
 */
export async function confirmLodgingUnits(ids: string[]): Promise<number> {
  const results = await Promise.allSettled(
    ids.map((id) => pb.collection(UNITS).update<LodgingUnitRecord>(id, { is_confirmed: true }))
  )
  return results.filter((r) => r.status === 'fulfilled').length
}

/**
 * The FLUSH for the session map's pin drag (kindred#2396).
 *
 * The map batches every move made during one Edit-pins session and writes
 * them here on EXIT rather than on each individual drop — the ruling that
 * distinguishes it from `UnitMapPositionField`'s save-on-pointer-up (see
 * that file's header, and `LodgingMap.tsx`'s own note on the divergence).
 *
 * Mirrors `confirmLodgingUnits` immediately above on purpose: every write is
 * ATTEMPTED even if one fails, because aborting a multi-pin batch partway
 * through leaves a state nobody can reason about — some buildings moved,
 * others silently still queued behind a rejected one. Returns how many
 * actually landed so the caller can toast honestly and decide whether a
 * registry refetch is worth paying for.
 */
export async function updateLodgingUnitPositions(
  updates: Array<{ id: string; map_x: number; map_y: number }>
): Promise<number> {
  const results = await Promise.allSettled(
    updates.map(({ id, map_x, map_y }) =>
      pb.collection(UNITS).update<LodgingUnitRecord>(id, { map_x, map_y })
    )
  )
  return results.filter((r) => r.status === 'fulfilled').length
}

// ── Aliases ───────────────────────────────────────────────────────────────────

export async function listLodgingAliases(): Promise<LodgingAliasRecord[]> {
  return pb
    .collection(ALIASES)
    .getFullList<LodgingAliasRecord>({ expand: 'member_units', sort: 'alias_string' })
}

export async function createLodgingAlias(input: LodgingAliasInput): Promise<LodgingAliasRecord> {
  if (input.member_units.length === 0) {
    throw new Error(ALIAS_NEEDS_A_UNIT)
  }
  return pb.collection(ALIASES).create<LodgingAliasRecord>({ ...input })
}

export async function updateLodgingAlias(
  id: string,
  input: Partial<LodgingAliasInput>
): Promise<LodgingAliasRecord> {
  if (input.member_units?.length === 0) {
    throw new Error(ALIAS_NEEDS_A_UNIT)
  }
  return pb.collection(ALIASES).update<LodgingAliasRecord>(id, { ...input })
}

/**
 * Delete an alias, reopening any work-queue item it resolved.
 *
 * Deleting an alias behind a RESOLVED queue row silences that row FOREVER.
 * `resolved_alias` is cascadeDelete:false on purpose (migration 1500000122) so
 * the audit trail survives — but `IssueRecorder.Flush` writes `is_resolved`
 * only on create ("once staff tick an item, a later sync must not un-tick
 * it"), and its dedup lookup matches the re-encountered cabin string to that
 * same row. So the next ingest run bumps `occurrences` and leaves the row
 * resolved: the string never returns to the queue and its placement never
 * resolves again.
 *
 * Reopening first fixes both halves — the work item comes back, and clearing
 * the reference is what lets the Go guard in `pocketbase/lodging` allow the
 * delete at all. That guard is the backstop for paths that skip this function.
 *
 * Order matters: reopen, THEN delete. Reversed, a failure between the two
 * leaves exactly the silent state this exists to prevent. This way a failure
 * leaves an alias that still exists with its queue item reopened — a visible,
 * self-correcting inconsistency rather than an invisible permanent one.
 */
export async function deleteLodgingAlias(id: string): Promise<void> {
  const resolved = await pb.collection(INGEST_ISSUES).getFullList<LodgingIngestIssueRecord>({
    filter: `resolved_alias = "${id}"`,
  })
  for (const issue of resolved) {
    await pb.collection(INGEST_ISSUES).update(issue.id, {
      is_resolved: false,
      resolved_alias: '',
    })
  }
  await pb.collection(ALIASES).delete(id)
}

// ── Ingest work queue ─────────────────────────────────────────────────────────

/**
 * The open unresolved-cabin-name queue: the season asked for and the one before it.
 *
 * Both, because a name typed last season leaves its guest without a cabin there, and in autumn
 * the header already stands on the new season, where nobody would see it (owner ruling
 * 2026-12-26, kindred#2762). With the header on the current season, those are the two seasons the
 * nightly keeps up to date.
 *
 * Filtered to `kind = "unresolved_alias"` because the other kinds (ambiguous sessions, unknown
 * parties, write failures…) are not fixable by mapping a name to a unit, and mixing them into
 * this list would offer staff an action that cannot resolve the row. Names only cancelled people
 * typed are left out by the sync itself: a row names no party.
 */
export async function listUnresolvedAliasIssues(year: number): Promise<LodgingIngestIssueRecord[]> {
  return pb.collection(INGEST_ISSUES).getFullList<LodgingIngestIssueRecord>({
    filter: `(year = ${year} || year = ${year - 1}) && kind = "unresolved_alias" && is_resolved = false`,
    sort: '-year,-occurrences,raw_value',
  })
}

/**
 * Tick the other open rows of a name that one alias now answers: the same name in the other
 * season, or typed in the other question. The server replays each tick and opens a row again when
 * the alias does not resolve in its season. One that fails stays open for the nightly; the mapping
 * the staffer asked for is saved by now and stands.
 */
async function resolveWithAlias(ids: readonly string[], aliasId: string): Promise<void> {
  for (const id of ids) {
    await pb
      .collection(INGEST_ISSUES)
      .update(id, { is_resolved: true, resolved_alias: aliasId })
      .catch(() => undefined)
  }
}

/**
 * The one-click "map this to a unit" action.
 *
 * Creates the real alias row, then marks the queue row resolved and links it,
 * so the audit trail shows what the string was resolved to. One member unit
 * means an atomic room; two or more denote a merge.
 *
 * The alias is created FIRST: if the create fails, the queue row stays open,
 * which is the recoverable direction. Resolving first would lose the work item
 * on a failed create.
 *
 * If the SECOND write fails the alias is rolled back, because leaving it would
 * make the natural retry produce a duplicate alias row carrying the same
 * string and members — and two rows covering one string in one year is exactly
 * the `ambiguous_alias` state, which the migration notes is only reachable
 * through this admin UI. A failed rollback is swallowed so the staffer sees
 * the queue-write error rather than a cleanup error about a different record.
 */
export async function mapUnresolvedAlias(
  queueId: string,
  aliasString: string,
  unitIds: string[],
  options: {
    validFromYear?: number
    validToYear?: number
    sourceField?: string
    /** Other open rows this alias answers too. */
    alsoResolve?: readonly string[]
  } = {}
): Promise<LodgingAliasRecord> {
  if (unitIds.length === 0) {
    throw new Error('Map the cabin name to at least one unit before saving.')
  }
  const alias = await pb.collection(ALIASES).create<LodgingAliasRecord>({
    alias_string: aliasString,
    member_units: unitIds,
    valid_from_year: options.validFromYear,
    valid_to_year: options.validToYear,
    source_field: options.sourceField,
  })
  try {
    await pb.collection(INGEST_ISSUES).update(queueId, {
      is_resolved: true,
      resolved_alias: alias.id,
    })
  } catch (error) {
    await pb
      .collection(ALIASES)
      .delete(alias.id)
      .catch(() => undefined)
    throw error
  }
  await resolveWithAlias(options.alsoResolve ?? [], alias.id)
  return alias
}

/**
 * Resolve a queue row by widening an alias that already names the same units
 * for other years, instead of adding a second alias for the same string.
 *
 * Same write order and rollback as mapUnresolvedAlias: the alias changes
 * first, and if pointing the queue row at it fails, its old years go back.
 * `years` comes from `extendWindowToCover`, which stops short of any other
 * alias for the name; the server's guardAliasOverlap refuses it otherwise.
 */
export async function extendAliasForIssue(
  queueId: string,
  alias: LodgingAliasRecord,
  years: { from: number; to: number },
  alsoResolve: readonly string[] = []
): Promise<void> {
  await pb.collection(ALIASES).update(alias.id, {
    valid_from_year: years.from,
    valid_to_year: years.to,
  })
  try {
    await pb.collection(INGEST_ISSUES).update(queueId, {
      is_resolved: true,
      resolved_alias: alias.id,
    })
  } catch (error) {
    await pb
      .collection(ALIASES)
      .update(alias.id, {
        valid_from_year: alias.valid_from_year,
        valid_to_year: alias.valid_to_year,
      })
      .catch(() => undefined)
    throw error
  }
  await resolveWithAlias(alsoResolve, alias.id)
}

/**
 * The open cabin-weekend attribution queue.
 *
 * Filtered to `kind = "ambiguous_session"` — a household or person CampMinder
 * enrolls in two or more weekends but can only carry one cabin value per year,
 * so the sync cannot say which weekend the value belongs to. See
 * `LodgingIngestIssueRecord.confirmed_session_cm_id`'s doc comment for the
 * write contract `confirmSessionAttribution` below implements.
 */
export async function listAmbiguousSessionIssues(
  year: number
): Promise<LodgingIngestIssueRecord[]> {
  return pb.collection(INGEST_ISSUES).getFullList<LodgingIngestIssueRecord>({
    filter: `year = ${year} && kind = "ambiguous_session" && is_resolved = false`,
    sort: '-last_seen,raw_value',
  })
}

/**
 * Pin a party's ambiguous cabin value to the weekend staff say it belongs to.
 *
 * ONE PATCH, both fields together — this is the whole contract, and it is
 * not optional. `is_resolved`'s false -> true transition is what fires
 * `replayOnResolve` (`pocketbase/lodging/hooks.go`) server-side; a caller
 * that wrote `confirmed_session_cm_id` in an update and `is_resolved`
 * separately would risk the two landing as different requests, and the
 * confirmation would sit unreplayed until the next scheduled sync.
 *
 * `sessionCmId` MUST be one of the row's own `candidate_session_cm_ids` — the
 * backend resolves it against the party's candidate weekends and refuses a
 * miss, leaving the row unplaced and re-opened rather than writing anywhere
 * else. The confirm UI only ever offers a row's own candidates as choices, so
 * this is a defence-in-depth check, not the UI's only guard.
 *
 * CONFIRMATION IS ONE-TIME. There is deliberately no re-confirm / change-
 * weekend function here: the placement `replayOnResolve` writes is a NEW
 * `lodging_assignments` row, not an update to whatever the party's confirmed
 * weekend used to be, so re-confirming a different weekend would put one
 * household in two cabins rather than moving it. Whether that may ever
 * delete a `staff_touched` row is an open owner decision (kindred#2648) — see
 * the queue UI's own doc comment.
 */
export async function confirmSessionAttribution(
  queueId: string,
  sessionCmId: number
): Promise<LodgingIngestIssueRecord> {
  return pb.collection(INGEST_ISSUES).update<LodgingIngestIssueRecord>(queueId, {
    confirmed_session_cm_id: sessionCmId,
    is_resolved: true,
  })
}

/** One weekend a cabin conflict names. `name` is empty when it is not found. */
export interface CabinConflictWeekend {
  sessionCmId: number
  name: string
  sessionType: string
}

/** One open cabin conflict, named for the list. */
export interface CabinConflictItem {
  id: string
  /** The adult's own cabin string in CampMinder. */
  rawValue: string
  personCmId: number
  /** "First Last", or empty when the person is not found for the season. */
  adultName: string
  weekends: CabinConflictWeekend[]
}

/** `field = a || field = b`, for an id list built from numbers only. */
function anyOf(field: string, ids: readonly number[]): string {
  return ids.map((id) => `${field} = ${String(id)}`).join(' || ')
}

/**
 * PocketBase refuses a filter over 3,500 characters or 200 expressions, so an
 * id lookup is split into requests of this many ids (about 2,000 characters
 * with eight-digit CampMinder ids).
 */
const IDS_PER_LOOKUP = 100

/** Reads `collection` for `ids` in one season, IDS_PER_LOOKUP ids at a time. */
async function listByCmIds<T>(
  collection: string,
  year: number,
  ids: readonly number[],
  fields: string
): Promise<T[]> {
  const out: T[] = []
  for (let start = 0; start < ids.length; start += IDS_PER_LOOKUP) {
    const batch = ids.slice(start, start + IDS_PER_LOOKUP)
    out.push(
      ...(await pb.collection(collection).getFullList<T>({
        filter: `year = ${String(year)} && (${anyOf('cm_id', batch)})`,
        fields,
      }))
    )
  }
  return out
}

/**
 * The open cabin conflicts for one season (OD-52): an Adult Reg adult on their
 * family's card whose CampMinder cabin is not the family's at that weekend.
 *
 * Reads the adults' names and the weekends' names for just the ids the open
 * rows carry, so the list can say plainly who and where. A row whose person
 * or weekend is not found keeps an empty name rather than being dropped.
 */
export async function listCabinConflicts(year: number): Promise<CabinConflictItem[]> {
  const rows = await pb.collection(INGEST_ISSUES).getFullList<LodgingIngestIssueRecord>({
    filter: `year = ${String(year)} && kind = "cabin_conflict" && is_resolved = false`,
    sort: '-last_seen,raw_value',
  })
  if (rows.length === 0) return []

  const personIds = [...new Set(rows.map((row) => row.person_cm_id))]
  const sessionIds = [...new Set(rows.flatMap((row) => row.candidate_session_cm_ids))]

  const people = await listByCmIds<{ cm_id: number; first_name: string; last_name: string }>(
    'persons',
    year,
    personIds,
    'cm_id,first_name,last_name'
  )
  const sessions = await listByCmIds<{ cm_id: number; name: string; session_type: string }>(
    'camp_sessions',
    year,
    sessionIds,
    'cm_id,name,session_type'
  )

  const nameOf = new Map(
    people.map((p) => [p.cm_id, `${p.first_name} ${p.last_name}`.trim()] as const)
  )
  const sessionOf = new Map(sessions.map((s) => [s.cm_id, s] as const))

  return rows.map((row) => ({
    id: row.id,
    rawValue: row.raw_value,
    personCmId: row.person_cm_id,
    adultName: nameOf.get(row.person_cm_id) ?? '',
    weekends: row.candidate_session_cm_ids.map((cmId) => {
      const session = sessionOf.get(cmId)
      return {
        sessionCmId: cmId,
        name: session?.name ?? '',
        sessionType: session?.session_type ?? '',
      }
    }),
  }))
}

/**
 * Dismiss a cabin conflict once staff have sorted it out.
 *
 * Only the queue row changes. The backend's resolve hook replays nothing for
 * this kind, so a dismissal can never write a placement (OD-52). If the
 * conflict is still in CampMinder the row stays dismissed; if the sync closed
 * it and the conflict returns, the sync reopens its own close.
 */
export async function dismissCabinConflict(queueId: string): Promise<LodgingIngestIssueRecord> {
  return pb.collection(INGEST_ISSUES).update<LodgingIngestIssueRecord>(queueId, {
    is_resolved: true,
    resolution_note: 'Dismissed by staff.',
  })
}

/**
 * Resolve a queue row without mapping it — e.g. a note staff typed into the
 * cabin field, which is not a cabin name at all.
 *
 * `resolved_alias` deliberately stays empty. That is what distinguishes an
 * ignored row from a mapped one, since both set `is_resolved`.
 */
export async function ignoreIngestIssue(
  queueId: string,
  note: string
): Promise<LodgingIngestIssueRecord> {
  return pb.collection(INGEST_ISSUES).update<LodgingIngestIssueRecord>(queueId, {
    is_resolved: true,
    resolution_note: note,
  })
}

// ── Weekend status ────────────────────────────────────────────────────────────

/**
 * Mark one weekend cancelled, or put it back.
 *
 * THE KEY IS THE PAIR. CampMinder reuses session ids across years — which is
 * why camp_sessions is unique on (cm_id, year) — so a lookup on
 * `session_cm_id` alone would let a 2026 cancellation overwrite the 2027
 * weekend that inherited the id.
 *
 * ACTIVE DELETES THE ROW. Absence of a row is what "active" means: the
 * migration seeds nothing, so writing `active` would be a second spelling of
 * a state the empty table already expresses — exactly the shape
 * `lodging_availability` uses for `family_available: null`, where there is no
 * value meaning "normal" because writing one would pin the record against a
 * later change. `active` stays in the column's vocabulary so a row is
 * self-describing and so widening the select later is a value addition, and
 * the read path treats a hand-written `active` as active.
 *
 * Reads through `getFullList` rather than `getFirstListItem`, which THROWS on
 * no match — and no match is the normal case here, not an error.
 *
 * Callers must invalidate afterwards: the status is projected into
 * `/api/lodging/sessions` and `/api/lodging/summary`, whose queries inherit
 * the app's 30-minute staleTime. `invalidateLodgingRegistryQueries` already
 * carries all three weekend prefixes.
 *
 * READ-THEN-WRITE, NOT ATOMIC (kindred#2092 finding 3). Two staff cancelling
 * the same weekend in the same instant can both read `existing` as empty and
 * both reach `create()` below. The unique index on (session_cm_id, year)
 * (1500000142) stops the second row at the database, but a raw PocketBase 400
 * reaching `toast.error(error.message)` is not something staff can act on —
 * and the collision is not actually a failure: the loser's INTENT ("mark this
 * weekend `status`") is still true once the winner's row exists. So a
 * `create` failure re-reads and, if a row now exists, updates it to the
 * requested status instead of throwing. A create failure that is NOT the
 * race — the retry still finds nothing — rethrows the original error
 * unchanged, so a genuine failure (permissions, network) is not swallowed.
 * The single-editor weekend workflow (CLAUDE.md) makes the race itself
 * unlikely; this is about the message, not the concurrency.
 */
export async function setWeekendSessionStatus(
  year: number,
  sessionCmId: number,
  status: WeekendSessionStatusValue
): Promise<void> {
  const filter = `session_cm_id = ${String(sessionCmId)} && year = ${String(year)}`
  const existing = await pb.collection(SESSION_STATUS).getFullList<{ id: string }>({ filter })

  if (status === 'active') {
    for (const row of existing) {
      await pb.collection(SESSION_STATUS).delete(row.id)
    }
    return
  }

  const current = existing[0]
  if (current) {
    await pb.collection(SESSION_STATUS).update(current.id, { status })
    return
  }

  try {
    await pb.collection(SESSION_STATUS).create({ session_cm_id: sessionCmId, year, status })
  } catch (error) {
    const winner = (await pb.collection(SESSION_STATUS).getFullList<{ id: string }>({ filter }))[0]
    if (!winner) throw error
    await pb.collection(SESSION_STATUS).update(winner.id, { status })
  }
}
