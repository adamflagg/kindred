interface Read {
  data: unknown
  error: Error | null
  refetch: () => unknown
}

/**
 * What a page that compares two years says in its one line (`FailedLine`), and what that line's Try again asks for:
 * only the reads that failed. The page fails only when `main`, the season on screen, was never read. Another year never
 * read leaves that season as it is with nothing compared, and the line says so in its own words (owner, 2026-12-26); a
 * read whose later refresh failed still has its answer on screen, under the line's usual words (`words` undefined).
 */
export function failedReads({
  main,
  compare,
  compareName,
  pairing = [],
}: {
  main: Read
  /** The other year's figures; null when nothing is compared. */
  compare: Read | null
  /** What the line calls them: "2025". */
  compareName: string | number | null
  /** What a comparison needs beside its figures: the session lineage map, both seasons' session lists. */
  pairing?: readonly Read[]
}): {
  error: Error | null
  words: string | undefined
  /** The other year failed and was never read. There is nothing to pair, so `pairing` holds the page up no more. */
  compareUnread: boolean
  retry: () => void
} {
  const failed = [main, compare, ...pairing].filter((read) => read?.error)
  const stale = failed.find((read) => read?.data !== undefined)
  const compareUnread = Boolean(compare?.error) && compare?.data === undefined
  const unread = compareUnread
    ? `Couldn't load ${String(compareName)}, so nothing is compared.`
    : undefined
  return {
    error: main.error ?? (compareUnread ? compare?.error : stale?.error) ?? null,
    words:
      unread && main.error
        ? `${unread} The last refresh failed, so this may be out of date.`
        : unread,
    compareUnread,
    retry: () => failed.forEach((read) => void read?.refetch()),
  }
}
