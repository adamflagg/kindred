/**
 * The other reads a page stands on beside its main one: the compare year, the session lineage map. One whose later
 * refresh failed still has its answer on screen, so the page says so in the main read's one line (`FailedLine`).
 */
interface SideRead {
  data: unknown
  error: Error | null
  refetch: () => unknown
}

export function failedRefresh(...reads: ReadonlyArray<SideRead | null | undefined>): {
  error: Error | null
  retry: () => void
} {
  const failed = reads.filter((read) => read?.error && read.data !== undefined)
  return {
    error: failed[0]?.error ?? null,
    retry: () => failed.forEach((read) => void read?.refetch()),
  }
}
