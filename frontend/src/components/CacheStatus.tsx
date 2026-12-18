import { useIsFetching } from '@tanstack/react-query'
import { LoadingBlock } from '../kit/States'

export default function CacheStatus() {
  const isFetching = useIsFetching()

  if (isFetching === 0) return null

  return <LoadingBlock variant="floating">Loading...</LoadingBlock>
}
