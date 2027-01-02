/**
 * Retention and Session Flow follow people, so a cancelled session's campers stay in every figure: they could return to
 * another session. This only says why its place is empty (owner, Jan 1, 2027).
 */
import type { MetricsFilterOptions } from '../../hooks/useMetrics'
import { useNotCompared } from '../../hooks/useNotCompared'
import { notComparedNote } from '../../utils/notCompared'
import { NotComparedLine } from './NotComparedLine'

export function FollowsNote({
  year,
  priorYear,
  view,
}: {
  year: number
  priorYear: number
  /** What the page shows: its session types and its pick. */
  view?: MetricsFilterOptions
}) {
  const told = useNotCompared(year, priorYear, view)
  if (told.isPlaceholderData) return null
  return (
    <NotComparedLine note={notComparedNote('follows', told.data, { year, otherYear: priorYear })} />
  )
}
