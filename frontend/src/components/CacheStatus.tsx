import { useIsFetching } from '@tanstack/react-query'
import { Card } from '../kit/CardSurface'
import { StateLine } from '../kit/States'

export default function CacheStatus() {
  const isFetching = useIsFetching()

  if (isFetching === 0) return null

  return (
    <div className="animate-fade-in fixed right-6 bottom-24 z-50">
      <Card className="px-4 py-2.5">
        <StateLine loading as="div">
          Loading...
        </StateLine>
      </Card>
    </div>
  )
}
