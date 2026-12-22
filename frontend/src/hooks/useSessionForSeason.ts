/**
 * The session a page's address opens in the season being viewed, through the session lineage.
 * The rules are in `utils/sessionForSeason.ts`; this adds the reads and the page's memory.
 *
 * The memory is the last session really shown, with its address. While the address stays the same a
 * change of season is a flip from that session, so a season with nothing for it does not lose it:
 * 2026 → 2025 (none) → 2024 still follows the 2026 session.
 *
 * The caller navigates (replace) to `rewriteTo`, keeping its own tab and query, so a reload or a
 * copied link names what is on screen.
 */
import { useState } from 'react'
import {
  resolveSession,
  type AddressBook,
  type NamedSession,
  type ShownSession,
} from '../utils/sessionForSeason'
import { useSeasonIndex } from './useSeasonIndex'

export type MissingSession =
  | { status: 'loading' }
  | { status: 'failed'; error: Error; retry: () => void }
  /** Nothing here continues `from`, a session of another season. */
  | { status: 'none'; from: NamedSession }
  | { status: 'unknown' }

export interface SessionForSeason {
  session: NamedSession | undefined
  /** The address the page should be at instead, or null. */
  rewriteTo: string | null
  /** Why there is no session; null when there is one. */
  missing: MissingSession | null
}

export function useSessionForSeason({
  segment,
  year,
  sessions,
  book,
}: {
  segment: string | undefined
  year: number
  /** The viewed season's sessions as the page lists them; undefined while they load. */
  sessions: ReadonlyArray<Omit<NamedSession, 'year'>> | undefined
  book: AddressBook
}): SessionForSeason {
  const { index, error, retry } = useSeasonIndex()
  const [shown, setShown] = useState<ShownSession | null>(null)

  if (segment === undefined || sessions === undefined || year <= 0) {
    return { session: undefined, rewriteTo: null, missing: { status: 'loading' } }
  }

  const listed: NamedSession[] = sessions.map((s) => ({
    year,
    cm_id: s.cm_id,
    name: s.name,
    session_type: s.session_type,
    parent_id: s.parent_id,
  }))
  const got = resolveSession({ segment, year, sessions: listed, index, book, shown })

  if (got.status !== 'found') {
    const missing: MissingSession =
      got.status === 'failed'
        ? { status: 'failed', error: error ?? new Error('unavailable'), retry }
        : got
    return { session: undefined, rewriteTo: null, missing }
  }

  // Adjusted during render (react.dev, "storing information from previous renders").
  const { session } = got
  if (
    shown?.segment !== segment ||
    shown.session.year !== year ||
    shown.session.cm_id !== session.cm_id
  ) {
    setShown({ segment, session })
  }
  return { session, rewriteTo: book.rewrite(segment, session, listed), missing: null }
}
