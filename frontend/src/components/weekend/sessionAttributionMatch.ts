/**
 * Pure matching and staleness rules for the cabin-weekend attribution queue
 * (`lodging_ingest_issues`, `kind = "ambiguous_session"` — kindred#2648).
 *
 * Split out of `useSessionAttributionQueue` so both can be tested directly,
 * matching the `pushCounts.ts` / `verdictTone.ts` precedent for this
 * surface's shared derivation logic.
 */
import type {
  LodgingAliasRecord,
  LodgingIngestIssueRecord,
  LodgingUnitRecord,
} from '../../types/lodging'

/**
 * `AliasLookupKey` in `pocketbase/sync/lodging_alias_resolver.go`: trim + lowercase,
 * nothing else. No dash-stripping, no whitespace collapse. Mirrored exactly
 * here so a raw CampMinder value resolves to the SAME unit(s) staff would see
 * from the Go ingest, rather than a second, independently-drifting notion of
 * "the same string".
 */
export function aliasLookupKey(value: string): string {
  return value.trim().toLowerCase()
}

/** `covers` in the Go resolver: 0 means no bound on that side. */
function aliasCoversYear(alias: LodgingAliasRecord, year: number): boolean {
  if (alias.valid_from_year > 0 && year < alias.valid_from_year) return false
  if (alias.valid_to_year > 0 && year > alias.valid_to_year) return false
  return true
}

/**
 * Resolve a raw CampMinder cabin string to the real unit name(s) it denotes,
 * by the Go resolver's own order (`AliasResolver.Resolve`):
 *
 * 1. An alias covering `year` wins. Every member's name comes back for a merge
 *    alias (2+ members), in the alias row's own member order. Many CampMinder
 *    values carry an area prefix, so they match only here. An alias keeps the
 *    record ids of the season it was written in, so each member is carried by
 *    `code` to `year`'s unit; one with no unit that year leaves it unresolved,
 *    as do two aliases covering the same year.
 * 2. Otherwise a cabin's own name or code. Two units sharing it, or a whole
 *    building carrying it, leaves it unresolved, as the sync does.
 *
 * `units` must be `year`'s units: a name is only stable within one season.
 * `undefined` means they are not loaded, which leaves only an alias's stored
 * names to go on. Returns `[]` when the string does not resolve; it may never
 * have, because the ingest queues a row for this queue either way.
 */
export function resolveCabinAlias(
  rawValue: string,
  aliases: readonly LodgingAliasRecord[],
  units: readonly LodgingUnitRecord[] | undefined,
  year: number
): string[] {
  const key = aliasLookupKey(rawValue)
  const covering = aliases.filter(
    (a) => aliasLookupKey(a.alias_string) === key && aliasCoversYear(a, year)
  )
  if (covering.length > 1) return []
  const [match] = covering
  if (match) {
    const members = match.expand?.member_units ?? []
    if (units === undefined) return members.map((m) => m.name)
    const current = members.flatMap((m) => units.find((u) => u.code === m.code) ?? [])
    return current.length === members.length ? current.map((u) => u.name) : []
  }

  const named = (units ?? []).filter(
    (u) => aliasLookupKey(u.name) === key || aliasLookupKey(u.code) === key
  )
  const [only] = named
  return only !== undefined && named.length === 1 && !only.is_container ? [only.name] : []
}

/**
 * Which rows in an open `ambiguous_session` batch are stale — CampMinder has
 * since re-keyed the party to a different cabin string (a fresher sibling row
 * exists) or cleared the field entirely (no sibling at all).
 *
 * There is no sync-run timestamp exposed to the frontend to compare against,
 * so this uses the batch's own freshest `last_seen` as a proxy for "the most
 * recent ingest pass that touched this kind" — any row NOT touched by that
 * pass, i.e. strictly older, was not re-observed and so no longer describes
 * what CampMinder currently holds for that party. A tie at the freshest
 * `last_seen` is never flagged: it describes the pass that just ran, not one
 * a later pass superseded.
 *
 * `last_seen` is `required: false` on `lodging_ingest_issues` (migration
 * 1500000122); PocketBase's zero value for an unset date is `''`, which
 * sorts below every real timestamp. A row with no `last_seen` at all is
 * skipped rather than compared -- there is nothing to judge its freshness
 * against, and treating "unknown" as "definitely stale" would silently drop
 * it from both the board chip's count and the admin queue's default view,
 * which is worse than showing an unflagged row nobody can vouch for.
 */
export function computeStaleQueueIds(rows: readonly LodgingIngestIssueRecord[]): Set<string> {
  const stale = new Set<string>()
  if (rows.length === 0) return stale
  let maxLastSeen = ''
  for (const row of rows) {
    if (row.last_seen > maxLastSeen) maxLastSeen = row.last_seen
  }
  for (const row of rows) {
    if (row.last_seen !== '' && row.last_seen < maxLastSeen) stale.add(row.id)
  }
  return stale
}
