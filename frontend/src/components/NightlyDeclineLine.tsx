import { useNightlyDeclines } from '../hooks/useNightlyDeclines'
import { StateLine } from '../kit/States'

/** Two campers a request puts together, and where it is filed. */
export interface RequestPair {
  requesterId: number | undefined
  requesteeId: number | null | undefined
  sessionId: number | undefined
  year: number | undefined
}

/** Says, before a Bunk With is saved, that the nightly sync will decline it. Nothing for any other pair or kind. */
export function NightlyDeclineLine({
  requestType,
  small = false,
  className,
  ...pair
}: RequestPair & { requestType: string; small?: boolean; className?: string }) {
  const declined = useNightlyDeclines({
    ...pair,
    enabled: requestType === 'bunk_with' && !!pair.requesteeId,
  })
  const words = declined(pair.requesteeId)
  return words ? (
    <StateLine small={small} className={className}>
      {words}
    </StateLine>
  ) : null
}
