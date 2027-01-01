/**
 * The staleness rule for the cabin-weekend attribution queue
 * (`lodging_ingest_issues`, `kind = "ambiguous_session"` — kindred#2648).
 *
 * Split out of `useSessionAttributionQueue` so it can be tested directly,
 * matching the `pushCounts.ts` / `verdictTone.ts` precedent for this
 * surface's shared derivation logic. Which cabin a row's typed name means is
 * NOT decided in the browser: the server names it, by the sync's list
 * (kindred#2762).
 */
import type { LodgingIngestIssueRecord } from '../../types/lodging'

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
 * a later pass superseded. `newestSeen` is the freshest `last_seen` of every
 * open row, for a caller whose `rows` leave some of them out.
 *
 * `last_seen` is `required: false` on `lodging_ingest_issues` (migration
 * 1500000122); PocketBase's zero value for an unset date is `''`, which
 * sorts below every real timestamp. A row with no `last_seen` at all is
 * skipped rather than compared -- there is nothing to judge its freshness
 * against, and treating "unknown" as "definitely stale" would silently drop
 * it from both the board chip's count and the admin queue's default view,
 * which is worse than showing an unflagged row nobody can vouch for.
 */
export function computeStaleQueueIds(
  rows: readonly LodgingIngestIssueRecord[],
  newestSeen = ''
): Set<string> {
  const stale = new Set<string>()
  if (rows.length === 0) return stale
  let maxLastSeen = newestSeen
  for (const row of rows) {
    if (row.last_seen > maxLastSeen) maxLastSeen = row.last_seen
  }
  for (const row of rows) {
    if (row.last_seen !== '' && row.last_seen < maxLastSeen) stale.add(row.id)
  }
  return stale
}
