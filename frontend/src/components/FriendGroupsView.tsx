import { lazy, Suspense } from 'react'
import { LoadingBlock } from '../kit/States'

// Lazy load the heavy graph component (~500KB cytoscape)
const SocialNetworkGraph = lazy(() => import('./SocialNetworkGraph'))

interface FriendGroupsViewProps {
  sessionCmId: number
}

export default function FriendGroupsView({ sessionCmId }: FriendGroupsViewProps) {
  return (
    <Suspense fallback={<LoadingBlock className="min-h-[400px]" />}>
      <SocialNetworkGraph sessionCmId={sessionCmId} />
    </Suspense>
  )
}
