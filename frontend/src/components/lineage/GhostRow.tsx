import { PairGhost } from '../../kit/PairedCards'
import type { GhostNode } from './bookModel'
import type { Session } from './lineageIndex'

/** A link that leaves the older page: past its season, or into another tab. It opens the session the link goes to. */
export function GhostRow({
  node,
  left,
  lit,
  onOpen,
}: {
  readonly node: GhostNode
  readonly left: number
  readonly lit: boolean
  readonly onOpen?: ((session: Session) => void) | undefined
}) {
  const skips = node.session.season < left && node.session.tab === node.child.tab
  return (
    <PairGhost
      kind={skips ? 'skip' : 'elsewhere'}
      words={node.words}
      strong={skips ? node.child.name : node.session.name}
      lit={lit}
      onOpen={onOpen && (() => onOpen(node.session))}
      data={{ 'data-key': node.key, 'data-flip-id': node.key }}
    />
  )
}
