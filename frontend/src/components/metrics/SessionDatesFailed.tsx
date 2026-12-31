import type { SessionOrder } from '../../hooks/useSessionOrder'
import { FailedLine } from '../../kit/QueryGuard'

type Dates = Pick<SessionOrder, 'failed' | 'refetch'>

/** The line above sessions that stand by name because their season's dates could not be loaded. */
export function SessionDatesFailed({ last, now }: { last: Dates; now?: Dates }) {
  const failed = [last, now].filter((dates) => dates?.failed)
  if (failed.length === 0) return null
  const whose = failed.length === 2 ? 'The' : last.failed ? "Last year's" : "This year's"
  return (
    <FailedLine onRetry={() => failed.forEach((dates) => void dates?.refetch())}>
      {whose} session dates could not be loaded, so the sessions may be out of order.
    </FailedLine>
  )
}
