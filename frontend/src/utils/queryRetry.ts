/** The proxy's or the API's "not just now": a container restarting in a deploy, or PocketBase unreachable. */
const AWAY: readonly unknown[] = [502, 503, 504]

/**
 * The app's one retry rule for reads (owner, 2026-12-23; #3175): show a failure right away, except one quiet second try
 * when the connection dropped or the server is briefly away. Any other answer is final, a 500 included: when a server is
 * slow because it is overloaded, asking again only adds to the load.
 *
 * A dropped connection comes in two shapes: `fetch` rejects with a TypeError, and the PocketBase SDK wraps the same
 * failure in a ClientResponseError with `status: 0`. An error with neither a status nor that shape is our own ("Person
 * not found"), so it is not retried. A read that throws on a failed response therefore has to keep its status
 * (`ApiError`, services/apiError.ts), or it loses the second try.
 *
 * Camperships shares it. Its own rule left out 502, 503 and 504, because a retry could start another build of the priced
 * season. A build that fails is a 500, which is still final, and a second request now joins a build already in flight
 * (api/services/aid_season_cache.py).
 *
 * Two reads are asked again after this rule gives up, by a poll: the season (hooks/useSyncStatusAPI.ts) and which answers
 * the server is reading (hooks/useParseAnalysis.ts).
 */
export function retryRead(failureCount: number, error: Error): boolean {
  if (failureCount > 0) return false
  const status = (error as { status?: unknown } | null)?.status
  return status === undefined ? error instanceof TypeError : status === 0 || AWAY.includes(status)
}

/** The server refuses this person, so asking again brings the same answer. */
export function isRefusal(error: Error): boolean {
  const status = (error as { status?: unknown }).status
  return status === 401 || status === 403
}
