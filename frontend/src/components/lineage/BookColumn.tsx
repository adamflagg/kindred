import { PairFrame } from '../../kit/PairedCards'
import { KIT_EMPTY } from '../../kit/tokens'
import type { CardNode, Column, GhostNode } from './bookModel'
import type { Side } from './bookWords'
import { GhostRow } from './GhostRow'
import { SessionCard, type SessionCardProps } from './SessionCard'

export interface BookColumnProps extends Omit<SessionCardProps, 'session' | 'lit'> {
  readonly side: Side
  readonly column: Column
  readonly tabLabel: string
  /** The ids on the line under the pointer. */
  readonly lit: ReadonlySet<string>
}

/** One page of the book: its cards, frames and ghosts in the model's order, and its folio. */
export function BookColumn({ side, column, tabLabel, lit, ...card }: BookColumnProps) {
  const leaf = (node: CardNode | GhostNode) =>
    node.kind === 'card' ? (
      <SessionCard key={node.key} session={node.session} lit={lit.has(node.session.id)} {...card} />
    ) : (
      <GhostRow
        key={node.key}
        node={node}
        left={card.left}
        lit={lit.has(node.session.id) && lit.has(node.child.id)}
        onOpen={card.onOpen}
      />
    )
  return (
    <div
      data-testid={`lineage-${side}`}
      className={`relative min-w-0 pt-2.5 pb-[30px] ${side === 'older' ? 'bg-[linear-gradient(to_right,transparent_72%,hsl(var(--shadow-color)/0.035))] pr-0.5 pl-3' : 'bg-[linear-gradient(to_left,transparent_72%,hsl(var(--shadow-color)/0.035))] pr-3 pl-0.5'}`}
    >
      <div data-column={side} className="flex flex-col gap-[5px]">
        {column.nodes.length === 0 && (
          <p className={`${KIT_EMPTY} text-center`}>
            {`No ${tabLabel} sessions in ${column.year}.`}
          </p>
        )}
        {column.nodes.map((node) => (
          <div key={node.key} data-row="">
            {node.kind === 'block' ? (
              <PairFrame title={node.title} parts={node.parts} data={{ 'data-flip-id': node.key }}>
                {node.children.map(leaf)}
              </PairFrame>
            ) : (
              leaf(node)
            )}
          </div>
        ))}
      </div>
      <div className="text-muted-foreground absolute bottom-[7px] left-3.5 text-[11.5px] leading-4">
        {`${tabLabel}, ${column.year}`}
      </div>
    </div>
  )
}
