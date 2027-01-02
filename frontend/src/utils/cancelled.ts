/**
 * Cancelled sessions: camp never ran the session, and staff marked it on `camp_sessions.cancelled_at` (a PocketBase
 * date, '' while the session runs; migration 1500000306). An all-gender session and an Adult Registration carry the
 * date of the session they belong to, so no reader has to look that up.
 *
 * A cancelled session and its people are left out everywhere but Manage > Registration: read a list with
 * `RUNNING_FILTER`, or pass it through `runningOnly`. What keeps reading it is on a list with the reason:
 * cancelledSessionReaders.test.ts. The same answer on the server is api/utils/cancelled.py and, in Go,
 * pocketbase/sync/session_cancelled.go.
 */

/** For a PocketBase filter on camp_sessions. On a table with a `session` relation: `session.${RUNNING_FILTER}`. */
export const RUNNING_FILTER = 'cancelled_at = ""'

/** A PocketBase date field is '' when unset; null and a missing field read the same. */
export function isCancelled(cancelledAt: string | null | undefined): boolean {
  return typeof cancelledAt === 'string' && cancelledAt.trim() !== ''
}

/** The sessions that were not cancelled, order kept. */
export function runningOnly<T extends { cancelled_at?: string | null | undefined }>(
  sessions: readonly T[]
): T[] {
  return sessions.filter((session) => !isCancelled(session.cancelled_at))
}

/** The server's own sentence, also inside an answer a service passed on whole (`services/solver.ts`). */
const CANCELLED_SENTENCE = /This (?:session|weekend) was cancelled, so [^".]+\./

/** Whether what staff are told is that sentence: then it says all there is, and no other advice helps. */
export const saysCancelled = (words: string | null | undefined): boolean =>
  CANCELLED_SENTENCE.test(words ?? '')

/**
 * What to tell staff when a write failed: the server's own sentence when it refused because the session or weekend was
 * marked cancelled while their page was open (pocketbase/rbac/cancelled_session_guard.go, api/utils/cancelled.py),
 * otherwise `words`.
 */
export function refusalWords(error: unknown, words: string): string {
  const said = error instanceof Error ? error.message : ''
  return CANCELLED_SENTENCE.exec(said)?.[0] ?? words
}
