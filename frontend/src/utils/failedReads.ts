interface Read {
  data: unknown
  error: Error | null
  refetch: () => unknown
}

/**
 * A failed read by what is left to draw: nothing (`unread`), or its last answer (`stale`). Null when it did not fail.
 * A read with no data loses its error while it is asked again, so `unread` goes by "asked, and nothing came".
 */
export type ReadFailure = 'unread' | 'stale'

export function readFailure({
  data,
  error,
  isFetched,
}: Pick<Read, 'data' | 'error'> & { isFetched: boolean }): ReadFailure | null {
  if (data === undefined) return isFetched ? 'unread' : null
  return error ? 'stale' : null
}

/** Words for something never read, and the usual sentence after them when what is on screen could not be refreshed either. */
export function unreadWords(words: string, alsoStale: boolean): string {
  return alsoStale ? `${words} The last refresh failed, so this may be out of date.` : words
}

/**
 * What a page that compares two years says in its one line (`FailedLine`), and what that line's Try again asks for:
 * only the reads that failed. The page fails only when `main`, the season on screen, was never read. Another year never
 * read leaves that season as it is with nothing compared, and the line says so in its own words (owner, 2026-12-26); a
 * read whose later refresh failed still has its answer on screen, under the line's usual words (`words` undefined).
 */
export function failedReads({
  main,
  beside = [],
  compare,
  compareName,
  without = 'nothing is compared',
  pairing = [],
}: {
  main: Read
  /** What else of the season on screen the page draws: Trends' retention. */
  beside?: readonly Read[]
  /** The other year's figures; null when nothing is compared. `isFetched`: asked at least once, answered or not. */
  compare: (Read & { isFetched?: boolean }) | null
  /** What the line calls them: "2025". */
  compareName: string | number | null
  /** What the page then lacks, where it isn't every comparison. */
  without?: string
  /** What a comparison needs beside its figures: the session lineage map, both seasons' session lists. */
  pairing?: readonly Read[]
}): {
  error: Error | null
  words: string | undefined
  /**
   * The other year failed and was never read. There is nothing to pair, so `pairing` holds the page up no more, also
   * while Try again waits for its answer: a read asked again with no data loses its error, as on its first load.
   */
  compareUnread: boolean
  /** Try again is waiting for that year: the page stays, under the busy cue. */
  askingAgain: boolean
  retry: () => void
} {
  const failed = [main, ...beside, compare, ...pairing].filter((read) => read?.error)
  const stale = failed.find((read) => read?.data !== undefined)
  const compareUnread =
    compare !== null &&
    compare.data === undefined &&
    (compare.error !== null || compare.isFetched === true)
  const askingAgain = compareUnread && compare.error === null
  const unread =
    compareUnread && !askingAgain
      ? `Couldn't load ${String(compareName)}, so ${without}.`
      : undefined
  return {
    error: main.error ?? (compareUnread ? compare.error : null) ?? stale?.error ?? null,
    words:
      unread &&
      unreadWords(
        unread,
        [main, ...beside].some((read) => read.error)
      ),
    compareUnread,
    askingAgain,
    retry: () => failed.forEach((read) => void read?.refetch()),
  }
}
