/** The cabin-weekend attribution queue's staleness rule. */
import { describe, expect, it } from 'vitest'

import type { LodgingIngestIssueRecord } from '../../types/lodging'
import { computeStaleQueueIds } from './sessionAttributionMatch'

function issue(id: string, lastSeen: string): LodgingIngestIssueRecord {
  return { id, last_seen: lastSeen } as LodgingIngestIssueRecord
}

describe('computeStaleQueueIds', () => {
  it('returns an empty set for an empty queue', () => {
    expect(computeStaleQueueIds([])).toEqual(new Set())
  })

  it('flags nothing when there is only one row', () => {
    expect(computeStaleQueueIds([issue('q1', '2026-08-18 00:00:00.000Z')])).toEqual(new Set())
  })

  // The proxy for "the most recent CampMinder sync": a row not touched by
  // whichever sync run touched the freshest row in this batch. This is what
  // catches BOTH real cases in production — a household re-keyed to a new
  // cabin string (a newer sibling row exists) and a household CampMinder no
  // longer shows a cabin for at all (no sibling, but every OTHER open row is
  // fresher).
  it('flags every row strictly older than the freshest last_seen in the batch', () => {
    const rows = [
      issue('q9', '2026-08-18 00:00:00.000Z'), // superseded by a same-household re-key
      issue('q6', '2026-08-23 00:00:00.000Z'), // the current sync's freshest row
      issue('q10', '2026-08-20 00:00:00.000Z'), // CampMinder no longer shows a cabin
    ]
    expect(computeStaleQueueIds(rows)).toEqual(new Set(['q9', 'q10']))
  })

  it('does not flag ties at the freshest last_seen', () => {
    const rows = [issue('q1', '2026-08-23 00:00:00.000Z'), issue('q2', '2026-08-23 00:00:00.000Z')]
    expect(computeStaleQueueIds(rows)).toEqual(new Set())
  })

  // last_seen is `required: false` on lodging_ingest_issues (migration
  // 1500000122) -- PocketBase's zero value for an unset date field is ''.
  // An empty string sorts BELOW every real timestamp lexicographically, so
  // without a guard a row with no last_seen at all would be silently
  // misclassified as stale (dropped from the board chip AND hidden behind
  // the admin toggle) rather than surfaced as unknown -- and if EVERY row's
  // last_seen were empty, maxLastSeen would stay '' and nothing would ever
  // flag. Treated as "cannot judge freshness", not "definitely stale":
  // hiding a row nobody can vouch for is worse than showing an unflagged one.
  it('does not flag a row with no last_seen at all as stale', () => {
    const rows = [issue('q1', '2026-08-23 00:00:00.000Z'), issue('q2', '')]
    expect(computeStaleQueueIds(rows)).toEqual(new Set())
  })

  it('flags nothing when every row in the batch has no last_seen', () => {
    const rows = [issue('q1', ''), issue('q2', '')]
    expect(computeStaleQueueIds(rows)).toEqual(new Set())
  })
})
