import type { PushRowPayload } from '../../services/lodgingApi'
import { Chip } from '../../kit/Chip'

/** The hover text wherever the push dialog shows a write-in with no headcount. */
export const NO_HEADCOUNT_TITLE = 'No headcount recorded'

/**
 * "no size", beside a write-in the push will add or remove whose headcount
 * nobody recorded (kindred#2806). `null` is a real value, often a note staff
 * typed as a write-in, and pushing one makes it an occupant on CampMinder.
 * Informational only: it never blocks a push.
 */
export function NoSizeMark({ row }: { row: Pick<PushRowPayload, 'party_size'> }) {
  if (row.party_size !== null) return null
  return (
    <Chip shape="pill" tone="amber" title={NO_HEADCOUNT_TITLE}>
      no size
    </Chip>
  )
}
